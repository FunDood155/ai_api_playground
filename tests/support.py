"""Hermetic application loader for offline unit and browser fixtures."""
import importlib.util
import os
from pathlib import Path
from unittest.mock import patch
from flask import request
from collections import OrderedDict
from hashlib import sha256
from threading import Lock
import time


def load_test_app(environment=None, *, abuse_controls=False):
    """Import only with synthetic configuration and mocked SDK constructors.

    Explicit overrides let configuration tests exercise startup validation without
    inheriting a developer's APP_ENV, RPC selector, proxy or credentials.
    """
    path = Path(__file__).resolve().parents[1] / 'app.py'
    spec = importlib.util.spec_from_file_location('theme_test_app', path)
    module = importlib.util.module_from_spec(spec)
    values = {
        'GEMINI_API_KEY': 'offline', 'SUPABASE_URL': 'https://offline.invalid',
        'SUPABASE_KEY': 'offline', 'FLASK_SECRET_KEY': 'offline-test-only',
        'APP_ENV': 'testing', 'AI_COMPLETION_RPC': 'complete_ai_prompt_with_model',
    }
    values.update(environment or {})
    with patch('dotenv.load_dotenv'), patch('google.genai.Client'), \
         patch('backend.terminal_logging.setup_hosted_logging'), \
         patch('supabase.create_client'), patch.dict(os.environ, values, clear=True):
        spec.loader.exec_module(module)
    module.app.template_folder = str(path.parent / 'templates')
    module.app.static_folder = str(path.parent / 'static')
    module.app.config.update(TESTING=True)
    module.key_service.database = lambda: LegacyKeyDatabase()
    module.key_service.environment = dict(values)  # Never consult restored host secrets in offline tests.
    if not abuse_controls:
        module.session_is_current = lambda uid, version: True
        module.login_session_version = lambda user: user.get("session_version", 1)
        module.first_send_rejected = lambda uid, receipt: False
        module.write_first_send = lambda uid, receipt, creation=None: fixture_first_send(module, receipt, creation)
        module.app.extensions['shared_usage'].database = lambda: PermissiveUsageDatabase()
        module.app.extensions['shared_usage'].admin = lambda uid: False
        module.login_throttle, module.registration_throttle = LoginThrottle(), RegistrationThrottle()
        module.auth_admission.admit = lambda kind, username: fixture_admission(module, kind, username)
    return module


def fixture_admission(module, kind, username):
    if kind == 'login':
        allowed = module.login_throttle.allow(request.remote_addr, username)
    else:
        allowed = module.registration_throttle.allow(request.remote_addr)
    return None if allowed else 900


def fixture_first_send(module, receipt, creation):
    if creation is None:
        return {'state': 'rejected'}
    rows = module.supabase.table('conversations').insert(dict(creation, new_chat_request_id=receipt)).execute().data
    if not isinstance(rows, list) or len(rows) != 1:
        raise ValueError()
    return dict(rows[0], state='created')


class PermissiveUsageDatabase:
    def __init__(self):
        self.blocked = {}

    def decision(self, model):
        return (dict(allowed=False, reason=self.blocked[model]) if model in self.blocked
                else dict(allowed=True))

    def rpc(self, name, params):
        from types import SimpleNamespace
        if name not in {'tarvx_ai_admit', 'tarvx_ai_release', 'tarvx_ai_availability'}:
            raise AssertionError(name)
        data = None
        if name == 'tarvx_ai_availability':
            data = {row['model']: self.decision(row['model']) for row in params['p_models']}
        if name == 'tarvx_ai_admit':
            data = self.decision(params['p_model'])
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=data))


class LegacyKeyDatabase:
    """Old fixture schemas intentionally do not contain the new optional table."""
    def table(self, name):
        if name != 'tarvx_provider_keys':
            raise AssertionError('Unexpected key-service table')
        from postgrest.exceptions import APIError
        raise APIError({'code':'PGRST205','message':'Synthetic optional table absent'})


def routing_fields(module, uid=1, client=None):
    """Explicit current snapshots for intentional sends; negatives still reach the server."""
    if client is not None:
        with client.session_transaction() as session:uid=session['user_id']
    # Fixture preparation is not part of the HTTP request under observation.
    queries=getattr(module.supabase,'queries',None)
    count=len(queries) if queries is not None else 0
    try:
        keys=module.key_service.read(uid)
        try:
            route=module.global_routing.read(uid)
            try:order=module.global_routing.order(route,keys)
            except ValueError:order=[]
            revision=route['revision']
        except ValueError:
            revision=1;order=[]
        return dict(routing_revision=revision,credential_revision=keys.revision,confirmed_models=order)
    finally:
        if queries is not None:del queries[count:]


class LoginThrottle:
    """Bounded, thread-safe fixed windows per client and client/account pair.

    No account-wide lock: another IP cannot lock out a victim's account.
    Rejected attempts do not extend the window. This is per-process only.
    """
    def __init__(self, window=900, client_limit=30, pair_limit=5, max_entries=4096, clock=time.monotonic):
        self.window = window
        self.client_limit = client_limit
        self.pair_limit = pair_limit
        self.max_entries = max_entries
        self.clock = clock
        self.entries = OrderedDict()
        self.lock = Lock()

    def allow(self, client, username):
        # Hash identifiers so no raw username/IP is retained in this cache.
        client_key = sha256((client or "unknown").encode()).digest()
        account_key = sha256(username.casefold().encode()).digest()
        keys = [(client_key,), (client_key, account_key)]
        with self.lock:
            now = self.clock()
            # Entries remain ordered by creation, not access; O(expired entries).
            while self.entries and next(iter(self.entries.values()))[0] <= now:
                self.entries.popitem(last=False)
            for key, limit in zip(keys, [self.client_limit, self.pair_limit]):
                if key in self.entries and self.entries[key][1] >= limit:
                    return False
            missing = sum(key not in self.entries for key in keys)
            # Fail closed for new buckets until a slot expires, rather than
            # allowing identifier churn to evict an attacker's active limits.
            if len(self.entries) + missing > self.max_entries:
                return False
            for key in keys:
                expires, count = self.entries.get(key, (now + self.window, 0))
                self.entries[key] = (expires, count + 1)
            return True


class RegistrationThrottle:
    """Separate bounded per-client fixed windows; local to this process."""
    def __init__(self, window=900, limit=10, max_entries=4096, clock=time.monotonic):
        self.window, self.limit = window, limit
        self.max_entries, self.clock = max_entries, clock
        self.entries = OrderedDict()
        self.lock = Lock()

    def allow(self, client):
        key = sha256((client or "unknown").encode()).digest()
        with self.lock:
            now = self.clock()
            while self.entries and next(iter(self.entries.values()))[0] <= now:
                self.entries.popitem(last=False)
            if key not in self.entries and len(self.entries) >= self.max_entries:
                return False
            expires, count = self.entries.get(key, (now + self.window, 0))
            if count >= self.limit:
                return False
            self.entries[key] = (expires, count + 1)
            return True

def expected_auto_route(primary, eligible, cap=3):
    """Independent policy oracle: first eligible model per other provider, then stable remaining rank."""
    from backend.model_fallback import AUTO_BACKUP_ORDER, model_provider
    ranked = [m for m in AUTO_BACKUP_ORDER if m in eligible and m != primary]
    leaders = []
    for provider in ('groq', 'openrouter', 'gemini'):
        if provider != model_provider(primary):
            first = next((m for m in ranked if model_provider(m) == provider), None)
            if first:
                leaders.append(first)
    leaders.sort(key=ranked.index)
    return [primary, *leaders, *(m for m in ranked if m not in leaders)][:cap]
