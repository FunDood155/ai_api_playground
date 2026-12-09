"""Persistent auth admission and shared-provider usage policy."""
import hashlib
import hmac
import ipaddress
import json
import unicodedata
from contextlib import contextmanager
from datetime import datetime, timezone
from math import ceil
from uuid import NAMESPACE_URL, uuid4, uuid5

from flask import current_app, g, jsonify, request

from backend.model_fallback import MODEL_CATALOG, ModelAttemptSkipped, model_provider


MESSAGES = {
    'chat_day': 'Your daily shared chat allowance has been reached. It resets at midnight India time.',
    'chat_minute': 'Your shared chat minute limit has been reached.',
    'shared_busy': 'Another shared-key generation is running. Try again when it finishes.',
    'openrouter_user': 'Your daily quota for shared OpenRouter models has been reached. Select another available model or use a personal key.',
    'openrouter_app': 'The app-wide daily quota for shared OpenRouter models has been reached. Select another available model or use a personal key.',
    'provider_budget': 'This shared provider or model has reached its TARVX attempt limit.',
    'quota_unavailable': 'Shared-key quota checks are temporarily unavailable. Try again later or use a personal key.',
    'duplicate': 'This provider attempt was already registered. Check saved history before resending.',
    'credential_unavailable': 'The selected credential is unavailable. Review My API Keys.',
}


class QuotaBlocked(ModelAttemptSkipped):
    def __init__(self, reason, reset_at=None):
        self.reason = reason
        self.reset_at = reset_at
        self.code = {
            'credential_unavailable': 409, 'duplicate': 409, 'quota_unavailable': 503,
        }.get(reason, 429)
        super().__init__(MESSAGES[reason])

    def public(self):
        return dict(reason=self.reason, message=str(self), reset_at=self.reset_at)

    def response(self, **fields):
        response = jsonify(error=str(self), error_code=self.reason, quota=self.public(),
                           outcome='rejected', retry_allowed=False, **fields)
        response.status_code = self.code
        if self.reset_at:
            when = datetime.fromisoformat(self.reset_at)
            response.headers['Retry-After'] = str(max(1, ceil((when - datetime.now(timezone.utc)).total_seconds())))
        return response


def rule(scope, limit, seconds, reason='provider_budget', zone=None):
    return dict(scope=scope, limit=limit, seconds=seconds, reason=reason, zone=zone)


# Groq public free-plan model ceilings. Shared app/project limits can differ.
GROQ_DEFAULTS = {
    'groq:openai/gpt-oss-20b': (30, 1000),
    'groq:openai/gpt-oss-120b': (30, 1000),
    'groq:qwen/qwen3.8-27b': (30, 1000),
    'groq:canopylabs/orpheus-v1-english': (10, 100),
    'groq:whisper-large-v3': (20, 2000),
    'groq:whisper-large-v3-turbo': (20, 2000),
}


class SharedUsage:
    def __init__(self, database, admin, raw_budgets=None):
        self.database, self.admin = database, admin
        self.budgets = {model: dict(rpm=rpm, rpd=rpd) for model, (rpm, rpd) in GROQ_DEFAULTS.items()}
        self.budgets['gemini-embedding-001'] = dict(rpm=10,rpd=100)
        values = json.loads(raw_budgets) if raw_budgets else {}
        scopes = set(GROQ_DEFAULTS) | set(MODEL_CATALOG) | {'gemini', 'groq', 'gemini-embedding-001'}
        if not isinstance(values, dict):
            raise ValueError('TARVX_SHARED_ATTEMPT_LIMITS must be a JSON object.')
        for scope, limits in values.items():
            if (scope not in scopes or scope.startswith('openrouter:') or not isinstance(limits, dict)
                    or not set(limits) <= {'rpm', 'rpd'}
                    or any(type(n) is not int or not 1 <= n <= 100000 for n in limits.values())):
                raise ValueError('Invalid TARVX_SHARED_ATTEMPT_LIMITS policy.')
            self.budgets.setdefault(scope, {}).update(limits)

    def rules(self, provider, model):
        if provider == 'openrouter':
            # Rolling windows avoid guessing the upstream reset clock.
            return [rule('user', 5, 86400, 'openrouter_user'),
                    rule('provider', 35, 86400, 'openrouter_app')]
        zone = 'America/Los_Angeles' if provider == 'gemini' else None
        limits = []
        for scope, key in (('provider', provider), ('model', model)):
            policy = self.budgets.get(key, {})
            if 'rpm' in policy:
                limits.append(rule(scope, policy['rpm'], 60))
            if 'rpd' in policy:
                limits.append(rule(scope, policy['rpd'], None if zone else 86400, zone=zone))
        return limits

    def request(self, uid, operation=None):
        return UsageRequest(self, uid, operation)


class UsageRequest:
    def __init__(self, service, uid, operation):
        self.service, self.uid = service, uid
        self.operation = str(uuid5(NAMESPACE_URL, operation)) if operation else str(uuid4())
        self.worker = str(uuid4())
        self.admin = bool(service.admin(uid))
        self.leased = False
        self.uncertain = False

    def check(self, source, provider, model, *, logical, preview=False, phase=""):
        if source == 'personal' or self.admin:
            return
        if source != 'app':
            raise QuotaBlocked('credential_unavailable')
        try:
            result = self.service.database().rpc('tarvx_ai_admit', dict(
                p_uid=self.uid, p_operation=self.operation, p_worker=self.worker,
                p_attempt=phase + model, p_provider=provider, p_model=model, p_logical=logical,
                p_budgets=self.service.rules(provider, model), p_preview=preview,
            )).execute().data
            denied = read_decision(result)
            if denied is None:
                self.leased = self.leased or not preview
                return
        except Exception:
            raise QuotaBlocked('quota_unavailable') from None
        raise denied

    def availability(self, models):
        if not models or self.admin:
            return {}
        try:
            result = self.service.database().rpc('tarvx_ai_availability', dict(
                p_uid=self.uid, p_operation=self.operation, p_worker=self.worker, p_models=[
                    dict(model=model, provider=model_provider(model),
                         budgets=self.service.rules(model_provider(model), model)) for model in models
                ],
            )).execute().data
            if not isinstance(result, dict) or set(result) != set(models):
                raise ValueError()
            decisions = {model: read_decision(value) for model, value in result.items()}
            return {model: decision for model, decision in decisions.items() if decision is not None}
        except Exception:
            return {model: QuotaBlocked('quota_unavailable') for model in models}

    @contextmanager
    def dispatch(self, source, provider, model, *, logical, phase=""):
        self.check(source, provider, model, logical=logical, phase=phase)
        try:
            yield
        except Exception as error:
            code = getattr(error, 'code', getattr(error, 'status', None))
            if source == 'app' and (type(code) is not int or getattr(error, 'outcome', None) == 'unknown'):
                self.uncertain = True
            raise

    def release(self):
        if self.leased and not self.uncertain:
            try:
                self.service.database().rpc('tarvx_ai_release', dict(
                    p_uid=self.uid, p_worker=self.worker)).execute()
            except Exception:
                current_app.logger.warning('Shared generation lease release was unavailable.')


def usage_request(uid, operation=None):
    usages = g.setdefault('shared_usage_requests', {})
    if operation not in usages:
        usages[operation] = current_app.extensions['shared_usage'].request(uid, operation)
    return usages[operation]


def read_decision(result):
    if not isinstance(result, dict) or type(result.get('allowed')) is not bool:
        raise ValueError()
    if result['allowed']:
        return None
    reason = result['reason']
    reset = result.get('reset_at')
    if reset is not None and datetime.fromisoformat(reset).utcoffset() is None:
        raise ValueError()
    return QuotaBlocked(reason, reset)


def blocked_models(usage, state, models):
    eligible = set(state.eligible)
    blocked = {model: QuotaBlocked('credential_unavailable') for model in models if model not in eligible}
    shared = [model for model in models if model in eligible and state.rows[model_provider(model)]['mode'] == 'app']
    return {**blocked, **usage.availability(shared)}


def client_address(hosted):
    value = request.headers.get('X-Forwarded-For') if hosted else request.remote_addr
    try:
        address = ipaddress.ip_address(value or '')
        return str(getattr(address, 'ipv4_mapped', None) or address)
    except ValueError:
        return 'unknown'


class AuthAdmission:
    def __init__(self, database, secret, hosted):
        self.database, self.secret, self.hosted = database, secret.encode(), hosted

    def admit(self, kind, username=''):
        client = client_address(self.hosted)
        normalized = unicodedata.normalize('NFKC', username[:256]).casefold()

        def digest(*parts):
            data = json.dumps(['tarvx-auth-v1', kind, *parts], ensure_ascii=True).encode()
            return hmac.new(self.secret, data, hashlib.sha256).hexdigest()

        result = self.database().rpc('tarvx_auth_admit', dict(
            p_kind=kind, p_client=digest(client),
            p_pair=digest(client, normalized) if kind == 'login' else None,
        )).execute().data
        if result == {'allowed': True}:
            return None
        wait = result.get('retry_after')
        if result.get('allowed') is False and type(wait) is int and 1 <= wait <= 900:
            return wait
        raise ValueError('Invalid authentication admission response.')


def session_version(database, uid):
    rows = database.table('users').select('session_version').eq('id', uid).limit(2).execute().data
    if not rows:
        return None
    if len(rows) != 1 or type(rows[0].get('session_version')) is not int or rows[0]['session_version'] < 1:
        raise ValueError('Session version unavailable.')
    return rows[0]['session_version']


def rejected_first_send(database, uid, receipt):
    rows = database.table('tarvx_rejected_first_sends').select('expires_at').eq(
        'user_id', uid).eq('request_id', receipt).limit(1).execute().data
    return bool(rows and datetime.fromisoformat(rows[0]['expires_at']) > datetime.now(timezone.utc))


def model_dispatch(usage, state, model, *, logical=True, phase=""):
    provider = model_provider(model)
    return usage.dispatch(state.rows[provider]['mode'], provider, model, logical=logical, phase=phase)
