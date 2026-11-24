"""ADMIN_01: synthetic accounts/metadata only; never contact live services."""
import json
import re
from copy import deepcopy
from datetime import datetime, timezone
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from backend.admin_dashboard import (authorized_account, load_admin, activity_rows,
                             read_metadata, safe_diagnostics, page_number)
from support import load_test_app

NOW = datetime(2026, 11, 17, 12, tzinfo=timezone.utc)
ADMIN_ID = 7101  # Arbitrary synthetic fixture ID, not an operator/account ID.


class AdminQuery:
    def __init__(self, db, table):
        self.db, self.table = db, table
        self.columns, self.counted, self.filters, self.sort = '*', False, [], []
        self.start, self.stop, self.maximum = 0, None, None
    def select(self, columns, count=None):
        self.columns, self.counted = columns, count == 'exact'
        return self
    def eq(self, key, value):
        self.filters.append(lambda r: r.get(key) == value)
        return self
    def in_(self, key, values):
        self.filters.append(lambda r: r.get(key) in values)
        return self
    def order(self, key, desc=False):
        self.sort.append((key, desc))
        return self
    def range(self, start, stop):
        self.start, self.stop = start, stop
        return self
    def limit(self, maximum):
        self.maximum = maximum
        return self
    def execute(self):
        self.db.queries.append(self)
        if self.table in self.db.fail:
            raise RuntimeError('secret SQL/token/provider failure')
        rows = [r for r in self.db.records[self.table] if all(f(r) for f in self.filters)]
        count = len(rows)
        for key, desc in reversed(self.sort):
            rows.sort(key=lambda r: (r.get(key) is not None, r.get(key)), reverse=desc)
        rows = rows[self.start:self.stop + 1 if self.stop is not None else None]
        if self.maximum is not None:
            rows = rows[:self.maximum]
        if self.table in self.db.truncate:
            rows = rows[:1]
        if self.columns != '*':
            rows = [{k: r.get(k) for k in self.columns.split(',')} for r in rows]
        count = self.db.count_override.get(self.table, count)
        return SimpleNamespace(data=deepcopy(rows), count=count if self.counted else None)


class AdminDatabase:
    def __init__(self):
        self.queries, self.fail, self.truncate, self.count_override = [], set(), set(), {}
        self.records = dict(
            users=[dict(id=ADMIN_ID, username='dk', display_name='Synthetic admin',
                        created_at='2026-11-17T00:00:00Z', appearance='tarvx', password_hash='NEVER_FETCH_HASH'),
                   dict(id=7202, username='Account 2', display_name='Other account', created_at=None, appearance='light')],
            conversations=[dict(id=1, user_id=ADMIN_ID, title='PRIVATE_CHAT_TITLE'), dict(id=2, user_id=7202)],
            messages=[dict(id=1, conversation_id=1, role='user', status='completed', created_at='2026-11-17T00:00:00Z', content='PRIVATE_PROMPT'),
                      dict(id=2, conversation_id=1, role='ai', created_at='2026-11-17T00:00:01Z', content='PRIVATE_REPLY', ai_model_attempts=[{}, {}, {}]),
                      dict(id=3, conversation_id=2, role='user', status='failed', created_at='2026-11-16T23:59:59Z')],
            support_submissions=[])
        for n, kind in enumerate(('error', 'feedback', 'suggestion', 'review'), 1):
            self.records['support_submissions'].append(dict(id=f'00000000-0000-0000-0000-{n:012d}',
                user_id=7202, kind=kind, title=f'Synthetic {kind} <script>unsafe()</script>', details='Complete submitted details\nSecond line',
                feature='chat' if kind == 'error' else None, rating=4 if kind == 'review' else None,
                diagnostics={'browser': 'Chrome 143', 'os': 'Windows', 'secret': 'NEVER_SHOW_SECRET', 'user_agent': 'FULL_RAW_UA'} if kind == 'error' else None,
                status='submitted', created_at='2026-11-17T00:00:00Z', request_nonce='NEVER_FETCH_NONCE'))
    def table(self, name):
        return AdminQuery(self, name)


class AdminAuthorizationTests(unittest.TestCase):
    def setUp(self):
        self.db = AdminDatabase()
    def test_exact_identity_and_explicit_safe_projection(self):
        self.assertEqual(authorized_account(self.db, ADMIN_ID, str(ADMIN_ID))['username'], 'dk')
        self.assertEqual(self.db.queries[0].columns, 'id,username,display_name,created_at,appearance')
    def test_missing_invalid_mismatched_configuration_never_queries(self):
        for value in (None, '', '0', '-1', '7101.0', '+7101', ' 7101', '07101', '７１０１', True, [], {}, str(2**63), '7202'):
            with self.subTest(value=value):
                self.assertIsNone(authorized_account(self.db, ADMIN_ID, value))
        self.assertEqual(self.db.queries, [])
    def test_invalid_session_identity_never_queries(self):
        for value in (True, str(ADMIN_ID), 0, -1, None, [], ADMIN_ID + 1, float(ADMIN_ID)):
            self.assertIsNone(authorized_account(self.db, value, str(ADMIN_ID)))
        self.assertEqual(self.db.queries, [])
    def test_renamed_deleted_similar_and_duplicate_users_fail_closed(self):
        for username in ('DK', 'dk2', ' dk', 'dk '):
            self.db.records['users'][0]['username'] = username
            self.assertIsNone(authorized_account(self.db, ADMIN_ID, str(ADMIN_ID)))
        self.db.records['users'] = []
        self.assertIsNone(authorized_account(self.db, ADMIN_ID, str(ADMIN_ID)))
        self.db = AdminDatabase()
        self.db.records['users'].append(deepcopy(self.db.records['users'][0]))
        self.assertIsNone(authorized_account(self.db, ADMIN_ID, str(ADMIN_ID)))
    def test_authorization_query_failure_is_closed(self):
        self.db.fail.add('users')
        self.assertIsNone(authorized_account(self.db, ADMIN_ID, str(ADMIN_ID)))


class PluralAdminAuthorizationTests(unittest.TestCase):
    def setUp(self):
        self.db = AdminDatabase()
        self.configured_ids = f' {ADMIN_ID}, 7202 , {ADMIN_ID} '

    def authorize(self, session_id=ADMIN_ID):
        return authorized_account(self.db, session_id, str(ADMIN_ID), self.configured_ids)

    def test_two_existing_ids_use_authoritative_usernames(self):
        self.assertEqual(self.authorize()['username'], 'dk')
        self.assertEqual(self.authorize(7202)['username'], 'Account 2')
        self.assertEqual(len(self.db.queries), 2)
        self.assertTrue(all(q.table == 'users' and q.maximum == 2 for q in self.db.queries))

    def test_invalid_plural_does_not_fall_back_or_query(self):
        for invalid in ('', ' ', f',{ADMIN_ID}', f'{ADMIN_ID},', f'{ADMIN_ID}, ,7202',
                        f'{ADMIN_ID},0', f'{ADMIN_ID},-1', f'{ADMIN_ID},+1', f'{ADMIN_ID},1.0',
                        f'{ADMIN_ID},１２', f'{ADMIN_ID},{2**63}', f'{ADMIN_ID},bad', []):
            with self.subTest(invalid=invalid):
                self.configured_ids = invalid
                self.assertIsNone(self.authorize())
        self.assertEqual(self.db.queries, [])

    def test_bounds_and_invalid_session_ids(self):
        largest_id = 2**63 - 1
        self.db.records['users'].append(dict(id=largest_id, username='Synthetic boundary'))
        self.configured_ids += f', 000{largest_id}'
        for invalid in (True, str(ADMIN_ID), float(ADMIN_ID), None, [], 0, -1, 9999, 2**63):
            with self.subTest(invalid=invalid):
                self.assertIsNone(self.authorize(invalid))
        self.assertEqual(self.db.queries, [])
        self.assertEqual(self.authorize(largest_id)['id'], largest_id)

    def test_missing_ambiguous_malformed_and_mismatched_lookup(self):
        row = dict(id=ADMIN_ID, username='dk')
        for rows in ([], [row, row], None, [None], [dict(username='dk')], [dict(row, id=7202)],
                     [dict(row, id=str(ADMIN_ID))]):
            with self.subTest(rows=rows):
                db = Mock()
                db.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value = (
                    SimpleNamespace(data=rows)
                )
                self.assertIsNone(authorized_account(db, ADMIN_ID, None, self.configured_ids))
        self.db.fail.add('users')
        self.assertIsNone(self.authorize())


class AdminDataTests(unittest.TestCase):
    def setUp(self):
        self.db = AdminDatabase()
    def load(self, args=None):
        return load_admin(self.db, args or {}, NOW)
    def test_metadata_only_reads_counts_and_owner_resolution(self):
        data = self.load()
        self.assertTrue(data['available'])
        self.assertEqual(data['total_users'], 2)
        self.assertEqual(data['total_conversations'], 2)
        self.assertEqual(data['activity']['summary'], dict(prompts=2, responses=1, failed=1, pending=0, new_users=1, active=2))
        for query in self.db.queries:
            self.assertNotEqual(query.columns, '*')
            self.assertNotIn('content', query.columns)
            self.assertNotIn('password', query.columns)
            self.assertNotIn('request_nonce', query.columns)
            if query.table == 'conversations': self.assertEqual(query.columns, 'id,user_id')
        self.assertNotIn('PRIVATE_', str(data))
        self.assertNotIn('NEVER_', str(data))
        self.assertNotIn('FULL_RAW_UA', str(data))
    def test_directory_lifetime_counts_missing_dates_and_no_prompts(self):
        self.db.records['users'].append(dict(id=7303, username='Empty'))
        data = self.load()
        users = {r['id']: r for r in data['users']['rows']}
        self.assertEqual(users[ADMIN_ID]['prompts'], 1)
        self.assertEqual(users[7202]['conversations'], 1)
        self.assertEqual(users[7202]['created'], 'Unknown / unavailable')
        self.assertEqual(users[7303]['last_prompt'], 'No recorded prompts')
        self.db.records['messages'][0]['created_at'] = None
        self.assertEqual(self.load()['users']['rows'][0]['last_prompt'], 'Timestamp unavailable')
    def test_users_pagination_total_not_page_length_and_stable_sort(self):
        self.db.records['users'] += [dict(id=8000 + n, username=f'Synthetic {n}') for n in range(45)]
        data = self.load({'users_page': '2'})
        self.assertEqual(data['users']['total'], 47)
        self.assertEqual(len(data['users']['rows']), 20)
        self.assertEqual(data['users']['rows'][0]['id'], 8018)
        self.assertEqual(self.load({'users_page': '999999'})['users']['page'], 3)
    def test_zero_data_and_zero_reviews_are_honest(self):
        for rows in self.db.records.values(): rows.clear()
        data = self.load()
        self.assertTrue(data['available'])
        self.assertEqual(data['total_users'], 0)
        self.assertIsNone(data['average'])
        self.assertEqual(data['ratings'], {n: 0 for n in range(1, 6)})
        self.assertEqual(data['activity']['summary']['active'], 0)
    def test_activity_utc_iso_boundaries_distinct_users_status_and_attempts(self):
        messages = self.db.records['messages']
        messages += [dict(id=4, conversation_id=1, role='user', status='pending', created_at='2026-11-16T05:29:59+05:30'),
                     dict(id=5, conversation_id=1, role='user', created_at='2026-11-16T00:00:00Z', ai_model_attempts=[{}, {}, {}]),
                     dict(id=6, conversation_id=1, role='ai', created_at=None),
                     dict(id=7, conversation_id=999, role='user', created_at='2026-11-16T00:00:00Z'),
                     dict(id=8, conversation_id=1, role='user', created_at='2026-11-18T00:00:00Z')]
        data = self.load()['activity']
        weeks = {r['date']: r for r in data['weekly']}
        self.assertEqual(weeks['2026-11-09']['prompts'], 1)  # Sunday UTC, previous ISO week.
        self.assertEqual(weeks['2026-11-16']['prompts'], 3)
        self.assertEqual(weeks['2026-11-16']['active'], 2)
        self.assertEqual(weeks['2026-11-09']['pending'], 1)
        self.assertEqual(data['summary']['responses'], 1)
        self.assertEqual(data['unknown_times'], 1)
        self.assertEqual(data['unknown_registrations'], 1)
    def test_seven_day_boundary_and_deleted_history(self):
        self.db.records['messages'] += [dict(id=4, conversation_id=1, role='user', created_at='2026-11-11T00:00:00Z'),
                                       dict(id=5, conversation_id=1, role='user', created_at='2026-11-10T23:59:59Z')]
        data = self.load({'admin_range': '7'})
        self.assertEqual(data['activity']['summary']['prompts'], 3)
        self.assertEqual(len(data['activity']['daily']), 7)
        self.db.records['conversations'].clear()
        self.assertEqual(self.load()['activity']['summary']['prompts'], 0)
    def test_support_kind_filter_complete_details_status_and_reviews(self):
        data = self.load({'support_kind': 'error'})
        self.assertEqual(data['support']['total'], 1)
        row = data['support']['rows'][0]
        self.assertEqual(row['details'], 'Complete submitted details\nSecond line')
        self.assertEqual(row['feature'], 'Chat')
        self.assertEqual(row['username'], 'Account 2')
        self.assertEqual(row['status'], 'submitted')
        self.assertEqual(data['average'], 4)
        self.assertEqual(data['ratings'][4], 1)
        self.assertEqual(data['support_counts'], dict(error=1, feedback=1, suggestion=1, review=1))
    def test_review_average_excludes_invalid_not_zero(self):
        base = self.db.records['support_submissions'][-1]
        for n, rating in enumerate((1, 5, None, True, 6), 10):
            self.db.records['support_submissions'].append(dict(base, id=str(n), rating=rating))
        data = self.load()
        self.assertEqual(data['valid_ratings'], 3)
        self.assertEqual(data['average'], 3.33)
        self.assertEqual(data['unrated'], 3)
    def test_support_pagination_stable_ties_and_bounded_details(self):
        base = self.db.records['support_submissions'][1]
        self.db.records['support_submissions'] = [dict(base, id=f'{n:04d}') for n in range(45)]
        data = self.load({'support_page': '2'})
        self.assertEqual(data['support']['total'], 45)
        self.assertEqual([r['id'] for r in data['support']['rows']], [f'{n:04d}' for n in range(24, 4, -1)])
        detail_queries = [q for q in self.db.queries if 'details' in q.columns]
        self.assertEqual(len(detail_queries), 1)
        self.assertLessEqual(len(detail_queries[0].execute().data), 20)
    def test_database_failure_no_partial_data_or_raw_error(self):
        for table in self.db.records:
            self.db.fail = {table}
            self.assertEqual(self.load(), {'available': False})
    def test_metadata_pages_detect_row_caps_and_exact_count_absence(self):
        self.db.records['messages'] *= 2
        # Duplicate IDs, rather than an invented count, must be rejected.
        self.assertFalse(self.load()['available'])
        self.db = AdminDatabase(); self.db.truncate.add('messages')
        self.assertFalse(self.load()['available'])
        self.db = AdminDatabase(); self.db.count_override['users'] = None
        self.assertFalse(self.load()['available'])
    def test_reporting_budget_and_count_change_fail_without_truncated_totals(self):
        self.db.count_override['users'] = 20001
        self.assertEqual(self.load(), {'available': False})
        self.db = AdminDatabase()
        self.db.records['users'] = [dict(id=i, username=str(i)) for i in range(4)]
        original = AdminQuery.execute
        def changed(query):
            result = original(query)
            if query.start: result.count += 1
            return result
        with patch('backend.admin_dashboard.FETCH_SIZE', 2), patch.object(AdminQuery, 'execute', changed):
            self.assertEqual(self.load(), {'available': False})
    def test_multi_page_metadata_read_no_n_plus_one(self):
        self.db.records['users'] = [dict(id=i, username=str(i)) for i in range(1001)]
        rows = read_metadata(self.db, 'users', 'id,username')
        self.assertEqual(len(rows), 1001)
        self.assertEqual(len(self.db.queries), 3)
    def test_lifetime_monthly_utc_totals_distinct_users_and_missing_dates(self):
        now = datetime(2026, 2, 10, 12, tzinfo=timezone.utc)
        self.db.records['users'][0]['created_at'] = '2025-12-30T00:00:00Z'
        rows = [
            dict(id=1, conversation_id=1, role='user', created_at='2025-12-31T23:59:59Z'),
            dict(id=2, conversation_id=1, role='user', created_at='2026-01-01T05:29:59+05:30'),
            dict(id=3, conversation_id=2, role='user', created_at='2026-01-01T00:00:00Z', status='failed'),
            dict(id=4, conversation_id=2, role='ai', created_at='2026-01-01T00:01:00Z'),
            dict(id=5, conversation_id=1, role='user', created_at=None, status='pending'),
            dict(id=6, conversation_id=1, role='ai', created_at=None),
            dict(id=7, conversation_id=2, role='user', created_at='2026-03-01T00:00:00Z'),
            dict(id=8, conversation_id=999, role='user', created_at='2025-01-01T00:00:00Z'),
        ]
        self.db.records['messages'] = rows
        data = load_admin(self.db, {'admin_range': 'all'}, now)
        a = data['activity']
        self.assertTrue(data['available'])
        self.assertEqual(a['range_key'], 'all')
        self.assertTrue(a['lifetime'])
        self.assertEqual(a['summary'], dict(prompts=5, responses=2, active=2, failed=1, pending=1, new_users=1))
        self.assertEqual(a['unknown_times'], 2)
        self.assertEqual(a['future_times'], 1)
        self.assertEqual(a['daily'], [])
        monthly = {r['date']: r for r in a['monthly']}
        self.assertEqual(list(monthly), ['2026-02-01', '2026-01-01', '2025-12-01'])
        self.assertEqual(monthly['2025-12-01']['prompts'], 2)
        self.assertEqual(monthly['2025-12-01']['active'], 1)
        self.assertEqual(monthly['2026-01-01']['responses'], 1)
        self.assertEqual(monthly['2026-02-01']['prompts'], 0)
        for days in ('7', '30'):
            short = load_admin(self.db, {'admin_range': days}, now)['activity']
            self.assertFalse(short['lifetime'])
            self.assertEqual(short['weekly'], a['weekly'])
            self.assertEqual(short['summary']['prompts'], 0)

    def test_lifetime_leap_day_and_monthly_distinct_counts(self):
        self.db.records['users'][0]['created_at'] = None
        self.db.records['messages'] = [dict(id=i, conversation_id=cid, role='user', created_at=stamp)
            for i, cid, stamp in ((1,1,'2024-02-29T23:59:59Z'), (2,1,'2024-03-01T05:29:59+05:30'),
                                  (3,2,'2024-03-01T00:00:00Z'), (4,1,'2024-03-02T00:00:00Z'))]
        a = load_admin(self.db, {'admin_range':'all'}, datetime(2024,3,3,tzinfo=timezone.utc))['activity']
        self.assertEqual([(r['date'],r['prompts'],r['active']) for r in a['monthly']],
                         [('2024-03-01',2,2),('2024-02-01',2,1)])
        self.assertEqual(a['summary']['active'], 2)  # Not 1+2 monthly users.

    def test_lifetime_empty_undated_only_and_reporting_bounds(self):
        self.db.records['messages'].clear()
        for user in self.db.records['users']: user['created_at'] = None
        a = self.load({'admin_range':'all'})['activity']
        self.assertEqual(a['monthly'], [])
        self.assertEqual(a['summary']['prompts'], 0)
        self.assertIsNone(a['start'])
        self.db.records['messages'] = [dict(id=1,conversation_id=1,role='user',created_at=None)]
        a = self.load({'admin_range':'all'})['activity']
        self.assertEqual(a['summary']['prompts'], 1)
        self.assertEqual(a['summary']['active'], 1)
        self.assertEqual(a['monthly'], [])
        self.db.records['users'][0]['created_at'] = '1900-01-01T00:00:00Z'
        self.assertEqual(self.load({'admin_range':'all'}), {'available':False})
        self.assertTrue(self.load({'admin_range':'30'})['available'])
        self.db.count_override['messages'] = 20001
        self.assertEqual(self.load({'admin_range':'all'}), {'available':False})

    def test_invalid_pagination_and_diagnostics_allowlist(self):
        for value in ('-1', '0', 'x', '9'*100, None, [], True):
            self.assertEqual(page_number(value, 100), (1, 5))
        self.assertEqual(safe_diagnostics(dict(browser='raw header secret', os='secret', build='key',
            conversation_id='-1', feature='unknown', error_code='SQL error', model_id='secret')), {})
        self.assertEqual(safe_diagnostics(None), {})


class AdminRouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app({'TARVX_ADMIN_USER_ID': str(ADMIN_ID)})
    def setUp(self):
        self.db = AdminDatabase(); self.module.supabase = self.db
        self.module.app.config['TARVX_ADMIN_USER_ID'] = str(ADMIN_ID)
        self.module.app.config.pop('TARVX_ADMIN_USER_IDS', None)
        self.client = self.make_client(ADMIN_ID, 'forged-not-dk')
    def make_client(self, uid, username='dk'):
        client = self.module.app.test_client()
        with client.session_transaction() as state:
            state.update(user_id=uid, username=username)
        return client
    def test_admin_200_tab_safe_html_and_private_cache(self):
        response = self.client.get('/dashboard?tab=AdMiN')
        html = response.get_data(as_text=True)
        self.assertEqual(response.status_code, 200)
        self.assertIn('Admin Control Panel', html)
        self.assertIn('Synthetic admin', html)
        self.assertIn('&lt;script&gt;unsafe()', html)
        for secret in ('NEVER_', 'PRIVATE_', 'FULL_RAW_UA', '<script>unsafe()'):
            self.assertNotIn(secret, html)
        self.assertIn('private, no-store', response.headers['Cache-Control'])
        self.assertEqual(response.headers['Referrer-Policy'], 'same-origin')
        self.assertIn('Cookie', response.headers['Vary'])
    def test_nonadmin_case_variations_args_username_forgery_403_no_admin_reads(self):
        for url in ('/dashboard?tab=admin', '/dashboard?tab=ADMIN', '/dashboard?tab=admin&admin_range=all', '/dashboard?tab=%20Admin%20&user_id=7101&username=dk'):
            for uid in (7202, '7101', True):
                self.db.queries.clear()
                response = self.make_client(uid).get(url)
                self.assertEqual(response.status_code, 403)
                self.assertNotIn(b'Admin Control Panel', response.data)
                self.assertNotIn(b'admin-chart-data', response.data)
                self.assertEqual(self.db.queries, [])
                self.assertIn('no-store', response.headers['Cache-Control'])
    def test_plural_setting_loaded_from_environment(self):
        for value in ('', f'{ADMIN_ID},7202'):
            with self.subTest(value=value):
                module = load_test_app({'TARVX_ADMIN_USER_IDS': value})
                self.assertEqual(module.app.config['TARVX_ADMIN_USER_IDS'], value)

    def test_plural_tab_visibility_direct_access_and_removal(self):
        config = self.module.app.config
        config['TARVX_ADMIN_USER_IDS'] = f'{ADMIN_ID}, 7202'
        paths = ('/dashboard?tab=profile', '/dashboard?tab=admin')
        self.db.records['users'].append(dict(id=7303, username='Ordinary account'))
        second = self.make_client(7202, 'forged-username')
        for client in (self.client, second):
            profile, admin = [client.get(path) for path in paths]
            self.assertEqual(profile.status_code, 200)
            self.assertIn(b'tab=admin', profile.data)
            self.assertEqual(admin.status_code, 200)
            self.assertIn(b'Admin Control Panel', admin.data)
            for secret in (b'NEVER_', b'PRIVATE_', b'FULL_RAW_UA'):
                self.assertNotIn(secret, admin.data)

        ordinary = self.make_client(7303, 'dk')
        profile = ordinary.get(paths[0])
        self.assertEqual(profile.status_code, 200)
        self.assertNotIn(b'tab=admin', profile.data)
        self.assertEqual(ordinary.get(paths[1]).status_code, 403)

        config['TARVX_ADMIN_USER_IDS'] = str(ADMIN_ID)
        self.assertNotIn(b'tab=admin', second.get(paths[0]).data)
        self.assertEqual(second.get(paths[1]).status_code, 403)
        self.assertEqual(self.client.get(paths[1]).status_code, 200)
        for invalid in ('', f'{ADMIN_ID},bad'):
            config['TARVX_ADMIN_USER_IDS'] = invalid
            self.db.queries.clear()
            self.assertEqual(self.client.get(paths[1]).status_code, 403)
            self.assertEqual(self.db.queries, [])
        self.assertEqual(self.module.app.test_client().get(paths[1]).location, '/login')

    def test_missing_wrong_config_renamed_deleted_and_auth_failure_403(self):
        for value in (None, '', 'bad', '7202'):
            self.module.app.config['TARVX_ADMIN_USER_ID'] = value
            self.assertEqual(self.client.get('/dashboard?tab=admin').status_code, 403)
        self.module.app.config['TARVX_ADMIN_USER_ID'] = str(ADMIN_ID)
        self.db.records['users'][0]['username'] = 'DK'
        self.assertEqual(self.client.get('/dashboard?tab=admin').status_code, 403)
        self.db.records['users'].pop(0)
        self.assertEqual(self.client.get('/dashboard?tab=admin').status_code, 403)
        self.db.fail.add('users')
        self.assertEqual(self.client.get('/dashboard?tab=admin').status_code, 403)
        self.assertFalse(any(q.table != 'users' for q in self.db.queries))
    def test_anonymous_redirects_without_queries(self):
        self.assertEqual(self.module.app.test_client().get('/dashboard?tab=admin').location, '/login')
        self.assertEqual(self.db.queries, [])
    def test_admin_error_is_isolated_and_read_only(self):
        before = deepcopy(self.db.records)
        self.db.fail.add('support_submissions')
        with self.assertNoLogs(self.module.app.logger, level='WARNING'):
            response = self.client.get('/dashboard?tab=admin')
        self.assertEqual(response.status_code, 200)
        self.assertIn(b'Admin data temporarily unavailable', response.data)
        self.assertNotIn(b'Complete submitted details', response.data)
        self.assertNotIn(b'secret SQL', response.data)
        self.assertEqual(self.db.records, before)
        self.assertNotIn('load_admin', self.module.app.view_functions)
        self.assertEqual(self.client.post('/dashboard?tab=admin').status_code, 405)
    def test_other_dashboard_tabs_are_user_scoped_and_hide_admin(self):
        other = self.make_client(7202)
        # Use the real user-scoped history loader and real metrics. Separate version
        # analytics already has independent regression coverage and RPC fixtures.
        with patch.object(self.module, 'regeneration_usage', return_value=None):
            for tab in ('overview', 'analytics', 'activity', 'profile'):
                self.db.queries.clear()
                response = other.get('/dashboard?tab=' + tab)
                self.assertEqual(response.status_code, 200)
                self.assertNotIn(b'>Admin</a>', response.data)
                self.assertNotIn(b'admin-panel', response.data)
                self.assertNotIn(b'admin-chart-data', response.data)
                self.assertIn(b'<h1>Dashboard</h1>', response.data)
                self.assertIn(b'aria-label="Dashboard sections"', response.data)
                self.assertNotIn(b'Synthetic admin', response.data)
                self.assertFalse(any(q.table == 'support_submissions' for q in self.db.queries))
                for q in list(self.db.queries):
                    if q.table == 'messages':
                        self.assertTrue(all(r['conversation_id'] == 2 for r in q.execute().data))
    def test_configured_admin_sees_tab_on_profile_but_no_broad_queries(self):
        response = self.client.get('/dashboard?tab=profile')
        self.assertEqual(response.status_code, 200)
        self.assertIn(b'>Admin</a>', response.data)
        self.assertFalse(any(q.table != 'users' for q in self.db.queries))
    def test_independent_admin_header_and_safe_unavailable_view(self):
        for failed in (False, True):
            if failed: self.db.fail.add('support_submissions')
            html = self.client.get('/dashboard?tab=admin').get_data(as_text=True)
            self.assertIn('<h1 id="admin-title">Admin Control Panel</h1>', html)
            self.assertEqual(html.count('← Back to chat'), 1)
            self.assertNotIn('<h1>Dashboard</h1>', html)
            self.assertNotIn('Welcome back,', html)
            self.assertNotIn('aria-label="Dashboard sections"', html)
            if failed:
                self.assertIn('Admin data temporarily unavailable', html)
                self.assertNotIn('admin-chart-data', html)

    def test_chart_payload_is_exact_minimal_projection_and_tables_preserved(self):
        for days in (7, 30):
            with patch.object(self.module, 'load_admin', side_effect=lambda db, args: load_admin(db, args, NOW)):
                html = self.client.get('/dashboard?tab=admin&admin_range=' + str(days)).get_data(as_text=True)
            payload = json.loads(re.search(r'<script id="admin-chart-data" type="application/json">(.*?)</script>', html, re.S)[1])
            expected = load_admin(self.db, {'admin_range': str(days)}, NOW)['activity']
            self.assertEqual(payload['daily'], [{k: row[k] for k in ('date', 'prompts', 'responses')} for row in expected['daily']])
            self.assertEqual(payload['weekly'], [{k: row[k] for k in ('date', 'end', 'active')} for row in expected['weekly']])
            self.assertEqual(set(payload), {'daily', 'weekly'})
            self.assertEqual(len(payload['daily']), days)
            self.assertEqual(len(payload['weekly']), 8)
            self.assertIn('<details id="admin-activity-details" class="admin-activity-disclosure"><summary>View detailed activity</summary>', html)
            tables = re.findall(r'<table class="admin-table admin-activity-table">(.*?)</table>', html, re.S)
            self.assertEqual(len(tables), 2)
            self.assertEqual([len(re.findall(r'<th scope="col">', t)) for t in tables], [7, 7])
            self.assertEqual([len(re.findall(r'<tr><th scope="row">', t)) for t in tables], [days, 8])
            self.assertIn('unknown registration dates', html)
            self.assertNotIn('PRIVATE_', json.dumps(payload))

    def test_four_first_support_preserves_every_record_and_later_page(self):
        sample = self.db.records['support_submissions'][0]
        for count, page in ((0, 1), (1, 1), (4, 1), (5, 1), (20, 1), (24, 2)):
            self.db.records['support_submissions'] = [dict(sample, id=f'00000000-0000-0000-0000-{n:012d}') for n in range(count)]
            html = self.client.get('/dashboard?tab=admin&support_kind=error&support_page=' + str(page)).get_data(as_text=True)
            section = re.search(r'<section class="panel" id="admin-support".*?</section>', html, re.S)[0]
            expected = sorted((r['id'] for r in self.db.records['support_submissions']), reverse=True)[(page-1)*20:page*20]
            self.assertEqual(re.findall(r'<span class="admin-reference">([^<]+)</span>', section), expected)
            initial = section.split('<details id="admin-support-more"')[0]
            self.assertEqual(initial.count('<article class="admin-submission">'), min(4, len(expected)))
            self.assertEqual('id="admin-support-more"' in section, len(expected) > 4)
            if len(expected) > 4:
                self.assertIn('<details id="admin-support-more" class="admin-support-more"><summary>View all submissions on this page</summary>', section)
                self.assertLess(section.index('id="admin-support-more"'), section.index('class="admin-pagination"'))
            if not expected: self.assertIn('No saved submissions for this filter.', section)
            self.assertEqual(section.count('Complete submitted details'), len(expected))

    def test_lifetime_selector_payload_and_paging_keep_range(self):
        self.db.records['users'] += [dict(id=8000+n,username=str(n)) for n in range(21)]
        with patch.object(self.module, 'load_admin', side_effect=lambda db,args: load_admin(db,args,NOW)):
            html = self.client.get('/dashboard?tab=admin&admin_range=all').get_data(as_text=True)
        self.assertIn('<option value="all" selected>Lifetime</option>', html)
        self.assertIn('Monthly prompts and AI responses', html)
        self.assertIn('name="admin_range" value="all"', html)
        self.assertIn('admin_range=all', html)
        self.assertNotIn('admin_range=None', html)
        payload = json.loads(re.search(r'<script id="admin-chart-data" type="application/json">(.*?)</script>', html, re.S)[1])
        self.assertEqual(payload['period'], 'monthly')
        expected = load_admin(self.db,{'admin_range':'all'},NOW)['activity']
        self.assertEqual(payload['daily'], [{k:r[k] for k in ('date','prompts','responses')} for r in expected['monthly']])
        self.assertEqual(len(payload['weekly']),8)
        self.assertIn('Lifetime totals include saved prompts', html)
        self.assertIn('Monthly · lifetime (UTC)', html)
        self.assertIn('aria-label="Monthly activity table"', html)
        self.assertIn('Last 8 ISO weeks', html)
        self.assertEqual(self.make_client(7202).get('/dashboard?tab=admin&admin_range=all').status_code,403)

    def test_all_theme_templates_render_without_mutations(self):
        before = deepcopy(self.db.records)
        for theme in ('dark', 'light', 'tarvx', 'espresso', 'aqua', 'forest', 'plum'):
            self.db.records['users'][0]['appearance'] = theme
            response = self.client.get('/dashboard?tab=admin')
            self.assertEqual(response.status_code, 200)
            self.assertIn(f'data-theme="{theme}"'.encode(), response.data)
        before['users'][0]['appearance'] = 'plum'
        self.assertEqual(self.db.records, before)


if __name__ == '__main__':
    unittest.main()
