"""Offline request receipts: exact owner/prompt proof and no repeated generation."""
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
import unittest

from test_security import SecurityDatabase, SecurityQuery
import test_security as fixture
from backend import new_chat_recovery as receipt

RID = 'f78044a0-09a4-4bbe-b047-0f9ea8bda59b'


class ReceiptQuery(SecurityQuery):
    def select(self, fields='*', *args):
        self.fields = fields
        if not self.db.installed and 'new_chat_request' in fields:
            raise RuntimeError('PRIVATE schema missing')
        return super().select(fields, *args)

    def neq(self, key, value):
        self.filters.append(lambda row: row.get(key) is not None and row.get(key) != value)
        return self

    def execute(self):
        if self.inserts and self.name == 'conversations' and self.inserts.get('new_chat_request_id'):
            for row in self.db.records['conversations']:
                if row['user_id'] == self.inserts['user_id'] and row.get('new_chat_request_id') == self.inserts['new_chat_request_id']:
                    raise RuntimeError('PRIVATE unique violation')
        result = super().execute()
        if self.db.lost_creation and self.name == 'conversations' and self.inserts:
            raise TimeoutError('PRIVATE lost creation acknowledgement')
        if self.db.lost_binding and self.name == 'conversations' and self.updates and 'new_chat_request_prompt_id' in self.updates:
            raise TimeoutError('PRIVATE lost binding acknowledgement')
        return result


class ReceiptDatabase(SecurityDatabase):
    installed = True
    lost_creation = False
    lost_binding = False

    def table(self, name):
        return ReceiptQuery(self, name)

    def rpc(self, name, params):
        operation = super().rpc(name, params)
        def execute():
            result = operation.execute()
            if self.complete:
                for row in self.records['messages']:
                    if row.get('role') == 'ai' and row['conversation_id'] == params['p_conversation_id']:
                        row['reply_to_message_id'] = params['p_message_id']
            return result
        return SimpleNamespace(execute=execute)


class ReceiptTests(unittest.TestCase):
    setUpClass = classmethod(fixture.SecurityRouteTests.setUpClass.__func__)
    post = fixture.SecurityRouteTests.post

    def setUp(self):
        fixture.SecurityRouteTests.setUp(self)
        records = deepcopy(self.db.records)
        self.db = ReceiptDatabase()
        self.db.records = records
        self.module.supabase = self.db
        self.chat = Mock()
        self.chat.send_message.return_value = SimpleNamespace(text='stored answer', model_version=None, usage_metadata=None)

    def send(self):
        with patch.object(self.module, 'create_conversation_chat', return_value=self.chat):
            return self.post('/', {'prompt':'first original', 'new_chat_request_id':RID})

    def state(self, rid=RID):
        return self.client.get('/chat/new-request-status', query_string={'request_id':rid})

    def seeded(self, state='pending', answer=False):
        self.db.records['conversations'][0].update(new_chat_request_id=RID, new_chat_request_prompt_id=100)
        self.db.records['messages'] = [dict(id=100, conversation_id=1, role='user', status=state, content='PRIVATE prompt')]
        if answer:
            self.db.records['messages'].append(dict(id=101, conversation_id=1, role='ai', status=None, content='PRIVATE answer', reply_to_message_id=100))

    def test_first_send_saved_and_same_id_never_generates_again(self):
        first = self.send()
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json['outcome'], 'saved')
        self.assertEqual(self.state().json['state'], 'saved')
        rows = deepcopy(self.db.records)
        second = self.send()
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.json['outcome'], 'unknown')
        self.assertEqual(self.db.records, rows)
        self.chat.send_message.assert_called_once()

    def test_commit_then_lost_browser_response_is_read_only_saved(self):
        self.send()  # Browser receives nothing in the real loss case; server already committed.
        records, calls = deepcopy(self.db.records), len(self.db.rpc_calls)
        for _ in range(3):
            self.assertEqual(self.state().json['state'], 'saved')
        self.assertEqual(self.db.records, records)
        self.assertEqual(len(self.db.rpc_calls), calls)
        self.chat.send_message.assert_called_once()

    def test_missing_schema_prevents_creation_and_provider(self):
        self.db.installed = False
        before = deepcopy(self.db.records)
        result = self.send()
        self.assertEqual(result.status_code, 503)
        self.assertEqual(result.json['outcome'], 'rejected')
        self.assertEqual(self.state().json, {'state':'unknown'})
        self.assertEqual(self.db.records, before)
        self.chat.send_message.assert_not_called()
        self.assertNotIn(b'PRIVATE', result.data)

    def test_lost_creation_and_binding_fail_closed_without_replay(self):
        for flag in ('lost_creation', 'lost_binding'):
            with self.subTest(flag=flag):
                self.setUp()
                setattr(self.db, flag, True)
                result = self.send()
                self.assertEqual(result.json['outcome'], 'unknown')
                self.assertFalse(result.json['retry_allowed'])
                self.assertNotIn(b'PRIVATE', result.data)
                self.send()
                self.chat.send_message.assert_not_called()
                self.assertEqual(len([r for r in self.db.records['conversations'] if r.get('new_chat_request_id') == RID]), 1)

    def test_unique_race_never_invokes_provider(self):
        original = receipt.find_receipt
        seen = 0
        def race(*args):
            nonlocal seen
            seen += 1
            if seen == 1:
                self.db.records['conversations'].append(dict(id=99, user_id=1, title='racing', new_chat_request_id=RID))
                return None
            return original(*args)
        with patch.object(receipt, 'find_receipt', side_effect=race):
            result = self.send()
        self.assertEqual(result.json['outcome'], 'unknown')
        self.chat.send_message.assert_not_called()
        self.assertEqual(len([r for r in self.db.records['conversations'] if r.get('new_chat_request_id')]), 1)

    def test_strict_receipt_validation_and_existing_chat_rejection(self):
        for raw in ('', RID.upper(), RID.replace('-',''), '1', 'f78044a0-09a4-1bbe-b047-0f9ea8bda59b'):
            with self.subTest(raw=raw):
                self.assertEqual(self.post('/', {'prompt':'x', 'new_chat_request_id':raw}).status_code, 400)
        self.assertEqual(self.post('/', {'prompt':'x','conversation_id':1,'new_chat_request_id':RID}).status_code, 400)
        self.assertEqual(self.db.records['messages'], [])

    def test_pending_failed_unknown_and_exact_completed_proof(self):
        for state, answer, expected in [('pending',False,'pending'), ('failed',False,'failed'),
                                       ('completed',False,'unknown'), ('completed',True,'saved'),
                                       ('pending',True,'unknown'), ('failed',True,'unknown')]:
            with self.subTest(state=state, answer=answer):
                self.seeded(state, answer)
                result = self.state()
                self.assertEqual(result.json['state'], expected)
                self.assertEqual(result.headers['Cache-Control'], 'private, no-store')
                self.assertNotIn(b'PRIVATE', result.data)

    def test_foreign_missing_invalid_and_anonymous_do_not_disclose(self):
        self.seeded('completed',True)
        self.db.records['conversations'][0]['user_id'] = 2
        for raw in (RID, '380ef22c-7de3-438d-b19e-108e48a30891', 'bad'):
            self.assertEqual(self.state(raw).json, {'state':'not_found'})
        self.client = self.app.test_client()
        response = self.state()
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json, {'state':'unknown'})
        self.assertIn('no-store', response.headers['Cache-Control'])

    def test_partial_creation_deleted_original_and_later_prompt_never_match(self):
        self.seeded('completed',True)
        self.db.records['conversations'][0]['new_chat_request_prompt_id'] = None
        self.assertEqual(self.state().json['state'], 'unknown')
        self.db.records['conversations'][0]['new_chat_request_prompt_id'] = 100
        self.db.records['messages'][0]['id'] = 200
        self.assertEqual(self.state().json['state'], 'unknown')
        self.db.records['messages'][0]['id'] = 100
        self.db.records['messages'][1]['reply_to_message_id'] = 200
        self.assertEqual(self.state().json['state'], 'unknown')

    def test_wrong_conversation_empty_or_multiple_answers_are_unknown(self):
        for case in ('wrong','empty','multiple'):
            self.seeded('completed',True)
            if case == 'wrong': self.db.records['messages'][1]['conversation_id'] = 2
            if case == 'empty': self.db.records['messages'][1]['content'] = ''
            if case == 'multiple': self.db.records['messages'].append(dict(self.db.records['messages'][1], id=102))
            self.assertEqual(self.state().json['state'], 'unknown')

    def test_db_error_and_owner_change_during_reads_are_unknown(self):
        self.seeded('completed',True)
        def changed(query):
            if query.name == 'messages': self.db.records['conversations'][0]['user_id'] = 2
        self.db.before_execute = changed
        self.assertEqual(self.state().json, {'state':'unknown'})
        self.db.before_execute = Mock(side_effect=RuntimeError('PRIVATE'))
        result = self.state()
        self.assertEqual(result.json, {'state':'unknown'})
        self.assertNotIn(b'PRIVATE', result.data)

    def test_status_projection_no_private_contents_or_writes_archived_route(self):
        self.seeded('completed',True)
        self.db.records['conversations'][0]['is_archived'] = True
        before = deepcopy(self.db.records)
        result = self.state()
        self.assertEqual(result.json, dict(state='saved',conversation_id='1',prompt_id='100',view='archived'))
        self.assertEqual(self.db.records, before)
        self.assertEqual(self.db.rpc_calls, [])
        for query in self.db.queries:
            self.assertIsNone(query.inserts)
            self.assertIsNone(query.updates)
            self.assertNotIn('content', query.fields)
            self.assertNotEqual(query.fields, '*')

    def test_additive_manual_migration_preserves_existing_contracts(self):
        sql = (Path(__file__).resolve().parents[1]/'tests/fixtures/historical_schema/20261118004500_new_chat_request_receipt.sql').read_text()
        for required in ('BEGIN;', 'COMMIT;', 'new_chat_request_prompt_id bigint', 'CREATE UNIQUE INDEX', '(user_id, new_chat_request_id)', 'WHERE new_chat_request_id IS NOT NULL'):
            self.assertIn(required, sql)
        for forbidden in ('DROP ', 'GRANT ', 'DELETE ', 'TRUNCATE ', 'REFERENCES ', 'UPDATE public.'):
            self.assertNotIn(forbidden, sql)
