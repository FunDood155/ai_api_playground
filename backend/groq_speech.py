from backend.groq_audio_access import AudioAccessDenied, permission_denied
"""Fixed, bounded Orpheus WAV transport. No chat calls, retries or audio storage."""
import io
import json
import struct
import wave
from urllib.request import Request, build_opener
from urllib.error import HTTPError
from backend.groq_provider import NoRedirects

ENDPOINT = 'https://api.groq.com/openai/v1/audio/speech'
MODEL = 'canopylabs/orpheus-v1-english'
TIMEOUT = 45
MAX_AUDIO_BYTES = 4 * 1024 * 1024


class SpeechError(Exception):
    def __init__(self, message, status=503, outcome='rejected'):
        super().__init__(message)
        self.status, self.outcome = status, outcome


def _wav_layout(data, allow_placeholder=False):
    """Validate chunk structure/PCM and locate the actual data length field.

    Only the paired unknown RIFF/data sizes are repairable. Unknown data must
    be the terminal chunk, with a uniquely inferable frame-aligned payload.
    """
    if not isinstance(data, bytes) or not 44 <= len(data) <= MAX_AUDIO_BYTES:
        raise ValueError
    if data[:4] != b'RIFF' or data[8:12] != b'WAVE':
        raise ValueError
    riff_size = int.from_bytes(data[4:8], 'little')
    placeholder = riff_size == 0xFFFFFFFF
    if placeholder:
        if not allow_placeholder: raise ValueError
    elif riff_size + 8 != len(data):
        raise ValueError
    offset = 12
    pcm = payload = fact_frames = None
    while offset < len(data):
        if offset + 8 > len(data): raise ValueError
        kind = data[offset:offset+4]
        if not all(32 <= byte <= 126 for byte in kind): raise ValueError
        size = int.from_bytes(data[offset+4:offset+8], 'little')
        start = offset + 8
        if kind == b'data' and size == 0xFFFFFFFF:
            if not placeholder or pcm is None or payload is not None: raise ValueError
            # Infer padding as well as data length. Ambiguous layouts fail closed.
            candidates = []
            for pad in (0, 1):
                actual = len(data) - start - pad
                if (actual > 0 and actual % pcm[1] == 0 and actual % 2 == pad
                        and (not pad or data[-1] == 0)):
                    candidates.append(actual)
            if len(candidates) != 1: raise ValueError
            payload = (offset+4, start, candidates[0])
            offset = len(data)
            continue
        if size == 0xFFFFFFFF or start + size + size % 2 > len(data):
            raise ValueError
        if kind == b'fmt ':
            if pcm is not None or payload is not None or size not in (16, 18, 40): raise ValueError
            tag, channels, rate, byte_rate, alignment, bits = struct.unpack_from('<HHIIHH', data, start)
            if not (channels in (1, 2) and 8000 <= rate <= 96000 and bits in (8, 16, 24, 32)
                    and alignment == channels*(bits//8) and byte_rate == rate*alignment):
                raise ValueError
            if tag == 1:
                if size not in (16, 18) or (size == 18 and data[start+16:start+18] != b'\0\0'): raise ValueError
            elif tag == 0xFFFE:
                if size != 40: raise ValueError
                extra, valid_bits, mask = struct.unpack_from('<HHI', data, start+16)
                if (extra != 22 or not 1 <= valid_bits <= bits or mask.bit_count() not in (0, channels) or mask & ~0x3FFFF
                        or data[start+24:start+40] != bytes.fromhex('0100000000001000800000aa00389b71')):
                    raise ValueError
            else:
                raise ValueError
            pcm = (rate, alignment)
        elif kind == b'data':
            if placeholder or pcm is None or payload is not None: raise ValueError
            payload = (offset+4, start, size)
        elif kind == b'fact':
            if fact_frames is not None or size < 4: raise ValueError
            fact_frames = int.from_bytes(data[start:start+4], 'little')
        offset = start + size + size % 2
    if pcm is None or payload is None: raise ValueError
    frames, incomplete = divmod(payload[2], pcm[1])
    if incomplete or not 0 < frames <= pcm[0]*120 or (fact_frames is not None and fact_frames != frames):
        raise ValueError
    return payload, placeholder


def valid_wav(data):
    """Strict validation: unknown header sizes are never valid playable output."""
    try:
        payload, _ = _wav_layout(data)
        with wave.open(io.BytesIO(data), 'rb') as audio:
            frames = payload[2] // (audio.getnchannels()*audio.getsampwidth())
            return (audio.getcomptype() == 'NONE' and audio.getnframes() == frames
                    and len(audio.readframes(frames)) == payload[2])
    except Exception:
        return False


def normalize_wav(data):
    """Repair only validated paired placeholders, in memory, then validate strictly."""
    if valid_wav(data):
        return data
    payload, placeholder = _wav_layout(data, allow_placeholder=True)
    if not placeholder: raise ValueError
    normalized = bytearray(data)
    normalized[4:8] = (len(data)-8).to_bytes(4, 'little')
    normalized[payload[0]:payload[0]+4] = payload[2].to_bytes(4, 'little')
    normalized = bytes(normalized)
    if not valid_wav(normalized): raise ValueError
    return normalized


class GroqSpeech:
    def __init__(self, key):
        self._key = key if isinstance(key, str) else ''

    @property
    def configured(self):
        return bool(self._key.strip())

    def generate(self, text):
        if not self.configured:
            raise SpeechError('Read aloud is not configured on this server. Set GROQ_API_KEY privately and restart.')
        if not isinstance(text, str) or not text.strip() or len(text) > 200:
            raise SpeechError('Speech chunks must contain 1–200 characters.', 400)
        request = Request(ENDPOINT, method='POST', data=json.dumps({
            'model': MODEL, 'input': text, 'voice': 'autumn', 'response_format': 'wav'
        }).encode('utf-8'), headers={'Authorization': 'Bearer '+self._key,
                                    'Content-Type': 'application/json', 'User-Agent': 'TARVX/1.0'})
        try:
            with build_opener(NoRedirects()).open(request, timeout=TIMEOUT) as response:
                if response.status != 200 or response.headers.get_content_type() not in {'audio/wav', 'audio/x-wav', 'audio/wave'}:
                    raise ValueError
                data = response.read(MAX_AUDIO_BYTES+1)
            return normalize_wav(data)
        except HTTPError as error:
            code = error.code
            denied = permission_denied(error)
            error.close()
            if denied: raise AudioAccessDenied() from None
            if code in (401, 403):
                raise SpeechError('Groq speech permission denied. Check the server key and both model allowlists.', 403) from None
            if code == 404:
                raise SpeechError('The Orpheus speech model is unavailable for this project.', 503) from None
            if code == 429:
                raise SpeechError('Groq speech rate or quota limit reached. Please try later.', 429) from None
            if code in (400, 422, 500, 502, 503):
                raise SpeechError('Groq rejected the speech request. No automatic retry was made.', 502) from None
            raise SpeechError('Speech outcome is unknown. No automatic retry; an upstream request may have used quota.', 503, 'unknown') from None
        except Exception:
            raise SpeechError('Speech outcome is unknown or audio was invalid. No automatic retry; quota may have been used.', 503, 'unknown') from None
