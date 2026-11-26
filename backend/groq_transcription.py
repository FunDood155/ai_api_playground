from backend.groq_audio_access import AudioAccessDenied, permission_denied
"""Bounded Whisper transcription only; no retries, translation or storage."""
import io
import json
import secrets
import wave
from urllib.error import HTTPError
from urllib.request import Request, build_opener
from backend.groq_provider import NoRedirects

ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions'
MODELS = {'auto':'whisper-large-v3-turbo', 'fast':'whisper-large-v3-turbo', 'accuracy':'whisper-large-v3'}
MAX_AUDIO = 8 * 1024 * 1024
MAX_RESPONSE = 256 * 1024
MAX_TEXT = 32000
TIMEOUT = 60
FORMATS = {'audio/webm':'webm', 'audio/ogg':'ogg', 'audio/mp4':'mp4', 'audio/wav':'wav', 'audio/x-wav':'wav'}


class TranscriptionError(Exception):
    def __init__(self, message, status=400, outcome='rejected'):
        super().__init__(message)
        self.status, self.outcome = status, outcome


def mp4_boxes(data):
    offset = 0
    while offset < len(data):
        if offset + 8 > len(data):
            raise ValueError('Incomplete MP4 box')
        size = int.from_bytes(data[offset:offset+4], 'big')
        kind, header = data[offset+4:offset+8], 8
        if size == 1:
            if offset + 16 > len(data):
                raise ValueError('Incomplete MP4 box')
            size, header = int.from_bytes(data[offset+8:offset+16], 'big'), 16
        if size == 0:
            size = len(data) - offset
        if size < header or offset + size > len(data):
            raise ValueError('Invalid MP4 box')
        yield kind, data[offset+header:offset+size]
        offset += size


def mp4_audio(data):
    # Use views so traversing nested MP4 metadata never copies the media body.
    movie = None
    payload = False
    for kind, body in mp4_boxes(memoryview(data)):
        if kind == b'moov':
            if movie is not None:
                return False
            movie = body
        if kind == b'mdat' and body:
            payload = True
    if data[4:8] != b'ftyp' or movie is None or not payload:
        return False
    audio = False
    for kind, track in mp4_boxes(movie):
        if kind != b'trak':
            continue
        handlers = [bytes(body[8:12]) for field, media in mp4_boxes(track) if field == b'mdia'
                    for name, body in mp4_boxes(media) if name == b'hdlr']
        if handlers != [b'soun']:
            return False
        audio = True
    return audio


def audio_format(data, mime):
    """Container sanity checks, not a codec decoder or proof of duration/speech."""
    extension = FORMATS.get(mime)
    valid = False
    if not isinstance(data, bytes) or not data or len(data) > MAX_AUDIO:
        raise TranscriptionError('Record nonempty audio of at most 8 MiB.', 413 if data else 400)
    if extension == 'webm':
        valid = (len(data) >= 32 and data.startswith(b'\x1aE\xdf\xa3') and b'webm' in data[:4096]
                 and (b'A_OPUS' in data[:65536] or b'A_VORBIS' in data[:65536]) and b'\x1fC\xb6u' in data)
    elif extension == 'ogg':
        offset = 0
        while offset < len(data):
            if data[offset:offset+4] != b'OggS' or offset+27 > len(data) or data[offset+4] != 0: break
            segments = data[offset+26]
            end = offset+27+segments
            if end > len(data): break
            end += sum(data[offset+27:offset+27+segments])
            if end > len(data): break
            offset = end
        valid = offset == len(data) and (b'OpusHead' in data[:65536] or b'vorbis' in data[:65536])
    elif extension == 'mp4':
        try:
            valid = mp4_audio(data)
        except ValueError:
            valid = False
    elif extension == 'wav':
        try:
            if data[:4] == b'RIFF' and data[8:12] == b'WAVE' and int.from_bytes(data[4:8], 'little')+8 == len(data):
                with wave.open(io.BytesIO(data), 'rb') as audio:
                    frames = audio.getnframes()
                    valid = (frames > 0 and audio.getcomptype() == 'NONE' and audio.getnchannels() in (1,2)
                             and 8000 <= audio.getframerate() <= 96000 and audio.getsampwidth() in (1,2,3,4)
                             and len(audio.readframes(frames)) == frames*audio.getnchannels()*audio.getsampwidth())
        except Exception:
            valid = False
    if not valid:
        raise TranscriptionError('Unsupported, invalid or truncated audio recording. Record again using a supported browser.', 415)
    return extension


def multipart(data, extension, model):
    boundary = 'tarvx-'+secrets.token_hex(24)
    while boundary.encode() in data: boundary = 'tarvx-'+secrets.token_hex(24)
    body = bytearray()
    for name, value in [('model',model),('response_format','json')]:
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    mime = 'audio/'+extension
    body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="recording.{extension}"\r\nContent-Type: {mime}\r\n\r\n'.encode())
    body.extend(data); body.extend(f'\r\n--{boundary}--\r\n'.encode())
    return bytes(body), boundary


class GroqTranscription:
    def __init__(self, key):
        self._key = key if isinstance(key, str) else ''

    @property
    def configured(self):return bool(self._key.strip())

    def transcribe(self, data, mime, mode):
        if not isinstance(mode, str) or mode not in MODELS:
            raise TranscriptionError('Choose Auto, Fast or Accuracy.')
        if not self.configured:
            raise TranscriptionError('Voice input is not configured. Set GROQ_API_KEY privately and restart.', 503)
        extension = audio_format(data, mime)
        body, boundary = multipart(data, extension, MODELS[mode])
        req = Request(ENDPOINT, data=body, method='POST', headers={
            'Authorization':'Bearer '+self._key, 'User-Agent':'TARVX/1.0',
            'Content-Type':'multipart/form-data; boundary='+boundary})
        try:
            with build_opener(NoRedirects()).open(req, timeout=TIMEOUT) as response:
                if response.status != 200 or response.headers.get_content_type() != 'application/json': raise ValueError
                raw = response.read(MAX_RESPONSE+1)
            if len(raw) > MAX_RESPONSE: raise ValueError
            result = json.loads(raw)
            text = result.get('text') if isinstance(result, dict) else None
            if not isinstance(text, str) or any(ord(c)<32 and c not in '\n\r\t' for c in text): raise ValueError
            if len(text.encode('utf-16-le'))//2 > MAX_TEXT: raise ValueError
            text = text.strip()
            if not text:
                raise TranscriptionError('No speech was transcribed. Record another short phrase.', 422)
            return {'text':text, 'model_used':MODELS[mode]}
        except HTTPError as error:
            code = error.code
            denied = permission_denied(error)
            error.close()
            if denied: raise AudioAccessDenied() from None
            if code in (401,403,404):
                raise TranscriptionError('Whisper access was denied or the model is unavailable. Check both allowed-model lists; you may manually select the other mode and record again.', 403 if code!=404 else 503) from None
            if code == 413: raise TranscriptionError('Groq rejected the recording size. Record a shorter phrase.',413) from None
            if code == 415: raise TranscriptionError('Groq could not accept this recording format. Try a supported browser.',415) from None
            if code == 429: raise TranscriptionError('Whisper rate or quota limit reached. Please try later.',429) from None
            if code in (400,422,500,502,503): raise TranscriptionError('Groq rejected transcription. No automatic retry or fallback was made.',502) from None
            raise TranscriptionError('Transcription outcome is unknown. No automatic retry; an upload may have consumed quota. Record again only deliberately.',503,'unknown') from None
        except TranscriptionError:
            raise
        except Exception:
            raise TranscriptionError('Transcription could not be confirmed or its response was invalid. No automatic retry; quota may have been used.',503,'unknown') from None
