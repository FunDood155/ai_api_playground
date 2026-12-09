"""Defensive policy checks using synthetic sessions, providers and quota responses."""
from copy import deepcopy
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from flask import Flask
from werkzeug.security import check_password_hash, generate_password_hash

from backend.abuse_protection import AuthAdmission, QuotaBlocked, SharedUsage, blocked_models
from backend.model_fallback import AUTO_BACKUP_ORDER, MODEL_CATALOG, ModelAttemptsFailed, model_provider, run_model_fallback
from support import expected_auto_route, load_test_app, routing_fields
from test_conversation_titles import TitleDatabase


class UsageDatabase:
    def __init__(self):
        self.blocked = {}
        self.preview_only = False
        self.unavailable = False
        self.calls = []

    def rpc(self, name, params):
        self.calls.append((name, params))
        if self.unavailable:
            raise ConnectionError()
        if name == 'tarvx_ai_availability':
            result = {row['model']: (dict(allowed=True) if self.preview_only else self.result(row['model']))
                      for row in params['p_models']}
        elif name == 'tarvx_ai_admit':
            result = self.result(params['p_model'])
        elif name == 'tarvx_ai_release':
            result = None
        else:
            raise AssertionError(name)
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=result))

    def result(self, model):
        reason = self.blocked.get(model)
        return dict(allowed=False, reason=reason) if reason else dict(allowed=True)


class AdmissionTests(TestCase):
    def test_provider_limits_use_different_windows_and_scope(self):
        usage = SharedUsage(lambda: None, lambda _: False, '{"gemini":{"rpm":10,"rpd":40},"groq:openai/gpt-oss-20b":{"rpd":100}}')
        self.assertEqual([(r['scope'], r['limit']) for r in usage.rules('openrouter', '')], [('user', 5), ('provider', 35)])
        self.assertEqual([r['limit'] for r in usage.rules('groq', AUTO_BACKUP_ORDER[0])], [30, 100])
        self.assertEqual(usage.rules('gemini', 'gemini-3.6-flash')[1]['zone'], 'America/Los_Angeles')
        with self.assertRaises(ValueError):
            SharedUsage(lambda: None, lambda _: False, '{"gemini":{"rpd":false}}')

    def test_store_failure_affects_only_shared_regular_user_requests(self):
        db = UsageDatabase()
        db.unavailable = True
        admins = {2, 3}
        usage = SharedUsage(lambda: db, admins.__contains__)
        model = AUTO_BACKUP_ORDER[0]
        for uid in (2, 3):
            usage.request(uid).check('app', 'groq', model, logical=True)
        usage.request(1).check('personal', 'groq', model, logical=True)
        self.assertEqual(db.calls, [])
        admins.remove(3)
        with self.assertRaises(QuotaBlocked) as caught:
            usage.request(3).check('app', 'groq', model, logical=True)
        self.assertEqual(caught.exception.reason, 'quota_unavailable')

    def test_one_availability_read_discloses_only_app_models_to_store(self):
        db = UsageDatabase()
        model = AUTO_BACKUP_ORDER[1]
        db.blocked[model] = 'openrouter_user'
        route = SimpleNamespace(eligible=list(AUTO_BACKUP_ORDER), rows={
            'gemini': {'mode': 'personal'}, 'groq': {'mode': 'personal'}, 'openrouter': {'mode': 'app'},
        })
        result = blocked_models(SharedUsage(lambda: db, lambda _: False).request(1), route, route.eligible)
        self.assertEqual(result[model].reason, 'openrouter_user')
        self.assertEqual(len(db.calls), 1)
        self.assertEqual({row['provider'] for row in db.calls[0][1]['p_models']}, {'openrouter'})

    def test_ambiguous_dispatch_keeps_lease_for_expiry(self):
        app = Flask(__name__)
        db = UsageDatabase()
        usage = SharedUsage(lambda: db, lambda _: False)
        with app.app_context():
            current = usage.request(1)
            with self.assertRaises(TimeoutError):
                with current.dispatch('app', 'groq', AUTO_BACKUP_ORDER[0], logical=True):
                    raise TimeoutError()
            current.release()
            self.assertEqual([name for name, _ in db.calls], ['tarvx_ai_admit'])
            completed = usage.request(2)
            with completed.dispatch('app', 'groq', AUTO_BACKUP_ORDER[0], logical=True):
                pass
            completed.release()
            self.assertEqual(db.calls[-1][0], 'tarvx_ai_release')

    def test_auth_buckets_use_stable_hmac_and_trusted_address(self):
        app = Flask(__name__)
        database = UsageDatabase()
        stored = []
        def rpc(name, args):
            stored.append(args)
            return SimpleNamespace(execute=lambda: SimpleNamespace(data={'allowed': True}))
        database.rpc = rpc
        local = AuthAdmission(lambda: database, 'fixture-secret', False)
        hosted = AuthAdmission(lambda: database, 'fixture-secret', True)
        for name, address in [(' Alice ', '198.51.100.1'), ('ALICE', '198.51.100.2')]:
            with app.test_request_context(headers={'X-Forwarded-For': address}, environ_base={'REMOTE_ADDR': '192.0.2.1'}):
                local.admit('login', name.strip())
                hosted.admit('login', name.strip())
        self.assertEqual(stored[0], stored[2])
        self.assertNotEqual(stored[1], stored[3])
        self.assertTrue(all(len(record['p_client']) == 64 and len(record['p_pair']) == 64 for record in stored))


class AccountProtectionTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app({'TARVX_REGISTRATION_INVITE': 'synthetic-invite'}, abuse_controls=True)
        cls.hosted = load_test_app({'VERCEL_ENV': 'production', 'APP_ENV': 'development'}, abuse_controls=True)

    def setUp(self):
        self.db = self.module.supabase = TitleDatabase()
        self.db.records['users'][0].update(session_version=1, password_hash=generate_password_hash('fixture-password'))
        self.module.auth_admission.admit = lambda kind, name: None
        self.client = self.module.app.test_client()

    def post_auth(self, route, **fields):
        self.client.get('/' + route)
        with self.client.session_transaction() as cookie:
            fields['csrf_token'] = cookie['dashboard_csrf']
        return self.client.post('/' + route, data=fields)

    def test_hosted_defaults_secure_and_registration_open(self):
        self.assertEqual(self.hosted.app.config['APP_ENV'], 'production')
        self.assertTrue(self.hosted.app.config['SESSION_COOKIE_SECURE'])
        self.assertFalse(self.hosted.app.debug)
        self.assertIsNone(self.hosted.app.config['TARVX_REGISTRATION_INVITE'])
        db = TitleDatabase()
        client = self.hosted.app.test_client()
        base = 'https://localhost'
        registration = client.get('/register', base_url=base)
        self.assertNotIn(b'Invitation code', registration.data)
        self.assertNotIn(b'name="invite"', registration.data)
        self.assertIn('Secure', registration.headers['Set-Cookie'])
        with client.session_transaction() as cookie:
            csrf = cookie['dashboard_csrf']
        fields = dict(csrf_token=csrf, username='Fixture Hosted', password='fixture-password')
        initial = len(db.records['users'])
        with patch.object(self.hosted, 'supabase', db), patch.object(
            self.hosted.auth_admission, 'admit', side_effect=[65, ConnectionError(), None, None]
        ) as admit:
            self.assertEqual(client.post('/register', data={**fields, 'csrf_token': 'invalid'}, base_url=base).status_code, 403)
            limited = client.post('/register', data=fields, base_url=base)
            self.assertEqual((limited.status_code, limited.headers['Retry-After']), (429, '65'))
            self.assertEqual(client.post('/register', data=fields, base_url=base).status_code, 503)
            self.assertEqual(len(db.records['users']), initial)
            registered = client.post('/register', data=fields, base_url=base)
            self.assertEqual((registered.status_code, registered.location), (302, '/login'))
            self.assertEqual(len(db.records['users']), initial + 1)
            account = db.records['users'][-1]
            self.assertTrue(check_password_hash(account['password_hash'], fields['password']))
            account['session_version'] = 1  # Mock the live users column default.
            logged_in = client.post('/login', data=fields, base_url=base)
            self.assertEqual(logged_in.status_code, 302)
            self.assertIn('Secure', logged_in.headers['Set-Cookie'])
            with client.session_transaction() as cookie:
                self.assertEqual(cookie['session_version'], 1)
                self.assertNotEqual(cookie['dashboard_csrf'], csrf)
            self.assertEqual(admit.call_count, 4)

    def test_explicitly_empty_invite_closes_registration(self):
        self.module.app.config['TARVX_REGISTRATION_INVITE'] = ''
        self.addCleanup(self.module.app.config.__setitem__, 'TARVX_REGISTRATION_INVITE', 'synthetic-invite')
        self.assertIn(b'Registration is currently closed.', self.client.get('/register').data)
        initial = len(self.db.records['users'])
        reply = self.post_auth('register', username='Fixture Closed', password='fixture-password')
        self.assertEqual(reply.status_code, 403)
        self.assertEqual(len(self.db.records['users']), initial)

    def test_valid_invalid_missing_invite_and_retry_header(self):
        user = dict(username='Fixture Invitee', password='fixture-password')
        self.assertIn(b'name="invite"', self.client.get('/register').data)
        initial = len(self.db.records['users'])
        self.assertEqual(self.post_auth('register', **user).status_code, 403)
        self.assertEqual(self.post_auth('register', **user, invite='wrong').status_code, 403)
        self.assertEqual(len(self.db.records['users']), initial)
        self.assertEqual(self.post_auth('register', **user, invite='synthetic-invite').status_code, 302)
        self.assertEqual(len(self.db.records['users']), initial+1)
        self.module.auth_admission.admit = lambda kind, name: 73
        reply = self.post_auth('register', **user, invite='synthetic-invite')
        self.assertEqual((reply.status_code, reply.headers['Retry-After']), (429, '73'))

    def test_password_change_revokes_copied_cookie_and_keeps_current_session(self):
        self.assertEqual(self.post_auth('login', username=self.db.records['users'][0]['username'],
                                       password='fixture-password').status_code, 302)
        copied = self.module.app.test_client()
        copied.set_cookie('session', self.client.get_cookie('session').value)
        legacy = self.module.app.test_client()
        with legacy.session_transaction() as cookie:
            cookie['user_id'] = 1
        self.assertEqual(legacy.get('/models/settings').status_code, 401)
        with self.client.session_transaction() as cookie:
            token = cookie['dashboard_csrf']
        result = self.client.post('/dashboard/profile', data=dict(
            csrf_token=token, action='password', current_password='fixture-password',
            new_password='changed-fixture-password', confirm_password='changed-fixture-password'))
        self.assertEqual(result.status_code, 302)
        self.assertEqual(self.db.records['users'][0]['session_version'], 2)
        self.assertEqual(copied.get('/models/settings').status_code, 401)
        self.assertEqual(self.client.get('/models/settings').status_code, 200)


class RoutingQuotaTests(TestCase):
    def setUp(self):
        self.module = load_test_app()
        self.db = self.module.supabase = TitleDatabase()
        self.usage = UsageDatabase()
        self.module.app.extensions['shared_usage'].database = lambda: self.usage
        self.user = self.module.app.test_client()
        with self.user.session_transaction() as cookie:
            cookie.update(user_id=1, dashboard_csrf='token')
        self.models = list(AUTO_BACKUP_ORDER)
        self.calls = []
        self.failures = set()
        self.failure_code = 429
        for mock in (patch.object(self.module.key_service, 'app_available', return_value=True),
                     patch.object(self.module, 'create_conversation_chat', side_effect=self.chat)):
            mock.start()
            self.addCleanup(mock.stop)

    def chat(self, cid, uid, model):
        def send(prompt):
            self.calls.append(model)
            if model in self.failures:
                error = RuntimeError()
                error.code = self.failure_code
                raise error
            return SimpleNamespace(text='Synthetic reply', usage_metadata=None)
        return SimpleNamespace(send_message=send)

    def route(self, primary, mode, backups=(), cap=3):
        self.db.records['users'][0].update(default_model_id=primary, default_fallback_mode=mode,
            default_fallback_models=list(backups), default_fallback_max_attempts=cap)

    def send(self, **kwargs):
        return self.user.post('/', data=dict(routing_fields(self.module), csrf_token='token',
                                             prompt='Synthetic prompt', **kwargs))

    def test_automatic_quota_skips_stay_inside_recipient_cap(self):
        for primary in (self.models[0], self.models[1], next(m for m in MODEL_CATALOG if model_provider(m) == 'gemini')):
            ranked = expected_auto_route(primary, self.models, 6)
            for cap in (3, 6):
                with self.subTest(primary=primary, cap=cap):
                    self.calls.clear()
                    self.route(primary, 'auto', cap=cap)
                    approved = ranked[:cap]
                    settings = self.user.get('/models/settings').json
                    self.assertEqual(settings['order'], approved)
                    self.assertEqual(settings['effective_primary'], primary)
                    self.assertEqual(settings['automatic_orders'], {'3': ranked[:3], '6': ranked[:6]})
                    self.usage.blocked = {approved[0]: 'provider_budget', approved[1]: 'openrouter_app'}
                    expected = approved[2:]
                    self.failures = set(expected[:-1])
                    response = self.send()
                    self.assertEqual(response.status_code, 200, response.json)
                    self.assertEqual(self.calls, expected)
                    self.assertEqual(response.json['attempt_count'], len(expected))
                    self.assertEqual(response.json['preferred_model'], primary)
                    self.assertEqual(response.json['model_used'], expected[-1])
                    self.assertEqual([row['model_id'] for row in response.json['skipped_models']], approved[:2])

    def test_automatic_rejects_extra_recipient_and_does_not_extend_exhausted_plan(self):
        approved = expected_auto_route(self.models[0], self.models)
        self.route(approved[0], 'auto')
        forged = dict(routing_fields(self.module), confirmed_models=self.models[:4])
        response = self.user.post('/', data=dict(forged, csrf_token='token', prompt='Synthetic prompt'))
        self.assertEqual(response.status_code, 409, response.json)
        self.assertEqual(self.calls, [])
        self.usage.blocked = dict.fromkeys(approved, 'provider_budget')
        response = self.send()
        self.assertEqual(response.status_code, 429, response.json)
        self.assertEqual(self.calls, [])

    def test_provider_wide_exhaustion_skips_only_authorized_provider_candidates(self):
        route=expected_auto_route(self.models[0],self.models,6)
        self.route(route[0],'auto',cap=6)
        router=[m for m in route if model_provider(m)=='openrouter']
        groq=[m for m in route if model_provider(m)=='groq']
        self.usage.blocked=dict.fromkeys(router,'openrouter_app')
        self.failures=set(groq)
        response=self.send()
        self.assertEqual(response.status_code,429,response.json)
        self.assertEqual(response.json['outcome'],'failed')
        self.assertEqual(self.calls,groq)
        self.assertEqual(response.json['attempted_models'],groq)
        self.assertEqual([r['model_id'] for r in response.json['skipped_models']],router)
        self.assertTrue(response.json['retry_allowed'])
        self.assertNotIn('gemini', {model_provider(m) for m in self.calls})

    def test_mid_fallback_exhaustion_preserves_custom_order(self):
        groq = self.models[0]
        router = self.models[1]
        gemini = next(model for model in self.models if model_provider(model) == 'gemini')
        self.route(groq, 'custom', [router, gemini])
        self.usage.blocked = {router: 'openrouter_user'}
        self.usage.preview_only = True
        self.failures = {groq}
        before = deepcopy(self.db.records['users'])
        reply = self.send()
        self.assertEqual(reply.status_code, 200, reply.json)
        self.assertEqual(self.calls, [groq, gemini])
        self.assertEqual(self.db.records['users'], before)
        self.assertEqual(self.user.get('/models/settings').json['order'], [groq, router, gemini])

    def test_all_blocked_and_off_mode_do_not_create_artifacts(self):
        order = [model for model in MODEL_CATALOG if model_provider(model) == 'openrouter']
        self.usage.blocked = dict.fromkeys(order, 'openrouter_user')
        for mode in ('custom', 'off'):
            self.route(order[0], mode, order[1:] if mode == 'custom' else [])
            before = deepcopy(self.db.records)
            reply = self.send(new_chat_request_id=str(uuid4()))
            self.assertEqual(reply.status_code, 429)
            self.assertEqual(reply.json['quota']['reason'], 'openrouter_user')
            self.assertEqual(self.calls, [])
            self.assertEqual(self.db.records, before)

    def test_availability_does_not_send_or_change_saved_settings(self):
        order = [model for model in MODEL_CATALOG if model_provider(model) == 'openrouter']
        self.route(order[0], 'custom', order[1:])
        self.usage.blocked = dict.fromkeys(order, 'openrouter_app')
        reply = self.user.get('/models/availability?quota_only=1')
        self.assertEqual({m for m, info in reply.json['availability'].items() if info}, set(order))
        self.assertEqual(self.calls, [])
        self.assertEqual(self.user.get('/models/settings').json['order'], order)

    def test_bad_provider_response_still_counts_as_actual_attempt(self):
        order = self.models[:3]
        self.route(order[0], 'custom', order[1:])
        self.failures = set(order)
        reply = self.send()
        self.assertEqual(reply.status_code, 429)
        self.assertEqual(self.calls, order)
        admissions = [params for name, params in self.usage.calls if name == 'tarvx_ai_admit']
        self.assertEqual([data['p_model'] for data in admissions], order)
        self.assertEqual(len({data['p_operation'] for data in admissions}), 1)
        self.assertNotIn('quota', reply.json)

    def test_auto_repeat_retry_ticket_reuses_logical_operation_and_rejects_changed_prompt(self):
        gemini = next(model for model in self.models if model_provider(model) == 'gemini')
        self.route(gemini, 'off')
        self.db.records['conversations'].append(dict(id=1, user_id=1, title='Synthetic chat'))
        self.failures = {gemini}
        self.failure_code = 503
        first = self.send(conversation_id=1, send_source='auto', chat_dispatch_id=str(uuid4()))
        self.assertEqual(first.status_code, 503, first.json)
        ticket = first.json['automation_retry_ticket']
        self.assertIsInstance(ticket, str)

        invalid = self.user.post('/', data=dict(
            routing_fields(self.module), csrf_token='token', prompt='Different prompt',
            conversation_id=1, send_source='auto', automation_retry_ticket=ticket,
        ))
        self.assertEqual(invalid.status_code, 409, invalid.json)
        self.assertEqual(self.calls, [gemini])

        retry = self.send(conversation_id=1, send_source='auto', automation_retry_ticket=ticket)
        self.assertEqual(retry.status_code, 503, retry.json)
        self.assertIsNone(retry.json['automation_retry_ticket'])
        self.assertEqual(self.calls, [gemini, gemini])
        admissions = [params for name, params in self.usage.calls if name == 'tarvx_ai_admit']
        self.assertEqual([item['p_attempt'] for item in admissions], [gemini, 'retry:' + gemini])
        self.assertEqual(admissions[0]['p_operation'], admissions[1]['p_operation'])

    def test_unconfigured_expansion_cannot_extend_the_call_cap(self):
        observed = []
        def fail(model):
            observed.append(model)
            error = RuntimeError()
            error.code = 429
            raise error
        for cap in (3, 6):
            observed.clear()
            with self.assertRaises(ModelAttemptsFailed):
                run_model_fallback(self.models[:6], fail, cap, skipped=[])
            self.assertEqual(observed, self.models[:cap])
