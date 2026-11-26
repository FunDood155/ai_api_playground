from hashlib import sha256
import secrets
from uuid import UUID, uuid4
from backend.groq_audio_access import AudioAccessDenied, AudioFallbackAvailable
"""Authenticated temporary Storage upload and memory-only audio transcription."""
from collections import OrderedDict
from threading import Lock, BoundedSemaphore
from time import monotonic
from backend.abuse_protection import QuotaBlocked
from flask import Request, current_app, request, session, jsonify
from werkzeug.exceptions import BadRequest
from backend.groq_transcription import MAX_AUDIO, MODELS, TranscriptionError, audio_format
from backend.security_controls import valid_csrf

class MemoryAudioRequest(Request):
    pass


VOICE_MODE_COLUMN = "voice_transcription_mode"


def valid_voice_mode(mode):
    return isinstance(mode, str) and mode in MODELS


def voice_preference(account):
    account = account or {}
    mode = account.get(VOICE_MODE_COLUMN)
    return {"mode": mode if valid_voice_mode(mode) else "auto",
            "ready": VOICE_MODE_COLUMN in account}


class UploadGuard:
    """Per-process only: six attempts/minute/account, one active/account, four global."""
    def __init__(self):
        self.entries = OrderedDict(); self.lock = Lock(); self.slots = BoundedSemaphore(4)
        self.discarding = set()

    def claim(self, uid):
        with self.lock:
            now = monotonic()
            self.entries = OrderedDict((u,e) for u,e in self.entries.items() if e['busy'] or e['until']>now)
            entry = self.entries.get(uid)
            if uid in self.discarding or (entry and entry['busy']):
                raise TranscriptionError('A recording is still being processed. Please wait.',409)
            if entry and entry['count']>=6: raise TranscriptionError('Voice input limit reached. Please wait a minute.',429)
            if not entry and len(self.entries)>=512: raise TranscriptionError('Voice input is busy. Please try later.',503)
            if not self.slots.acquire(blocking=False): raise TranscriptionError('Voice input is busy. Please try later.',503)
            if not entry:
                entry = self.entries[uid] = dict(until=now+60,count=0,busy=False)
            entry['count'] += 1; entry['busy'] = True

    def finish(self, uid):
        with self.lock:
            self.entries[uid]['busy'] = False; self.slots.release()

    def discard(self, uid, operation):
        with self.lock:
            if uid in self.discarding or self.entries.get(uid, {}).get('busy'):
                raise TranscriptionError('A recording is still being processed. Please wait.', 409)
            if not self.slots.acquire(blocking=False):
                raise TranscriptionError('Voice input is busy. Please try later.', 503)
            self.discarding.add(uid)
        try:
            return operation()
        finally:
            with self.lock:
                self.discarding.remove(uid)
                self.slots.release()


def install_voice_input(app, provider, storage, supabase_url, publishable_key):
    app.request_class = MemoryAudioRequest
    guard = UploadGuard()
    app.extensions['voice_input_guard'] = guard

    def private_key(uid, value):
        try: fid=str(UUID(str(value)))
        except (ValueError,TypeError,AttributeError): raise TranscriptionError('Invalid recording identifier.',400) from None
        return fid, f'{uid}/{fid}'

    def remove(key):
        try:
            storage.storage.from_('tarvx-voice-temp').remove([key])
            return True
        except Exception:
            current_app.logger.warning('Temporary voice upload cleanup could not be confirmed')
            return False

    @app.after_request
    def private_transcription(response):
        if request.path.startswith('/audio/'):
            response.headers['Cache-Control'] = 'private, no-store'
            response.headers['X-Content-Type-Options'] = 'nosniff'
            response.headers['Cross-Origin-Resource-Policy'] = 'same-origin'
        return response

    @app.post('/audio/upload-url')
    def audio_upload_url():
        if 'user_id' not in session:return jsonify(error='Please log in again.',outcome='rejected'),401
        if not valid_csrf(session.get('dashboard_csrf'), request.headers.get('X-CSRF-Token')):
            return jsonify(error='Invalid security token.',outcome='rejected'),403
        data=request.get_json(silent=True)
        if not isinstance(data,dict) or set(data)-{'mode','expected_source'} or not valid_voice_mode(data.get('mode')):
            return jsonify(error='Choose Auto, Fast or Accuracy.',outcome='rejected'),400
        if not publishable_key:return jsonify(error='Direct Storage uploads are not configured.',outcome='rejected'),503
        selected=provider()
        if 'expected_source' in data and data['expected_source'] != ('personal' if selected.personal else 'app'):
            return jsonify(error='The audio key selection changed. Select the file again to review.',outcome='rejected'),409
        if not selected.configured:
            return jsonify(error='Voice input is not configured. Set GROQ_API_KEY privately and restart.',outcome='rejected'),503
        uid=session['user_id'];fid=str(uuid4());key=f'{uid}/{fid}'
        try:
            signed=storage.storage.from_('tarvx-voice-temp').create_signed_upload_url(key)
            token=signed.get('token') if isinstance(signed,dict) else getattr(signed,'token',None)
            if not isinstance(token,str) or not token:raise ValueError
            url=supabase_url.rstrip('/')+'/storage/v1/object/upload/sign/tarvx-voice-temp/'+key+'?token='+token
            plan=dict(id=fid,upload_url=url,publishable_key=publishable_key)
            if 'expected_source' in data:
                plan['audio_revision']=selected.revision
            return jsonify(plan)
        except Exception:
            return jsonify(error='A secure voice upload could not be prepared.',outcome='rejected'),503

    @app.post('/audio/discard')
    def audio_discard():
        if 'user_id' not in session:return jsonify(error='Please log in again.'),401
        if not valid_csrf(session.get('dashboard_csrf'), request.headers.get('X-CSRF-Token')):
            return jsonify(error='Invalid security token.'),403
        data=request.get_json(silent=True)
        if not isinstance(data,dict) or set(data)!={'id'}:return jsonify(error='Invalid recording identifier.'),400
        try:
            uid=session['user_id'];_,key=private_key(uid,data['id'])
            if not guard.discard(uid, lambda: remove(key)):
                return jsonify(error='Temporary recording cleanup could not be confirmed.'),503
            return jsonify(discarded=True)
        except TranscriptionError as error:return jsonify(error=str(error)),error.status

    @app.post('/audio/transcribe')
    def transcribe_audio():
        if 'user_id' not in session:return jsonify(error='Please log in again.',outcome='rejected'),401
        if not valid_csrf(session.get('dashboard_csrf'), request.headers.get('X-CSRF-Token')):
            return jsonify(error='Invalid security token.',outcome='rejected'),403
        if request.content_length is None or request.content_length>16384:
            return jsonify(error='Invalid voice transcription request.',outcome='rejected'),413
        data=request.get_json(silent=True)
        if not isinstance(data,dict) or set(data)-{'id','mode','fallback_token','audio_revision'} or not {'id','mode'}<=set(data) or not valid_voice_mode(data.get('mode')):
            return jsonify(error='Invalid voice transcription request.',outcome='rejected'),400
        uid=session['user_id'];key=None;claimed=False;keep_upload=False;selected_provider=None
        try:
            _,key=private_key(uid,data['id'])
            guard.claim(uid);claimed=True
            selected_provider=provider()
            if 'audio_revision' in data and data['audio_revision'] != getattr(selected_provider,'revision',None):
                raise TranscriptionError('The audio key changed. Select the file again to review.',409)
            if not selected_provider.configured:
                raise TranscriptionError('Voice input is not configured. Set GROQ_API_KEY privately and restart.',503)
            try:raw=storage.storage.from_('tarvx-voice-temp').download(key)
            except Exception:raise TranscriptionError('Uploaded recording could not be retrieved. Record again.',503) from None
            if not isinstance(raw,bytes) or len(raw)>MAX_AUDIO:
                raise TranscriptionError('Record at most 8 MiB of audio.',413)
            mime=request.headers.get('X-Recording-Mime','')
            audio_format(raw,mime)
            fingerprint=sha256(raw+('/'+mime+'/'+data['mode']).encode()).hexdigest()
            fallback_token=data.get('fallback_token')
            if fallback_token is not None:
                if not isinstance(fallback_token,str):raise TranscriptionError('Audio fallback expired. Record again deliberately.',409)
                with guard.lock:
                    entry=guard.entries.get(uid,{})
                    pending=entry.pop('fallback',None)
                    if not pending or pending['token']!=fallback_token or pending['fingerprint']!=fingerprint or pending['revision']!=getattr(selected_provider,'revision',None):
                        raise TranscriptionError('Audio fallback expired or changed. Record again deliberately.',409)
                    selected_provider=pending['provider']
                    selected_provider.acknowledge_fallback()
            else:
                with guard.lock:guard.entries[uid].pop('fallback',None)
            return jsonify(selected_provider.transcribe(raw,mime,data['mode']))
        except QuotaBlocked as error:
            return error.response()
        except AudioFallbackAvailable:
            token=secrets.token_urlsafe(24)
            with guard.lock:
                guard.entries[uid]['fallback']=dict(token=token,fingerprint=fingerprint,
                    revision=getattr(selected_provider,'revision',None),provider=selected_provider)
            keep_upload=True
            return jsonify(error='Personal key lacks audio model permission. One TARVX-key fallback is available for this active recording.',
                           outcome='rejected',audio_fallback=token),403
        except AudioAccessDenied:
            return jsonify(error='Audio model permission was definitively denied. No further fallback is available.',outcome='rejected'),403
        except BadRequest:
            return jsonify(error='The transcription request was incomplete or invalid.',outcome='rejected'),400
        except TranscriptionError as error:
            response=jsonify(error=str(error),outcome=error.outcome)
            if error.status==429:response.headers['Retry-After']='60'
            return response,error.status
        except Exception:
            return jsonify(error='Transcription could not be confirmed. No automatic retry was made.',outcome='unknown'),503
        finally:
            if claimed:
                if not keep_upload:remove(key)
                guard.finish(uid)
