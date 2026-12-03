from backend.groq_audio_access import AudioAccessDenied, AudioFallbackAvailable
"""Read-only owned-response speech plans. Temporary metadata only; no audio cache."""
from hashlib import sha256
from html.parser import HTMLParser
from html import escape
import re
import secrets
from threading import Lock, BoundedSemaphore
from time import monotonic
import unicodedata

from backend.abuse_protection import QuotaBlocked
from flask import jsonify, request, session, Response
from backend.groq_speech import SpeechError
from backend.response_regeneration import effective_query
from backend.security_controls import valid_csrf

MAX_TEXT = 3000
MAX_CHUNKS = 20


class SpeechTextError(ValueError):
    pass


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'):
            self.skip += 1
        elif tag in ('p', 'br', 'div', 'li', 'tr', 'h1', 'h2', 'h3'):
            self.parts.append(' ')

    def handle_endtag(self, tag):
        if tag in ('script', 'style') and self.skip:
            self.skip -= 1
        elif tag in ('p', 'div', 'li', 'tr'):
            self.parts.append(' ')

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def speech_chunks(source):
    if not isinstance(source, str) or len(source) > 100000:
        raise SpeechTextError('This reply is too long for Read aloud (3,000 normalized characters, at most 20 chunks).')
    text = re.sub(r'(?ms)^[ \t]*(```|~~~)[^\n]*\n(.*?)^[ \t]*\1[ \t]*$', lambda m: escape(m[2]), source)
    text = re.sub(r'`([^`\n]+)`', lambda m: escape(m[1]), text)
    text = re.sub(r'^\s*(```|~~~)[^\n]*$', '', text, flags=re.M)
    text = re.sub(r'!?\[([^\]]*)\]\([^\n)]*\)', r'\1', text)
    parser = PlainText(); parser.feed(text); parser.close()
    text = ''.join(parser.parts)
    text = re.sub(r'^\s*(?:#{1,6}\s+|>\s*|[-+*]\s+|\d+[.)]\s+)', '', text, flags=re.M)
    text = re.sub(r'[`*_~\[\]]', '', text)
    text = unicodedata.normalize('NFC', ' '.join(text.split()))
    return bounded_chunks(text)


def selected_speech_text(source):
    """Project supported Markdown to the same plain text as the rendered selection."""
    if len(source) > 100000 or '\x00' in source:
        raise SpeechTextError('This response is too large or cannot be mapped for selected speech.')
    literals = []

    def literal(value):
        literals.append(escape(value))
        return f'\x00{len(literals)-1}\x00'

    text = re.sub(r'(?ms)^ {0,3}(```|~~~)[^\n]*\n(.*?)^ {0,3}\1[ \t]*$', lambda m: literal(m[2]), source)
    text = re.sub(r'(?<!`)(``?)([^`\n]+)\1(?!`)', lambda m: literal(m[2]), text)
    text = re.sub(r'\\([!-/:-@\[-`{-~])', lambda m: literal(m[1]), text)
    text = re.sub(r'(!?)\[([^\[\]\n]*)\]\([^\s)]*(?:[ \t]+"[^"\n]*")?\)', lambda m: '' if m[1] else m[2], text)

    def heading(match):
        value = match[1].rstrip()
        without_closing_marks = value.rstrip('#')
        if not without_closing_marks or without_closing_marks[-1].isspace():
            return without_closing_marks.rstrip()
        return value

    text = re.sub(r'(?m)^ {0,3}#{1,6}[ \t]+(.*)$', heading, text)
    text = re.sub(r'(?m)^[ \t]*(?:(?:>[ \t]*|[-+*][ \t]+|\d+[.)][ \t]+))+', '', text)
    text = re.sub(r'(?m)^[ \t]*(?:-{3,}|_{3,}|\*{3,}|=+)[ \t]*$', '', text)
    for marker, content in ((r'\*{1,3}', r'[^*\n]'), (r'_{1,3}', r'[^_\n]'), ('~~', r'[^~\n]')):
        text = re.sub(rf'(?<!\w)({marker})(?=\S)({content}+)\1(?!\w)', r'\2', text)
    text = re.sub(r'\x00(\d+)\x00', lambda m: literals[int(m[1])], text)
    parser = PlainText()
    parser.feed(text)
    parser.close()
    return unicodedata.normalize('NFC', ' '.join(''.join(parser.parts).split()))


def selected_chunks(source, selection):
    start, end, response_digest, span_digest = selection
    text = selected_speech_text(source)
    if digest(text) != response_digest or not 0 <= start < end <= len(text):
        raise SpeechTextError('This selection could not be matched to the saved response. Select supported response text or use the full-response speaker.')
    span = text[start:end]
    if digest(span) != span_digest or span != span.strip() or any(unicodedata.category(c).startswith('C') for c in span):
        raise SpeechTextError('This selection could not be matched to readable saved response text.')
    return bounded_chunks(span, selected=True)


def bounded_chunks(text, *, selected=False):
    scope = 'selection' if selected else 'whole reply'
    if not text or not any(c.isalnum() for c in text):
        raise SpeechTextError('This reply has no readable speech text.')
    if len(text) > MAX_TEXT:
        raise SpeechTextError(f'Read aloud supports the {scope} only up to 3,000 normalized characters and 20 chunks. Nothing was sent.')
    if any(c.isalpha() and 'LATIN' not in unicodedata.name(c, '') for c in text):
        raise SpeechTextError('Read aloud supports English speech only. This reply contains unsupported writing; no translation or speech request was made.')
    chunks, remaining = [], text
    while remaining:
        end = min(200, len(remaining))
        if len(remaining) > 200:
            natural = [m.end() for m in re.finditer(r'[.!?;:,](?=\s)', remaining[:200]) if m.end() >= 160]
            end = natural[-1] if natural else (remaining.rfind(' ', 0, 201) or 200)
            if end < 150: end = 200
        chunks.append(remaining[:end].strip())
        remaining = remaining[end:].lstrip()
    if len(chunks) > MAX_CHUNKS:
        raise SpeechTextError(f'This {scope} needs more than 20 speech chunks. Nothing was sent.')
    return text, chunks


def digest(text):
    return sha256(text.encode('utf-8')).hexdigest()


def owned_response(db, uid, cid, mid):
    if not db.table('conversations').select('id').eq('id', cid).eq('user_id', uid).execute().data:
        return None
    rows = effective_query(db, lambda t: t.select('*').eq('conversation_id', cid).eq('id', mid)).data
    if len(rows or []) != 1:
        return None
    row = rows[0]
    if row.get('role') != 'ai' or row.get('status') not in (None, 'completed') or not isinstance(row.get('content'), str):
        return None
    pid = row.get('reply_to_message_id')
    if pid is not None:
        prompts = effective_query(db, lambda t: t.select('*').eq('conversation_id', cid).eq('id', pid)).data
    else:
        # Legacy records predate explicit pairing: require the immediately preceding user turn.
        prompts = effective_query(db, lambda t: t.select('*').eq('conversation_id', cid).lt('id', mid).order('id', desc=True).range(0, 0)).data
    if not prompts or prompts[0].get('role') != 'user' or prompts[0].get('status') != 'completed':
        return None
    return row['content']


def answer_for_prompt(db, uid, cid, pid):
    if not db.table('conversations').select('id').eq('id', cid).eq('user_id', uid).execute().data:
        return None
    prompts = effective_query(db, lambda t: t.select('*').eq('conversation_id', cid).eq('id', pid)).data
    if not prompts or prompts[0].get('role') != 'user' or prompts[0].get('status') != 'completed':
        return None
    offset = 0
    while True:
        rows = effective_query(db, lambda t: t.select('*').eq('conversation_id', cid).order('id').range(offset, offset+499)).data or []
        for row in rows:
            if row['id'] > pid:
                return row['id'] if row.get('role') == 'ai' and row.get('reply_to_message_id') in (None, pid) else None
        if len(rows) < 500: return None
        offset += 500


class PlaybackPlans:
    """Bound per-process bookkeeping; worker switches fail closed, never regenerate."""
    def __init__(self):
        self.lock = Lock()
        self.entries = {}
        self.slots = BoundedSemaphore(8)

    def prepare(self, uid, cid, mid, fingerprint, count, provider=None, selection=None):
        with self.lock:
            now = monotonic()
            self.entries = {u: e for u, e in self.entries.items() if e['busy'] or e['expires'] > now}
            if self.entries.get(uid, {}).get('busy'):
                raise SpeechError('A prior speech request is still finishing. Stop cannot reclaim upstream quota; please wait.', 409)
            if uid not in self.entries and len(self.entries) >= 256:
                raise SpeechError('Speech is busy. Please try later.')
            token = secrets.token_urlsafe(24)
            self.entries[uid] = dict(token=token, cid=cid, mid=mid, fingerprint=fingerprint,
                                     count=count, next=0, busy=False, expires=now+600, provider=provider, selection=selection)
            return token

    def claim(self, uid, cid, mid, fingerprint, token, index, fallback=False, selection=None):
        with self.lock:
            e = self.entries.get(uid)
            if not e or any(e[k] != v for k, v in [('cid', cid), ('mid', mid), ('fingerprint', fingerprint), ('token', token), ('selection', selection)]) or e['expires'] < monotonic():
                raise SpeechError('Playback expired or changed. Start Read aloud again deliberately.', 409)
            pending = bool(getattr(e.get('provider'), 'fallback_ready', False))
            expected = e['next'] - 1 if fallback else e['next']
            if e['busy'] or index != expected or index >= e['count'] or (fallback != pending):
                raise SpeechError('This speech chunk was already requested or is out of order. It will not be retried.', 409)
            if not self.slots.acquire(blocking=False):
                raise SpeechError('Speech is busy. Please try later.')
            if fallback:
                e['provider'].acknowledge_fallback()
            else:
                e['next'] += 1
            e['busy'] = True
            return e.get("provider")

    def finish(self, uid, failed):
        with self.lock:
            e = self.entries[uid]
            e['busy'] = False
            if failed: e['expires'] = 0
            self.slots.release()


def install_read_aloud(app, database, provider):
    plans = PlaybackPlans()

    @app.after_request
    def private_speech(response):
        if request.endpoint == 'read_aloud':
            response.headers['Cache-Control'] = 'private, no-store'
            response.headers['X-Content-Type-Options'] = 'nosniff'
            response.headers['Cross-Origin-Resource-Policy'] = 'same-origin'
        return response

    @app.post('/conversation/<int:conversation_id>/read-aloud')
    def read_aloud(conversation_id):
        if 'user_id' not in session:
            return jsonify(error='Please log in again.', outcome='rejected'), 401
        if not valid_csrf(session.get('dashboard_csrf'), request.headers.get('X-CSRF-Token')):
            return jsonify(error='Invalid security token.', outcome='rejected'), 403
        if request.content_length is None or request.content_length > 2048:
            return jsonify(error='Invalid speech request size.', outcome='rejected'), 400
        data = request.get_json(silent=True)
        id_key = 'prompt_id' if isinstance(data, dict) and 'prompt_id' in data else 'message_id'
        base = {id_key, 'content_digest'}
        if not isinstance(data, dict) or set(data) - {'selection'} not in (base, base | {'playback_id', 'chunk_index'}, base | {'playback_id', 'chunk_index', 'app_fallback'}):
            return jsonify(error='Invalid speech request.', outcome='rejected'), 400
        mid, fingerprint = data[id_key], data['content_digest']
        if not isinstance(mid, str) or not re.fullmatch(r'[1-9][0-9]{0,18}', mid) or int(mid) > 9223372036854775807 or not isinstance(fingerprint, str) or not re.fullmatch(r'[a-f0-9]{64}', fingerprint):
            return jsonify(error='Invalid response selection.', outcome='rejected'), 400
        selection = None
        if 'selection' in data:
            value = data['selection']
            if (not isinstance(value, dict) or set(value) != {'start', 'end', 'digest', 'span_digest'} or
                    any(type(value[key]) is not int for key in ('start', 'end')) or
                    not 0 <= value['start'] < value['end'] <= 100000 or
                    any(not isinstance(value[key], str) or not re.fullmatch(r'[a-f0-9]{64}', value[key])
                        for key in ('digest', 'span_digest'))):
                return jsonify(error='Invalid selected-text range.', outcome='rejected'), 400
            selection = (value['start'], value['end'], value['digest'], value['span_digest'])
        uid = session['user_id']; claimed = False; failed = True
        try:
            if id_key == 'prompt_id':
                resolved = answer_for_prompt(database(), uid, conversation_id, int(mid))
                if resolved is None: raise SpeechError('Completed response not found.', 404)
                mid = str(resolved)
            source = owned_response(database(), uid, conversation_id, int(mid))
            if source is None:
                raise SpeechError('Completed response not found.', 404)
            if digest(source) != fingerprint:
                raise SpeechError('The displayed response is no longer selected. Refresh or select the current saved response.', 409)
            text, chunks = selected_chunks(source, selection) if selection else speech_chunks(source)
            selected_provider = provider()
            if not selected_provider.configured:
                raise SpeechError('Read aloud is not configured. Set GROQ_API_KEY privately and restart.')
            if 'playback_id' not in data:
                token = plans.prepare(uid, conversation_id, mid, fingerprint, len(chunks), selected_provider, selection)
                return jsonify(playback_id=token, message_id=mid, chunks=len(chunks), characters=len(text))
            index, token = data['chunk_index'], data['playback_id']
            if type(index) is not int or not 0 <= index < len(chunks) or not isinstance(token, str) or len(token) > 64:
                raise SpeechError('Invalid speech chunk.', 400)
            playback_provider = plans.claim(uid, conversation_id, mid, fingerprint, token, index, data.get("app_fallback") is True, selection); claimed = True
            if getattr(playback_provider, 'revision', None) != getattr(selected_provider, 'revision', None):
                raise SpeechError('Key settings changed. Start Read aloud again deliberately.', 409)
            audio = playback_provider.generate(chunks[index])
            # Recheck a selection/deletion that changed while upstream was in flight.
            current = owned_response(database(), uid, conversation_id, int(mid))
            if current is None or digest(current) != fingerprint:
                raise SpeechError('Response selection changed during speech generation. Playback canceled.', 409)
            failed = False
            return Response(audio, mimetype='audio/wav')
        except QuotaBlocked as error:
            return error.response()
        except AudioFallbackAvailable:
            failed = False
            return jsonify(error='Personal key lacks audio model permission. TARVX audio fallback is available for this active playback only.',
                           outcome='rejected', audio_fallback=True), 403
        except AudioAccessDenied:
            return jsonify(error='Audio model permission was definitively denied. No further fallback is available.', outcome='rejected'), 403
        except SpeechTextError as error:
            return jsonify(error=str(error), outcome='rejected'), 400
        except SpeechError as error:
            return jsonify(error=str(error), outcome=error.outcome), error.status
        except Exception:
            return jsonify(error='Speech could not be confirmed. No automatic retry was made.', outcome='unknown'), 503
        finally:
            if claimed: plans.finish(uid, failed)
