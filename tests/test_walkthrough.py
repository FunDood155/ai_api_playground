"""Offline lifecycle, registration activation and authorization regressions."""
from copy import deepcopy
from pathlib import Path
import json
import re
from unittest import TestCase
from unittest.mock import Mock

from backend.walkthrough import tour_preferences
from support import load_test_app
from test_security import SecurityDatabase


class WalkthroughTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = self.module.supabase = SecurityDatabase()
        for row in self.db.records['users']:
            row['tour_status'] = None
        self.user = self.client(1)
        self.module.client = Mock()
        self.module.registration_throttle.entries.clear()

    def client(self, uid):
        client = self.module.app.test_client()
        with client.session_transaction() as session:
            session.update(user_id=uid, dashboard_csrf='test-token')
        return client

    def post(self, action, client=None, **extra):
        return (client or self.user).post('/walkthrough', json={'action': action, **extra},
                                         headers={'X-CSRF-Token': 'test-token'})

    def test_config_defaults_legacy_and_malformed_state(self):
        self.assertEqual(tour_preferences({}), {'ready': False, 'status': None})
        for value in (None, [], 'unknown'):
            self.assertEqual(tour_preferences({'tour_status': value}), {'ready': True, 'status': None})
        self.assertEqual(tour_preferences({'tour_status': 'pending'})['status'], 'pending')

    def test_pending_started_completed_lifecycle(self):
        account = self.db.records['users'][0]
        account['tour_status'] = 'pending'
        self.assertEqual(self.post('complete').status_code, 409)
        self.assertEqual(self.post('start').json['status'], 'started')
        self.assertEqual(self.post('start').json['status'], 'started')
        self.assertEqual(self.post('complete').json['status'], 'completed')
        self.assertEqual(self.client(1).get('/walkthrough').json['status'], 'completed')
        for action in ('start', 'skip', 'complete'):
            self.assertEqual(self.post(action).json['status'], 'completed')

    def test_skip_from_invitation_and_steps_is_terminal(self):
        for initial in ('pending', 'started'):
            self.db.records['users'][0]['tour_status'] = initial
            self.assertEqual(self.post('skip').json['status'], 'skipped')
            for action in ('start', 'complete', 'skip'):
                self.assertEqual(self.post(action).json['status'], 'skipped')

    def test_legacy_manual_tours_keep_exemption(self):
        before = deepcopy(self.db.records)
        for action in ('start', 'skip', 'complete'):
            self.assertIsNone(self.post(action).json['status'])
        self.assertEqual(self.db.records, before)

    def test_missing_schema_only_disables_persistence(self):
        del self.db.records['users'][0]['tour_status']
        self.assertFalse(self.user.get('/walkthrough').json['ready'])
        self.assertEqual(self.post('start').status_code, 409)
        self.assertEqual(self.user.get('/').status_code, 200)
        page = self.user.get('/dashboard?tab=profile')
        self.assertEqual(page.status_code, 200)
        self.assertIn(b'Start guided tour', page.data)
        response = self.user.post('/dashboard/profile', data={
            'csrf_token':'test-token', 'action':'display_name', 'display_name':'Still working'})
        self.assertEqual(response.status_code, 302)

    def test_authentication_csrf_and_scope(self):
        before = deepcopy(self.db.records)
        anonymous = self.module.app.test_client()
        self.assertEqual(anonymous.get('/walkthrough').status_code, 401)
        self.assertEqual(self.post('start', anonymous).status_code, 401)
        self.assertEqual(self.user.post('/walkthrough', json={'action':'start'}).status_code, 403)
        self.assertEqual(self.post('start', user_id=2).status_code, 400)
        self.assertEqual(self.db.records, before)
        self.db.records['users'][0]['tour_status'] = 'pending'
        self.assertEqual(self.post('start').status_code, 200)
        self.assertIsNone(self.db.records['users'][1]['tour_status'])
        for query in self.db.queries:
            if query.updates:
                self.assertEqual(set(query.updates), {'tour_status'})
        self.assertEqual(self.user.get('/walkthrough').headers['Cache-Control'], 'private, no-store')

    def test_malformed_payloads_never_mutate(self):
        before = deepcopy(self.db.records)
        for action in (None, [], {}, 'pending', 'reset', ''):
            self.assertEqual(self.post(action).status_code, 400)
        for body in ('null', '[]', '{', 'x'*257):
            response = self.user.post('/walkthrough', data=body, content_type='application/json',
                                      headers={'X-CSRF-Token':'test-token'})
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.db.records, before)

    def test_write_failures_are_safe_and_do_not_claim_success(self):
        self.db.records['users'][0]['tour_status'] = 'pending'
        def fail(query):
            if query.updates:
                raise RuntimeError('private database credentials')
        self.db.before_execute = fail
        response = self.post('skip')
        self.assertEqual(response.status_code, 503)
        self.assertNotIn(b'credentials', response.data)
        self.assertIn(b'could not be confirmed', response.data)
        self.assertEqual(self.db.records['users'][0]['tour_status'], 'pending')

    def test_two_tabs_cannot_overwrite_terminal_status(self):
        account = self.db.records['users'][0]
        account['tour_status'] = 'pending'
        def competing_skip(query):
            if query.updates:
                account['tour_status'] = 'skipped'
                self.db.before_execute = None
        self.db.before_execute = competing_skip
        self.assertEqual(self.post('start').json['status'], 'skipped')
        self.assertEqual(account['tour_status'], 'skipped')
        self.assertEqual(self.post('complete', self.client(1)).json['status'], 'skipped')

    def test_registration_after_activation_uses_database_default(self):
        def default(query):
            if query.name == 'users' and query.inserts:
                query.inserts.setdefault('tour_status', 'pending')
        self.db.before_execute = default
        response = self.user.post('/register', data={'csrf_token':'test-token',
            'username':'New tour account','password':'offline-password'})
        self.assertEqual(response.location, '/login')
        created = self.db.records['users'][-1]
        self.assertEqual(created['tour_status'], 'pending')
        self.assertIsNone(self.db.records['users'][0]['tour_status'])

    def test_registration_without_migration_keeps_working(self):
        response = self.user.post('/register', data={'csrf_token':'test-token',
            'username':'Pre-activation account','password':'offline-password'})
        self.assertEqual(response.location, '/login')
        self.assertNotIn('tour_status', self.db.records['users'][-1])

    def test_tour_requests_do_not_call_provider_or_create_records(self):
        before = deepcopy(self.db.records)
        self.user.get('/?tour=1')
        self.post('start'); self.post('skip')
        self.assertEqual(self.db.records, before)
        self.module.client.chats.create.assert_not_called()
        self.module.client.models.generate_content.assert_not_called()

    def test_migration_preserves_legacy_null_and_avoids_feature6(self):
        sql = (Path(__file__).resolve().parents[1] / 'tests/fixtures/historical_schema/20261113180926_first_time_walkthrough.sql').read_text()
        self.assertIn('ADD COLUMN IF NOT EXISTS tour_status text;', sql)
        self.assertLess(sql.index('ADD COLUMN'), sql.index("SET DEFAULT 'pending'"))
        for unrelated in ('welcome_messages', 'response_tone', 'SECURITY DEFINER', 'UPDATE public.users'):
            self.assertNotIn(unrelated, sql)

    def test_combined_profile_config_and_independent_owner_scoped_updates(self):
        account, other = self.db.records['users'][:2]
        account.update(tour_status='pending', welcome_messages=['Combined hello'], response_tone='friendly')
        other.update(tour_status='pending', welcome_messages=['Other account'], response_tone='concise')
        other_before = deepcopy(other)
        page = self.user.get('/').get_data(as_text=True)
        config = json.loads(re.search(r'id="chat-page-config"[^>]*>(.*?)</script>', page, re.S).group(1))
        self.assertEqual(config['welcomeMessages'], ['Combined hello'])
        self.assertEqual(config['tour'], {'ready': True, 'status': 'pending'})
        for script in ('welcome_messages.js', 'walkthrough_steps.js', 'walkthrough.js'):
            self.assertEqual(page.count('/static/' + script), 1)
        profile = self.user.get('/dashboard?tab=profile').get_data(as_text=True)
        for section in ('profile-personalization', 'profile-guided-tour'):
            self.assertEqual(profile.count('id="' + section + '"'), 1)
        self.assertIn('/static/personalization.js', profile)
        response = self.user.post('/dashboard/personalization', json={'action': 'tone', 'tone': 'professional'},
                                  headers={'X-CSRF-Token': 'test-token'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(account['tour_status'], 'pending')
        self.assertEqual(self.post('start').status_code, 200)
        self.assertEqual(self.post('complete').status_code, 200)
        self.assertEqual(account['response_tone'], 'professional')
        self.assertEqual(account['welcome_messages'], ['Combined hello'])
        self.assertEqual(self.user.post('/dashboard/personalization', json={'action': 'restore_defaults'},
                                       headers={'X-CSRF-Token': 'test-token'}).status_code, 200)
        self.assertEqual(account['tour_status'], 'completed')
        self.assertEqual(other, other_before)
        self.module.client.chats.create.assert_not_called()

    def test_optional_feature_columns_fail_independently(self):
        account = self.db.records['users'][0]
        account.update(welcome_messages=[], response_tone='balanced')
        account.pop('tour_status')
        self.assertFalse(self.user.get('/walkthrough').json['ready'])
        self.assertEqual(self.user.post('/dashboard/personalization', json={'action': 'tone', 'tone': 'concise'},
                                       headers={'X-CSRF-Token': 'test-token'}).status_code, 200)
        account.update(tour_status='pending')
        account.pop('welcome_messages')
        account.pop('response_tone')
        self.assertEqual(self.post('start').status_code, 200)
        self.assertEqual(self.user.post('/dashboard/personalization', json={'action': 'tone', 'tone': 'friendly'},
                                       headers={'X-CSRF-Token': 'test-token'}).status_code, 409)
        self.assertEqual(account['tour_status'], 'started')
