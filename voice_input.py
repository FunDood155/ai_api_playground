from hashlib import sha256
import secrets
from groq_audio_access import AudioAccessDenied, AudioFallbackAvailable
"""Authenticated, memory-only audio upload route. No conversation/database access."""
from collections import OrderedDict
import io
from threading import Lock, BoundedSemaphore
from time import monotonic
from flask import Request, request, session, jsonify
from werkzeug.exceptions import RequestEntityTooLarge, BadRequest
from groq_transcription import MAX_AUDIO, MODELS, TranscriptionError, audio_format
from security_controls import valid_csrf

MAX_REQUEST = MAX_AUDIO + 64 * 1024


VOICE_MODE_COLUMN = "voice_transcription_mode"


def valid_voice_mode(mode):
    return isinstance(mode, str) and mode in MODELS


def voice_preference(account):
    account = account or {}
    mode = account.get(VOICE_MODE_COLUMN)
    return {"mode": mode if valid_voice_mode(mode) else "auto",
            "ready": VOICE_MODE_COLUMN in account}


class MemoryAudioRequest(Request):
    def _get_file_stream(self, total_content_length, content_type, filename=None, content_length=None):
        if self.endpoint == 'transcribe_audio':
            return io.BytesIO()  # only this bounded route bypasses disk-spooled uploads
        return super()._get_file_stream(total_content_length, content_type, filename, content_length)


class UploadGuard:
    """Per-process only: six attempts/minute/account, one active/account, four global."""
    def __init__(self):
        self.entries = OrderedDict(); self.lock = Lock(); self.slots = BoundedSemaphore(4)

    def claim(self, uid):
        with self.lock:
            now = monotonic()
            self.entries = OrderedDict((u,e) for u,e in self.entries.items() if e['busy'] or e['until']>now)
            entry = self.entries.get(uid)
            if entry and entry['busy']: raise TranscriptionError('A transcription is still finishing. Please wait.',409)
            if entry and entry['count']>=6: raise TranscriptionError('Voice input limit reached. Please wait a minute.',429)
            if not entry and len(self.entries)>=512: raise TranscriptionError('Voice input is busy. Please try later.',503)
            if not self.slots.acquire(blocking=False): raise TranscriptionError('Voice input is busy. Please try later.',503)
            if not entry:
                entry = self.entries[uid] = dict(until=now+60,count=0,busy=False)
            entry['count'] += 1; entry['busy'] = True

    def finish(self, uid):
        with self.lock:
            self.entries[uid]['busy'] = False; self.slots.release()


def install_voice_input(app, provider):
    app.request_class = MemoryAudioRequest
    guard = UploadGuard()
    app.extensions['voice_input_guard'] = guard

    @app.after_request
    def private_transcription(response):
        if request.endpoint == 'transcribe_audio':
            response.headers['Cache-Control'] = 'private, no-store'
            response.headers['X-Content-Type-Options'] = 'nosniff'
            response.headers['Cross-Origin-Resource-Policy'] = 'same-origin'
        return response

    @app.post('/audio/transcribe')
    def transcribe_audio():
        if 'user_id' not in session:return jsonify(error='Please log in again.',outcome='rejected'),401
        if not valid_csrf(session.get('dashboard_csrf'), request.headers.get('X-CSRF-Token')):
            return jsonify(error='Invalid security token.',outcome='rejected'),403
        request.max_content_length = MAX_REQUEST
        request.max_form_parts = 3
        claimed = False
        selected_provider = None
        try:
            selected_provider = provider()
            if not selected_provider.configured:
                raise TranscriptionError('Voice input is not configured. Set GROQ_API_KEY privately and restart.',503)
            if request.content_length is None or request.content_length>MAX_REQUEST:
                raise TranscriptionError('Record at most 8 MiB of audio.',413)
            if request.mimetype != 'multipart/form-data':raise TranscriptionError('A browser audio recording is required.',415)
            uid = session['user_id']; guard.claim(uid); claimed = True
            if set(request.form) not in ({'mode'}, {'mode','fallback_token'}) or len(request.form.getlist('mode'))!=1 or len(request.form.getlist('fallback_token'))>1 or set(request.files)!={'file'} or len(request.files.getlist('file'))!=1:
                raise TranscriptionError('Send exactly one recording and one mode.')
            mode = request.form['mode']
            if mode not in MODELS:raise TranscriptionError('Choose Auto, Fast or Accuracy.')
            upload = request.files['file']
            try:data = upload.stream.read(MAX_AUDIO+1)
            finally:upload.close()
            if len(data)>MAX_AUDIO:raise TranscriptionError('Record at most 8 MiB of audio.',413)
            mime = upload.mimetype
            audio_format(data,mime)
            fingerprint = sha256(data + ('/' + mime + '/' + mode).encode()).hexdigest()
            fallback_token = request.form.get('fallback_token')
            if fallback_token is not None:
                with guard.lock:
                    entry=guard.entries.get(uid, {})
                    pending=entry.pop('fallback', None)
                    if not pending or pending['token'] != fallback_token or pending['fingerprint'] != fingerprint or pending['revision'] != getattr(selected_provider,'revision',None):
                        raise TranscriptionError('Audio fallback expired or changed. Record again deliberately.',409)
                    selected_provider=pending['provider']
                    selected_provider.acknowledge_fallback()
            else:
                with guard.lock:
                    guard.entries[uid].pop('fallback', None)
            return jsonify(selected_provider.transcribe(data,mime,mode))
        except AudioFallbackAvailable:
            token=secrets.token_urlsafe(24)
            with guard.lock:
                guard.entries[uid]['fallback'] = dict(token=token,fingerprint=fingerprint,
                    revision=getattr(selected_provider,'revision',None),provider=selected_provider)
            return jsonify(error='Personal key lacks audio model permission. One TARVX-key fallback is available for this active recording.',
                           outcome='rejected',audio_fallback=token),403
        except AudioAccessDenied:
            return jsonify(error='Audio model permission was definitively denied. No further fallback is available.',outcome='rejected'),403
        except (RequestEntityTooLarge,):
            return jsonify(error='The recording or multipart request exceeds the voice upload limit.',outcome='rejected'),413
        except BadRequest:
            return jsonify(error='The audio upload was incomplete or invalid.',outcome='rejected'),400
        except TranscriptionError as error:
            response = jsonify(error=str(error),outcome=error.outcome)
            if error.status==429:response.headers['Retry-After']='60'
            return response,error.status
        except Exception:
            return jsonify(error='Transcription could not be confirmed. No automatic retry was made.',outcome='unknown'),503
        finally:
            if claimed:guard.finish(session['user_id'])
