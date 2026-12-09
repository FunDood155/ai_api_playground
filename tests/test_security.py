"""Security regression tests: real Flask sessions, fake database and providers."""
from copy import deepcopy
from datetime import timedelta
from html.parser import HTMLParser
from support import LoginThrottle, RegistrationThrottle, routing_fields
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from werkzeug.security import generate_password_hash, check_password_hash
from backend.security_controls import configure_security
from test_themes import load_test_app
from test_conversation_titles import TitleDatabase, TitleQuery


class SecurityQuery(TitleQuery):
    deleting = False

    def delete(self):
        self.deleting = True
        return self

    def execute(self):
        result = super().execute()
        if self.deleting:
            ids = {r['id'] for r in result.data}
            self.db.records[self.name][:] = [r for r in self.db.records[self.name] if r['id'] not in ids]
        return result


class SecurityDatabase(TitleDatabase):
    def table(self, name):
        return SecurityQuery(self, name)


class FormParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.forms = []
        self.current = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'form':
            self.current = {'attrs': attrs, 'inputs': []}
            self.forms.append(self.current)
        if tag == 'input' and self.current is not None:
            self.current['inputs'].append(attrs)

    def handle_endtag(self, tag):
        if tag == 'form':
            self.current = None


class LoginThrottleTests(unittest.TestCase):
    def setUp(self):
        self.now = 0
        self.limiter = LoginThrottle(clock=lambda: self.now)

    def test_pair_limit_and_expiry_without_sliding_lockout(self):
        for _ in range(5):
            self.assertTrue(self.limiter.allow('ip1', 'Alice'))
        self.assertFalse(self.limiter.allow('ip1', 'alice'))
        self.now = 899
        self.assertFalse(self.limiter.allow('ip1', 'ALICE'))
        self.now = 900
        self.assertTrue(self.limiter.allow('ip1', 'Alice'))

    def test_other_user_and_other_client_not_locked_out(self):
        for _ in range(5):
            self.limiter.allow('ip1', 'Alice')
        self.assertTrue(self.limiter.allow('ip1', 'Bob'))
        self.assertTrue(self.limiter.allow('ip2', 'Alice'))

    def test_client_limit_across_usernames(self):
        for i in range(30):
            self.assertTrue(self.limiter.allow('ip1', str(i)))
        self.assertFalse(self.limiter.allow('ip1', 'new-name'))
        self.assertTrue(self.limiter.allow('ip2', 'new-name'))

    def test_storage_bound_and_expiry_recovery(self):
        limiter = LoginThrottle(max_entries=4, clock=lambda: self.now)
        self.assertTrue(limiter.allow('a', 'a'))
        self.assertTrue(limiter.allow('b', 'b'))
        for i in range(30):
            self.assertFalse(limiter.allow(str(i), str(i)))
        self.assertEqual(len(limiter.entries), 4)
        self.now = 900
        self.assertTrue(limiter.allow('c', 'c'))
        self.assertEqual(len(limiter.entries), 2)

    def test_concurrent_attempts_cannot_bypass_limit(self):
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=12) as pool:
            allowed = list(pool.map(lambda _: self.limiter.allow('a', 'b'), range(50)))
        self.assertEqual(sum(allowed), 5)


class SecurityRouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()
        cls.legacy_hash = generate_password_hash('old')

    def setUp(self):
        self.app = self.module.app
        self.app.config.update(SESSION_COOKIE_SECURE=False, PERMANENT_SESSION_LIFETIME=timedelta(hours=12))
        self.db = SecurityDatabase()
        self.db.records['users'][0]['password_hash'] = self.legacy_hash
        self.db.records['conversations'] = [
            {'id': 1, 'title': 'Owned chat', 'created_at': '2026-10-24T10:00:00Z', 'user_id': 1, 'model_id': 'gemini-3.6-flash', 'fallback_mode': 'off', 'fallback_models': []},
            {'id': 2, 'title': 'Other chat', 'created_at': '2026-10-24T10:00:00Z', 'user_id': 2, 'model_id': 'gemini-3.6-flash', 'fallback_mode': 'off', 'fallback_models': []},
        ]
        self.module.supabase = self.db
        self.module.login_throttle = LoginThrottle()
        for user in self.db.records['users']:
            user['session_version'] = 1
        self.module.registration_throttle = RegistrationThrottle()
        self.client = self.app.test_client()
        self.token = 'security-test-token'
        with self.client.session_transaction() as s:
            s.update(user_id=1, username='Account 1', dashboard_csrf=self.token)

    def anonymous(self):
        self.client = self.app.test_client()
        self.client.get('/login')
        with self.client.session_transaction() as s:
            self.token = s['dashboard_csrf']

    def post(self, url, data=None, **kwargs):
        snapshot={}
        if url=='/':snapshot=routing_fields(self.module)
        return self.client.post(url, data={'csrf_token': self.token, **snapshot, **(data or {})}, **kwargs)

    def test_all_post_endpoints_in_audit(self):
        self.assertEqual({r.endpoint for r in self.app.url_map.iter_rules() if 'POST' in r.methods}, {
            'user_key_settings', 'global_model_settings', 'workspace_project_delete',
            'assistant_tasks', 'assistant_today', 'assistant_settings_save', 'assistant_chat_result',
            'home', 'register', 'login', 'logout', 'generate_conversation_title', 'dashboard_profile_update', 'walkthrough_status', 'save_settings_appearance', 'save_voice_input_preference', 'save_personalization', 'improve_prompt', 'conversation_tools', 'global_prompt_tools', 'support_context', 'submit_support', 'read_aloud', 'audio_upload_url', 'audio_discard', 'transcribe_audio',
            'set_conversation_model', 'set_conversation_fallback', 'export_conversation', 'rename_conversation', 'delete_conversation',
            'workspace_action', 'workspace_start_chat', 'workspace_upload_legacy', 'workspace_upload_url', 'workspace_upload_complete', 'workspace_upload_abort', 'workspace_delete_file', 'workspace_response', 'workspace_grant', 'workspace_export',
            'set_conversation_state', 'regenerate_response', 'delete_exchange', 'cancel_edited_generation', 'select_response_version'})

    def test_missing_wrong_unicode_tokens_rejected_before_side_effects(self):
        urls = ['/assistant/chat-result/1/1','/tasks','/today','/account/assistant-settings','/workspace/action', '/workspace/start-chat', '/workspace/upload', '/workspace/upload-url', '/workspace/upload-complete', '/workspace/upload-abort', '/workspace/response', '/workspace/grant', '/workspace/export/1', '/audio/upload-url', '/audio/discard', '/audio/transcribe', '/conversation/1/read-aloud', '/support/context', '/support/submissions', '/account/prompt-tools', '/conversation/1/tools', '/prompt-assistance/rewrite', '/', '/rename-conversation/1', '/delete-conversation/1', '/conversation/1/model',
                '/conversation/1/fallback', '/conversation/1/state', '/conversation/1/regeneration',
                '/conversation/1/regeneration/selection', '/conversation/1/regeneration/edit',
                '/conversation/1/regeneration/delete', '/walkthrough', '/dashboard/appearance', '/settings/voice-input', '/dashboard/personalization', '/export-conversation/1', '/dashboard/profile', '/conversation/1/title', '/logout']
        for url in urls:
            for token in ['', 'wrong', '☃', 'x' * 129]:
                with self.subTest(url=url, token=token[:10]):
                    before = deepcopy(self.db.records)
                    response = self.client.post(url, data={'csrf_token': token})
                    self.assertEqual(response.status_code, 403)
                    self.assertEqual(self.db.records, before)
        self.assertEqual(self.db.queries, [])

    def test_auth_forms_require_session_bound_token(self):
        for url in ['/login', '/register']:
            for token in ['', 'wrong']:
                client = self.app.test_client()
                self.assertEqual(client.post(url, data={'csrf_token': token, 'username': 'x', 'password': 'password'}).status_code, 403)
        self.assertEqual(self.db.queries, [])

    def test_auth_form_errors_do_not_echo_passwords(self):
        # JavaScript keeps the fields in the existing browser page; Flask must
        # never place a submitted password in returned HTML.
        self.anonymous()
        for url in ('/login', '/register'):
            html = self.client.get(url).get_data(as_text=True)
            self.assertIn('auth_forms.js', html)
            self.assertIn('autocomplete=', html)

        secret = 'secret-from-browser-password'
        login_response = self.post('/login', {'username': 'Account 1', 'password': secret})
        self.assertEqual(login_response.status_code, 200)
        self.assertIn(b'Invalid username or password.', login_response.data)
        self.assertNotIn(secret.encode(), login_response.data)

        register_response = self.post('/register', {'username': 'x' * 51, 'password': secret})
        self.assertEqual(register_response.status_code, 400)
        self.assertNotIn(secret.encode(), register_response.data)

    def test_anonymous_private_actions_remain_rejected(self):
        client = self.app.test_client()
        for url in ['/', '/conversation/1/title', '/conversation/1/model', '/conversation/1/fallback', '/export-conversation/1']:
            self.assertEqual(client.post(url).status_code, 401)
        for url in ['/dashboard/profile', '/rename-conversation/1', '/delete-conversation/1']:
            self.assertEqual(client.post(url).status_code, 302)
        self.assertEqual(self.db.queries, [])

    def test_valid_chat_and_header_token(self):
        chat = Mock()
        chat.send_message.return_value = SimpleNamespace(text='**Safe reply**', model_version='offline', usage_metadata=None)
        with patch.object(self.module, 'create_conversation_chat', return_value=chat):
            response = self.client.post('/', data={**routing_fields(self.module),'prompt': 'hello', 'conversation_id': '1', 'model_id': 'gemini-3.6-flash'}, headers={'X-CSRF-Token': self.token})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['ai_message'], '**Safe reply**')
        chat.send_message.assert_called_once()

    def test_valid_rename_delete_and_cross_account_isolation(self):
        self.assertEqual(self.post('/rename-conversation/1', {'title': 'New title'}).status_code, 302)
        self.assertEqual(self.db.records['conversations'][0]['title'], 'New title')
        self.post('/rename-conversation/2', {'title': 'Forbidden'})
        self.post('/delete-conversation/2')
        self.assertEqual(self.db.records['conversations'][1]['title'], 'Other chat')
        self.assertEqual(self.post('/delete-conversation/1').status_code, 302)
        self.assertEqual([r['id'] for r in self.db.records['conversations']], [2])

    def test_valid_model_and_fallback_changes_and_ownership(self):
        self.assertEqual(self.post('/conversation/1/model', {'model_id': 'gemini-3.6-flash'}).status_code, 409)
        self.assertEqual(self.post('/conversation/1/fallback', {'fallback_mode': 'auto'}).status_code, 409)
        self.assertEqual(self.post('/conversation/2/model', {'model_id': 'gemini-3.6-flash'}).status_code, 404)
        self.assertEqual(self.post('/conversation/2/fallback', {'fallback_mode': 'off'}).status_code, 404)

    def test_valid_export_and_profile(self):
        self.db.records['messages'] = [dict(id=1, conversation_id=1, role='user', content='Export me', status='completed', created_at='2026-10-24T10:00:00Z')]
        response = self.post('/export-conversation/1?format=txt', {'selection': 'selected', 'group_ids': '1'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.post('/export-conversation/2?format=txt').status_code, 404)
        self.assertEqual(self.post('/dashboard/profile', {'action': 'appearance', 'appearance': 'plum'}).status_code, 302)
        self.assertEqual(self.db.records['users'][0]['appearance'], 'plum')

    def test_valid_csrf_does_not_bypass_title_ticket(self):
        self.assertEqual(self.post('/conversation/1/title').status_code, 403)
        self.assertEqual(self.db.queries, [])

    def test_login_clears_old_state_and_rotates_token(self):
        with self.client.session_transaction() as s:
            s['old_private_state'] = 'discard'
            s['user_id'] = 2
        response = self.post('/login', {'username': 'Account 1', 'password': 'old'})
        self.assertEqual(response.status_code, 302)
        with self.client.session_transaction() as s:
            self.assertEqual(s['user_id'], 1)
            self.assertNotIn('old_private_state', s)
            self.assertNotEqual(s['dashboard_csrf'], self.token)
            self.assertTrue(s.permanent)
        self.assertEqual(self.post('/rename-conversation/1', {'title': 'old-token'}).status_code, 403)
        self.assertEqual(self.db.records['users'][0]['password_hash'], self.legacy_hash)

    def test_cookie_attributes_local_and_production(self):
        response = self.post('/login', {'username': 'Account 1', 'password': 'old'})
        cookie = response.headers['Set-Cookie']
        for attribute in ['HttpOnly', 'SameSite=Lax', 'Expires=']:
            self.assertIn(attribute, cookie)
        self.assertNotIn('; Secure', cookie)
        from flask import Flask
        app = Flask('cookie-test')
        app.secret_key = 'test'
        configure_security(app, 'production')
        @app.route('/')
        def index():
            from flask import session
            session['test'] = True
            return 'ok'
        cookie = app.test_client().get('/', base_url='https://localhost').headers['Set-Cookie']
        self.assertIn('; Secure', cookie)
        self.assertEqual(app.permanent_session_lifetime, timedelta(hours=12))
        self.assertFalse(app.config['SESSION_REFRESH_EACH_REQUEST'])

    def test_invalid_environment_fails_closed(self):
        from flask import Flask
        with self.assertRaises(ValueError):
            configure_security(Flask('bad'), 'prodution')

    def test_expired_session_no_longer_authorizes_mutations(self):
        self.app.config['PERMANENT_SESSION_LIFETIME'] = timedelta(seconds=-1)
        self.assertEqual(self.post('/', {'prompt': 'expired'}).status_code, 401)
        self.assertEqual(self.db.queries, [])

    def test_logout_get_invalid_and_valid_post(self):
        self.assertEqual(self.client.get('/logout').status_code, 405)
        self.assertEqual(self.client.post('/logout').status_code, 403)
        with self.client.session_transaction() as s:
            self.assertEqual(s['user_id'], 1)
        self.assertEqual(self.post('/logout').status_code, 302)
        with self.client.session_transaction() as s:
            self.assertEqual(dict(s), {})
        self.assertEqual(self.client.get('/').status_code, 302)
        self.assertEqual(self.post('/', {'prompt': 'after logout'}).status_code, 401)

    def test_cross_session_token_rejected(self):
        other = self.app.test_client()
        other.get('/login')
        with other.session_transaction() as s:
            other_token = s['dashboard_csrf']
        self.assertEqual(self.post('/rename-conversation/1', {'csrf_token': other_token, 'title': 'no'}).status_code, 403)

    def test_login_throttle_and_forwarded_headers(self):
        self.anonymous()
        for i in range(5):
            response = self.post('/login', {'username': 'Account 1', 'password': 'wrong'}, headers={'X-Forwarded-For': str(i)})
            self.assertEqual(response.status_code, 200)
            self.assertIn(b'Invalid username or password', response.data)
        count = len(self.db.queries)
        self.assertEqual(self.post('/login', {'username': 'Account 1', 'password': 'old'}).status_code, 429)
        self.assertEqual(len(self.db.queries), count)
        self.assertEqual(self.post('/login', {'username': 'Account 1', 'password': 'old'}, environ_overrides={'REMOTE_ADDR': '192.0.2.2'}).status_code, 302)

    def test_unknown_user_has_same_generic_error_and_limit(self):
        self.anonymous()
        for _ in range(5):
            response = self.post('/login', {'username': 'missing', 'password': 'wrong'})
            self.assertIn(b'Invalid username or password', response.data)
        self.assertEqual(self.post('/login', {'username': 'missing', 'password': 'wrong'}).status_code, 429)

    def test_unknown_user_still_verifies_password_hash(self):
        self.anonymous()
        with patch.object(self.module, 'check_password_hash', wraps=check_password_hash) as verify:
            self.post('/login', {'username': 'missing', 'password': 'wrong'})
            verify.assert_called_once_with(self.module.unknown_user_hash, 'wrong')

    def test_registration_password_boundaries(self):
        self.anonymous()
        for password in ['', 'a'*7, 'a'*129]:
            before = len(self.db.records['users'])
            self.assertEqual(self.post('/register', {'username': 'new', 'password': password}).status_code, 400)
            self.assertEqual(len(self.db.records['users']), before)
        for password in ['a'*8, 'b'*128, '☃'*8]:
            self.assertEqual(self.post('/register', {'username': 'new'+str(len(password)), 'password': password}).status_code, 302)
            self.assertTrue(check_password_hash(self.db.records['users'][-1]['password_hash'], password))

    def test_all_rendered_post_forms_have_tokens(self):
        for url in ['/', '/?conversation_id=1', '/dashboard?tab=profile', '/login', '/register']:
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200)
            parser = FormParser()
            parser.feed(response.get_data(as_text=True))
            forms = [f for f in parser.forms if f['attrs'].get('method', '').lower() == 'post']
            self.assertTrue(forms)
            for f in forms:
                tokens = [i for i in f['inputs'] if i.get('name') == 'csrf_token']
                self.assertEqual(len(tokens), 1, f['attrs'])
                self.assertEqual(tokens[0]['value'], self.token)

    def test_profile_size_guard_still_precedes_form_parsing(self):
        response = self.client.post('/dashboard/profile', data=b'x' * (2*1024*1024+1), content_type='application/octet-stream')
        self.assertEqual(response.status_code, 413)
        self.assertEqual(self.db.queries, [])

    def test_new_username_boundaries_and_no_hash_or_insert_on_invalid(self):
        self.anonymous()
        for name in ['', '   ', 'a'*51, 'a\nb', 'a\0b', 'a\tb', 'a\x7fb', 'a\x85b']:
            with self.subTest(name=repr(name)), patch.object(self.module, 'generate_password_hash') as hashing:
                response = self.post('/register', {'username': name, 'password': 'valid-password'})
                self.assertEqual(response.status_code, 400)
                hashing.assert_not_called()
        self.assertEqual(self.db.queries, [])

    def test_unicode_trimmed_case_preserving_signup_and_login(self):
        self.anonymous()
        for name in ['a'*50, '  José தமிழ் 雪  ', 'Display.Name + 1']:
            response = self.post('/register', {'username': name, 'password': 'valid-password'})
            self.assertEqual(response.status_code, 302)
            self.assertEqual(self.db.records['users'][-1]['username'], name.strip())
            self.assertEqual(self.db.records['users'][-1]['appearance'], 'graphite')
            self.assertEqual(self.post('/login', {'username': name, 'password': 'valid-password'}).status_code, 302)
            self.anonymous()
        html = self.client.get('/register').get_data(as_text=True)
        parser = FormParser(); parser.feed(html)
        field = next(i for i in parser.forms[0]['inputs'] if i.get('name') == 'username')
        self.assertEqual(field['maxlength'], '50')

    def test_register_retries_only_for_missing_users_appearance(self):
        self.anonymous()
        error_cases = (
            ('PGRST204', "Could not find the 'appearance' column of 'users' in the schema cache", True),
            ('42703', 'column "appearance" of relation "users" does not exist', True),
            ('PGRST204', "Could not find the 'password_hash' column of 'users' in the schema cache", False),
            ('42703', 'column "appearance" of relation "other" does not exist', False),
        )
        for index, (code, message, retry) in enumerate(error_cases):
            with self.subTest(code=code, retry=retry):
                inserts = []

                def before_insert(query):
                    if query.name == 'users' and query.inserts:
                        inserts.append(dict(query.inserts))
                        if 'appearance' in query.inserts:
                            raise self.module.PostgrestAPIError({
                                'code': code, 'message': message, 'details': None, 'hint': None,
                            })

                self.db.before_execute = before_insert
                username = f'Legacy registration {index}'
                response = self.post('/register', {'username': username, 'password': 'valid-password'})
                self.assertEqual(response.status_code, 302 if retry else 503)
                self.assertEqual(inserts[0]['appearance'], 'graphite')
                self.assertEqual(len(inserts), 2 if retry else 1)
                rows = [row for row in self.db.records['users'] if row['username'] == username]
                if retry:
                    self.assertEqual(inserts[1], {k: v for k, v in inserts[0].items() if k != 'appearance'})
                    self.assertEqual(len(rows), 1)
                    self.assertNotIn('appearance', rows[0])
                else:
                    self.assertEqual(rows, [])
                    self.assertNotIn(message.encode(), response.data)

    def test_historical_username_and_legacy_pbkdf2_hash_still_login(self):
        legacy = generate_password_hash('old', method='pbkdf2:sha256:1000')
        for name in ['x'*51, 'old\nname']:
            self.anonymous()
            self.db.records['users'][0].update(username=name, password_hash=legacy)
            self.assertEqual(self.post('/login', {'username': name, 'password': 'old'}).status_code, 302)
            self.assertEqual(self.db.records['users'][0]['password_hash'], legacy)

    def test_registration_limit_before_hash_database_and_after_csrf(self):
        self.anonymous()
        now = [0]
        self.module.registration_throttle = RegistrationThrottle(clock=lambda: now[0])
        for _ in range(12):
            self.assertEqual(self.client.post('/register').status_code, 403)
        self.assertEqual(len(self.module.registration_throttle.entries), 0)
        for i in range(10):
            self.assertEqual(self.post('/register', {'username': str(i), 'password': 'short'}, headers={'X-Forwarded-For': str(i)}).status_code, 400)
        with patch.object(self.module, 'generate_password_hash') as hashing:
            self.assertEqual(self.post('/register', {'username': 'valid', 'password': 'valid-password'}).status_code, 429)
            hashing.assert_not_called()
        self.assertEqual(self.db.queries, [])
        self.assertEqual(self.post('/register', {'username': 'other', 'password': 'valid-password'}, environ_overrides={'REMOTE_ADDR': '192.0.2.2'}).status_code, 302)
        now[0] = 899
        self.assertEqual(self.post('/register').status_code, 429)
        now[0] = 900
        self.assertEqual(self.post('/register', {'username': 'valid', 'password': 'valid-password'}).status_code, 302)
        # Registration never consumes the independent login budget.
        self.assertEqual(len(self.module.login_throttle.entries), 0)

    def test_ten_successful_registrations_then_blocked(self):
        self.anonymous()
        with patch.object(self.module, 'generate_password_hash', return_value=self.legacy_hash) as hashing:
            for i in range(10):
                self.assertEqual(self.post('/register', {'username': str(i), 'password': 'valid-password'}).status_code, 302)
            self.assertEqual(self.post('/register', {'username': 'eleven', 'password': 'valid-password'}).status_code, 429)
            self.assertEqual(hashing.call_count, 10)
        self.assertEqual(len([q for q in self.db.queries if q.inserts]), 10)

    def test_duplicate_username_feedback_and_safe_backend_errors(self):
        self.anonymous()
        def fail(query):
            raise self.module.PostgrestAPIError({'code': '23505', 'message': 'private backend detail', 'details': None, 'hint': None})
        self.db.before_execute = fail
        response = self.post('/register', {'username': 'Account 1', 'password': 'valid-password'})
        self.assertEqual(response.status_code, 409)
        self.assertIn(b'This username is already taken', response.data)
        self.assertNotIn(b'private backend detail', response.data)
        for error in [RuntimeError('private backend detail'), ValueError('private backend detail'), self.module.PostgrestAPIError({'code': 'XX000', 'message': 'private backend detail', 'details': None, 'hint': None})]:
            self.db.before_execute = Mock(side_effect=error)
            for url in ['/register', '/login']:
                response = self.post(url, {'username': 'Account 1', 'password': 'valid-password'})
                self.assertEqual(response.status_code, 503)
                self.assertNotIn(b'private backend detail', response.data)
                self.assertNotIn(b'valid-password', response.data)

    def password_post(self, old='old', new='new-password', confirm=None, **extra):
        with self.client.session_transaction() as session:
            session.setdefault('session_version', self.db.records['users'][0]['session_version'])
        return self.post('/dashboard/profile', dict(action='password', current_password=old,
                         new_password=new, confirm_password=new if confirm is None else confirm, **extra))

    def test_password_rejections_preserve_hashes_and_safe_feedback(self):
        before = deepcopy(self.db.records['users'])
        for old, new, confirm, message in [
            ('wrong', 'new-password', 'new-password', 'Current password is incorrect.'),
            ('old', 'new-password', 'different', 'New passwords do not match.'),
            ('old', 'a'*7, 'a'*7, 'New password must be between 8 and 128 characters.'),
            ('old', 'a'*129, 'a'*129, 'New password must be between 8 and 128 characters.'),
        ]:
            with patch.object(self.module, 'generate_password_hash') as hashing:
                response = self.password_post(old, new, confirm)
                self.assertEqual(response.status_code, 302)
                hashing.assert_not_called()
            with self.client.session_transaction() as session:
                self.assertEqual(session['_flashes'][-1], ('error', message))
            self.assertEqual(self.db.records['users'], before)
        self.assertFalse(any(q.updates for q in self.db.queries))

    def test_password_boundaries_update_only_authenticated_account(self):
        other = deepcopy(self.db.records['users'][1])
        for password in ['a'*8, '雪'*128]:
            self.db.records['users'][0]['password_hash'] = self.legacy_hash
            self.assertEqual(self.password_post(new=password, user_id='2').status_code, 302)
            self.assertTrue(check_password_hash(self.db.records['users'][0]['password_hash'], password))
            self.assertEqual(self.db.records['users'][1], other)
            with self.client.session_transaction() as session:
                self.assertEqual(session['user_id'], 1)
                self.assertEqual(session['dashboard_csrf'], self.token)

    def test_password_backend_errors_never_expose_details(self):
        before = deepcopy(self.db.records['users'])
        for on_read in [True, False]:
            for exception in [RuntimeError, ValueError]:
                def fail(query):
                    if on_read or query.updates:
                        raise exception('private backend detail')
                self.db.before_execute = fail
                self.assertEqual(self.password_post().status_code, 302)
                with self.client.session_transaction() as session:
                    self.assertEqual(session['_flashes'][-1], ('error', 'Password change could not be confirmed. Try again later.'))
                self.assertEqual(self.db.records['users'], before)


class RegistrationThrottleTests(unittest.TestCase):
    def test_fixed_window_clients_and_capacity(self):
        now = [0]
        limiter = RegistrationThrottle(clock=lambda: now[0], max_entries=2)
        self.assertTrue(all(limiter.allow('a') for _ in range(10)))
        now[0] = 899
        self.assertFalse(limiter.allow('a'))
        self.assertTrue(limiter.allow('b'))
        self.assertFalse(limiter.allow('c'))
        self.assertEqual(len(limiter.entries), 2)
        now[0] = 900
        self.assertTrue(limiter.allow('a'))
        self.assertEqual(len(limiter.entries), 2)
        now[0] = 1800
        self.assertTrue(limiter.allow('c'))
        self.assertEqual(len(limiter.entries), 1)

    def test_concurrent_attempts(self):
        from concurrent.futures import ThreadPoolExecutor
        limiter = RegistrationThrottle()
        with ThreadPoolExecutor(max_workers=12) as pool:
            self.assertEqual(sum(pool.map(lambda _: limiter.allow('a'), range(100))), 10)


if __name__ == '__main__':
    unittest.main()
