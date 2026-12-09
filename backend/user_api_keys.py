"""Owner-scoped, write-only credentials and immutable per-request routing snapshots.

Provider authorization is required before any new or replacement key is saved. Only version counters (never keys/ciphertexts) leave
this module. Only a fresh unactivated missing table permits legacy app sources;
activated/schema read failures close routing rather than accidentally overriding a previously selected personal source.
"""
import base64
from hashlib import sha256
import json
import os
import secrets
from time import sleep
from httpx import TransportError
from types import SimpleNamespace

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from flask import g, jsonify, request, session, has_request_context
from google import genai
from google.genai import types
from backend.model_fallback import MODEL_CATALOG, AUTO_BACKUP_ORDER, model_provider, resolve_model_attempts
from backend.abuse_protection import QuotaBlocked, model_dispatch
from backend.conversation_titles import TITLE_LOG, TITLE_OUTPUT_TOKENS
from contextlib import nullcontext
from backend.groq_provider import GroqProvider
from backend.openrouter_provider import OpenRouterProvider
from backend.groq_speech import GroqSpeech
from backend.groq_transcription import GroqTranscription
from backend.security_controls import valid_csrf
from backend.personal_key_authorization import authorize, AuthorizationError, AuthorizationLimiter, gemini_authorization_client

PROVIDERS = ('gemini', 'groq', 'openrouter')
MODES = ('app', 'personal', 'disabled')
TABLE = 'tarvx_provider_keys'


class KeySettingsError(ValueError):
    """Safe public error; never interpolate SDK, DB or cryptography exceptions."""


def owner_id(value):
    if type(value) is not int or not 1 <= value <= 9223372036854775807:
        raise KeySettingsError('Please log in again.')
    return value


def master_cipher(value):
    try:
        raw = base64.b64decode(value, altchars=b'-_', validate=True)
        if len(raw) != 32:
            raise ValueError
        return AESGCM(raw)
    except Exception:
        raise KeySettingsError('Personal key encryption is unavailable. Contact the operator.') from None


def validate_key(value):
    if not isinstance(value, str) or not 16 <= len(value) <= 4096 or any(not 33 <= ord(c) <= 126 for c in value):
        raise KeySettingsError('Enter a valid provider key without spaces or control characters.')
    return value


def aad(uid, provider):
    owner_id(uid)
    if provider not in PROVIDERS:
        raise KeySettingsError('Unsupported provider.')
    return f'TARVX/provider-key/v1/{uid}/{provider}'.encode()


def encrypt_key(cipher, uid, provider, value):
    nonce = secrets.token_bytes(12)
    payload = cipher.encrypt(nonce, validate_key(value).encode(), aad(uid, provider))
    return 'v1.' + base64.urlsafe_b64encode(nonce + payload).decode()


AUTHORIZED_MAGIC = b'\x00TARVX-authorized-2\x00'


def encrypt_authorized_key(cipher, uid, provider, key, model):
    raw = validate_key(key).encode('ascii')
    if model_provider(model) != provider:
        raise KeySettingsError('Invalid authorization model.')
    # Binary payload avoids JSON escaping expansion for the existing 6000-char
    # SQL limit. A different AAD domain prevents old chosen plaintext being proof.
    body = AUTHORIZED_MAGIC + len(raw).to_bytes(2, 'big') + raw + model.encode('ascii')
    nonce = secrets.token_bytes(12)
    encrypted = cipher.encrypt(nonce, body, aad(uid, provider) + b'/authorized/v2')
    return 'v1.' + base64.urlsafe_b64encode(nonce + encrypted).decode()


def credential_envelope(cipher, uid, provider, value):
    try:
        if not isinstance(value,str) or not value.startswith('v1.') or len(value)>6000:
            raise ValueError
        raw=base64.b64decode(value[3:],altchars=b'-_',validate=True)
        try:
            body=cipher.decrypt(raw[:12],raw[12:],aad(uid,provider)+b'/authorized/v2')
        except Exception:
            legacy=cipher.decrypt(raw[:12],raw[12:],aad(uid,provider)).decode()
            return validate_key(legacy), None
        if not body.startswith(AUTHORIZED_MAGIC):raise ValueError
        rest=body[len(AUTHORIZED_MAGIC):]
        length=int.from_bytes(rest[:2],'big')
        key=validate_key(rest[2:2+length].decode('ascii'))
        model=rest[2+length:].decode('ascii')
        if model_provider(model)!=provider:raise ValueError
        return key,model
    except Exception:
        raise KeySettingsError('Personal key could not be unlocked. No TARVX key substitution was made.') from None


def decrypt_key(cipher, uid, provider, value):
    return credential_envelope(cipher,uid,provider,value)[0]


def consent_prompt(prompt, revision):
    """Reuse existing grant digest storage without changing the workspace schema."""
    return json.dumps([prompt, revision], separators=(',', ':'), ensure_ascii=True)


class KeySnapshot:
    # Deliberately no dataclass/repr: diagnostic repr must never include ciphertext.
    def __init__(self, service, uid, rows, installed):
        self.service, self.uid, self.installed = service, owner_id(uid), installed
        self.rows = {p: dict(mode='app', version=0, ciphertext=None) for p in PROVIDERS}
        seen = set()
        for row in rows:
            if row.get('user_id') != uid or row.get('provider') not in PROVIDERS:
                raise KeySettingsError('Provider settings could not be verified.')
            p = row['provider']
            if p in seen:
                raise KeySettingsError('Provider settings could not be verified.')
            seen.add(p)
            if row.get('mode') not in MODES or type(row.get('version')) is not int or row['version'] < 1:
                raise KeySettingsError('Provider settings could not be verified.')
            self.rows[p] = row
        self.versions = {p: self.rows[p]['version'] for p in PROVIDERS}
        self.revision = sha256(json.dumps(['authorized-2', uid, self.versions], sort_keys=True).encode()).hexdigest()
        self._clients = {}

    def credential(self, provider):
        return credential_envelope(self.service.cipher(),self.uid,provider,self.rows[provider]['ciphertext'])

    def authorization_model(self, provider):
        try:return self.credential(provider)[1]
        except KeySettingsError:return None

    def personal_key(self, provider):
        key,model=self.credential(provider)
        if not model:
            raise KeySettingsError('Verification needed. Reauthorize or replace this personal key in My API Keys.')
        return key

    def usable(self, provider):
        row = self.rows[provider]
        if row['mode'] == 'disabled':
            return False
        if row['mode'] == 'app':
            return self.service.app_available(provider)
        try:
            self.personal_key(provider)
            return True
        except KeySettingsError:
            return False

    @property
    def eligible(self):
        return [m for m in AUTO_BACKUP_ORDER if self.usable(model_provider(m))]

    def order(self, primary, mode='auto', backups=None, max_attempts=3):
        return resolve_model_attempts(primary, mode, backups, self.eligible, max_attempts)

    def client(self, provider):
        if not self.usable(provider):
            raise KeySettingsError('Provider is disabled or its selected credential is unavailable. Review My API Keys.')
        if self.rows[provider]['mode'] == 'app':
            return self.service.app_clients()[provider]
        if provider not in self._clients:
            self._clients[provider] = self.service.personal_client(provider, self.personal_key(provider))
        return self._clients[provider]

    def public(self):
        try:
            self.service.cipher()
            encryption_ready = True
        except KeySettingsError:
            encryption_ready = False
        return dict(revision=self.revision, management_ready=self.installed and encryption_ready and self.service.activated,
                    providers={p: dict(mode=r['mode'], saved=bool(r['ciphertext']), usable=self.usable(p),
                        authorized=bool(self.authorization_model(p)), authorized_model=self.authorization_model(p),
                        authorized_model_label=MODEL_CATALOG.get(self.authorization_model(p),{}).get('label'),
                        verification_needed=bool(r['ciphertext']) and not bool(self.authorization_model(p)),
                        app_available=self.service.app_available(p)) for p, r in self.rows.items()},
                    eligible=self.eligible)


class UserKeyService:
    def __init__(self, database, app_clients, app_available, environment=None, *, admit_usage=None):
        self.admit_usage = admit_usage
        self.database, self.app_clients, self.app_available = database, app_clients, app_available
        self.environment = os.environ if environment is None else environment
        self._schema_seen = False
        self.authorization_limiter = AuthorizationLimiter()

    @property
    def activated(self):
        return self.environment.get("TARVX_API_KEYS_ACTIVATED") == "1"

    def cipher(self):
        return master_cipher(self.environment.get('TARVX_API_KEY_MASTER_KEY', ''))

    def read(self, uid):
        uid = owner_id(uid)
        try:
            for attempt in range(3):
                try:
                    rows = self.database().table(TABLE).select('user_id,provider,mode,ciphertext,version').eq('user_id', uid).execute().data
                    break
                except Exception as error:
                    if attempt == 2 or not (isinstance(error, TransportError) or
                            str(getattr(error, 'code', '')) in {'502', '503', '504', 'PGRST000', 'PGRST001', 'PGRST002'}):
                        raise
                    sleep(0.05 * (attempt + 1))
            if not isinstance(rows, list) or len(rows) > 3:
                raise ValueError
            snapshot = KeySnapshot(self, uid, rows, True)
            self._schema_seen = True
            return snapshot
        except KeySettingsError:
            raise
        except Exception as error:
            # Only a specifically absent table is a legacy-installation condition.
            if (getattr(error, 'code', None) in ('42P01', 'PGRST205')
                    and not self.activated and not self._schema_seen):
                return KeySnapshot(self, uid, [], False)
            raise KeySettingsError('Provider settings are unavailable. Try again later.') from None

    def current(self):
        uid = owner_id(session.get('user_id'))
        if 'api_key_snapshot' not in g:
            g.api_key_snapshot = self.read(uid)
        return g.api_key_snapshot

    @staticmethod
    def personal_client(provider, key):
        if provider == 'groq':
            return GroqProvider(key)
        if provider == 'openrouter':
            return OpenRouterProvider(key)
        return genai.Client(api_key=key, http_options=types.HttpOptions(
            timeout=90000, retry_options=types.HttpRetryOptions(attempts=1)))

    def verification_client(self, provider, key):
        return gemini_authorization_client(key) if provider == 'gemini' else self.personal_client(provider,key)

    def change(self, uid, data):
        state = self.read(uid)
        if not self.activated:
            raise KeySettingsError("Personal key management is not activated by the operator.")
        if not state.installed:
            raise KeySettingsError('API key management needs the reviewed migration before activation.')
        if not isinstance(data, dict) or set(data) - {'provider', 'action', 'mode', 'key', 'revision', 'confirm_app'}:
            raise KeySettingsError('Invalid key settings request.')
        p, action = data.get('provider'), data.get('action')
        if p not in PROVIDERS or action not in ('authorize', 'reauthorize', 'mode', 'remove') or data.get('revision') != state.revision:
            raise KeySettingsError('Settings changed or are invalid. Reload My API Keys and review again.')
        expected_fields = {'provider', 'action', 'revision'} | ({'key'} if action == 'authorize' else
            {'mode'} if action == 'mode' else {'confirm_app'} if action == 'remove' else set())
        if set(data) != expected_fields:
            raise KeySettingsError('Invalid key settings request fields.')
        row = dict(state.rows[p])
        if action in ('authorize', 'reauthorize'):
            cipher = self.cipher()  # Must be ready before using anyone's quota.
            key = validate_key(data.get('key')) if action == 'authorize' else state.credential(p)[0]
            with self.authorization_limiter.claim(uid):
                model = authorize(p,key,self.verification_client)
                # The original entire-account revision must survive upstream work.
                if has_request_context() and session.get('user_id') != uid:
                    raise KeySettingsError('Account changed during authorization. Nothing was saved.')
                latest = self.read(uid)
                if latest.revision != state.revision:
                    raise KeySettingsError('Settings changed during authorization. Nothing was saved. Reload and review again.')
                row['ciphertext'] = encrypt_authorized_key(cipher,uid,p,key,model)
                row['mode'] = 'personal'
                return self._commit(uid,p,row,state)
        elif action == 'mode':
            if data.get('mode') not in MODES:
                raise KeySettingsError('Choose TARVX Key, My Key or Disable.')
            row['mode'] = data['mode']
        else:
            if row['mode'] == 'personal':
                if data.get('confirm_app') is not True or not self.app_available(p):
                    raise KeySettingsError('Select another safe mode first, or explicitly confirm TARVX Key before removing this selected key.')
                row['mode'] = 'app'
            row['ciphertext'] = None
        return self._commit(uid,p,row,state)

    def _commit(self,uid,p,row,state):
        prospective = KeySnapshot(self, uid, [], True)
        prospective.rows = {q: (row if q == p else dict(r)) for q, r in state.rows.items()}
        if row['mode'] == 'personal' and not prospective.usable(p):
            raise KeySettingsError('Verification needed. Reauthorize or replace this personal key before selecting My Key.')
        if sum(r['mode'] == 'disabled' for r in prospective.rows.values()) > 2 or not prospective.eligible:
            raise KeySettingsError('Keep at least one provider with a usable selected credential active. To add the first usable key, choose Authorize & Save.')
        try:
            # All-account versions + per-owner transaction lock prevent concurrent
            # final-provider disables and stale saves/removes, including other workers.
            result = self.database().rpc('tarvx_change_provider_key', dict(
                p_user_id=uid, p_provider=p, p_versions=state.versions,
                p_mode=row['mode'], p_ciphertext=row['ciphertext'],
                p_usable=[q for q in PROVIDERS if prospective.usable(q)])).execute().data
            if result is not True:
                raise ValueError
        except Exception:
            raise KeySettingsError('Save outcome could not be confirmed. Reopen My API Keys and review current state before trying again.') from None
        try:
            return self.read(uid).public()
        except Exception:
            raise KeySettingsError('Save outcome could not be confirmed. Reopen My API Keys and review current state before trying again.') from None

    def auxiliary(self, prompt, instruction=None, max_tokens=8192, timeout=15000, operation=None):
        state = self.current()
        eligible = state.eligible
        if not eligible:
            raise KeySettingsError('No eligible text provider is available.')
        return self._generate_auxiliary(state, eligible[0], prompt, instruction, max_tokens, timeout, operation)

    def _generate_auxiliary(self, state, model, prompt, instruction, max_tokens, timeout, operation):
        provider = model_provider(model)
        client = state.client(provider)
        admission = (model_dispatch(self.admit_usage(state.uid, operation), state, model, logical=False)
                     if self.admit_usage else nullcontext())
        with admission:
            if provider == 'gemini':
                return client.models.generate_content(model=model, contents=prompt,
                    config=types.GenerateContentConfig(system_instruction=instruction,
                        max_output_tokens=max_tokens, http_options=types.HttpOptions(
                            timeout=timeout, retry_options=types.HttpRetryOptions(attempts=1))))
            return client.generate([], prompt, instruction, model_id=model,
                                   max_tokens=max_tokens, timeout=timeout / 1000)

    def audio(self, kind, app_provider):
        from backend.groq_audio_access import AudioAction
        state = self.current()
        personal = state.rows['groq']['mode'] == 'personal'
        # Chat Disable deliberately chooses app speech, not a retained saved key.
        primary = ((GroqSpeech if kind == 'speech' else GroqTranscription)(state.personal_key('groq'))
                   if personal else app_provider)
        audio_revision = sha256(json.dumps([state.uid, 'groq-audio', personal,
            state.rows['groq']['version'] if personal else 0]).encode()).hexdigest()
        def admit(operation, args, is_personal):
            from backend.groq_speech import MODEL
            from backend.groq_transcription import MODELS
            model = MODEL if operation == 'generate' else MODELS[args[-1]]
            return self.admit_usage(state.uid).dispatch('personal' if is_personal else 'app', 'groq',
                                           'groq:' + model, logical=False)

        return AudioAction(primary, app_provider, personal, audio_revision, admit if self.admit_usage else None)

    def title_client(self, operation=None):
        def generate_content(*, model, contents, config):
            try:
                state = self.current()
                eligible = state.eligible
                if not eligible:
                    TITLE_LOG.warning("[AI Title] Skipped: no eligible title model")
                    return None
                selected = model if model in MODEL_CATALOG and model in eligible else eligible[0]
                TITLE_LOG.info("[AI Title] Selected provider %s, model %s", model_provider(selected), selected)
                return self._generate_auxiliary(state, selected, contents, config.system_instruction,
                                                TITLE_OUTPUT_TOKENS, 12000, operation)
            except QuotaBlocked as error:
                TITLE_LOG.warning("[AI Title] Admission blocked: %s", error.reason)
            except KeySettingsError:
                TITLE_LOG.warning("[AI Title] Skipped: title credentials unavailable")
            return None
        return SimpleNamespace(models=SimpleNamespace(generate_content=generate_content))


def install_user_keys(app, service):
    @app.teardown_request
    def close_personal_clients(error):
        snapshot = g.get('api_key_snapshot')
        if snapshot:
            client = snapshot._clients.get('gemini')
            if client is not None:
                try:
                    client.close()
                except Exception:
                    pass  # Cleanup never logs credential-bearing SDK diagnostics.

    @app.after_request
    def private_key_settings(response):
        if request.path == '/account/api-keys':
            response.headers['Cache-Control'] = 'private, no-store'
            response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    @app.route('/account/api-keys', methods=['GET', 'POST'])
    def user_key_settings():
        if type(session.get('user_id')) is not int:
            return jsonify(error='Please log in again.'), 401
        if not request.is_secure and app.config.get('APP_ENV') == 'production':
            return jsonify(error='HTTPS is required for key settings.'), 403
        if request.method == 'POST':
            if not valid_csrf(session.get('dashboard_csrf'), request.headers.get('X-CSRF-Token')):
                return jsonify(error='Invalid security token.'), 403
            if request.content_length is None or request.content_length > 12288:
                return jsonify(error='Invalid key settings request size.'), 413
        try:
            if request.method == 'GET':
                return jsonify(service.read(session['user_id']).public())
            return jsonify(service.change(session['user_id'], request.get_json(silent=True)))
        except AuthorizationError as error:
            return jsonify(error=str(error), save_outcome='not_saved'), error.status
        except KeySettingsError as error:
            return jsonify(error=str(error)), 409
        except Exception:
            return jsonify(error='Key settings could not be confirmed. Reload and review again.'), 503
