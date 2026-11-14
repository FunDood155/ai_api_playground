"""Fixed, bounded Orpheus WAV transport. No chat calls, retries or audio storage."""
import io
import json
import wave
from urllib.request import Request, build_opener
from urllib.error import HTTPError
from groq_provider import NoRedirects

ENDPOINT = 'https://api.groq.com/openai/v1/audio/speech'
MODEL = 'canopylabs/orpheus-v1-english'
TIMEOUT = 45
MAX_AUDIO_BYTES = 4 * 1024 * 1024


class SpeechError(Exception):
    def __init__(self, message, status=503, outcome='rejected'):
        super().__init__(message)
        self.status, self.outcome = status, outcome


def valid_wav(data):
    if not isinstance(data, bytes) or not 44 <= len(data) <= MAX_AUDIO_BYTES:
        return False
    if data[:4] != b'RIFF' or data[8:12] != b'WAVE' or int.from_bytes(data[4:8], 'little') + 8 != len(data):
        return False
    try:
        with wave.open(io.BytesIO(data), 'rb') as audio:
            frames, channels, width = audio.getnframes(), audio.getnchannels(), audio.getsampwidth()
            if not (0 < frames <= audio.getframerate()*120 and channels in (1, 2) and width in (1, 2, 3, 4)
                    and 8000 <= audio.getframerate() <= 96000 and audio.getcomptype() == 'NONE'):
                return False
            return len(audio.readframes(frames)) == frames*channels*width
    except Exception:
        return False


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
            if not valid_wav(data):
                raise ValueError
            return data
        except HTTPError as error:
            code = error.code
            error.close()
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
