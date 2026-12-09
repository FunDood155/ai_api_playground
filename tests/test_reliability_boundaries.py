"""Real route/fake-database boundaries missing from the Phase 3 smoke report."""
from copy import deepcopy
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import test_security as fixture
from backend.model_fallback import ModelAttemptsFailed


class FailureBoundaryTests(unittest.TestCase):
    setUpClass = classmethod(fixture.SecurityRouteTests.setUpClass.__func__)
    setUp = fixture.SecurityRouteTests.setUp
    post = fixture.SecurityRouteTests.post

    def send(self):
        return self.post('/', {'conversation_id':1, 'prompt':'Synthetic boundary prompt'})

    def test_pre_admission_failure_is_explicit_and_same_chat_can_send(self):
        from uuid import uuid4
        dispatch=str(uuid4())
        before=deepcopy(self.db.records)
        with patch.object(self.module.workspace_service,'context',side_effect=RuntimeError('PRIVATE context')), \
             patch.object(self.module,'create_conversation_chat') as provider:
            response=self.post('/',dict(conversation_id=1,prompt='Aurora question',chat_dispatch_id=dispatch))
            provider.assert_not_called()
        self.assertEqual(response.status_code,500)
        self.assertEqual(response.json['outcome'],'rejected')
        self.assertEqual(response.json['error_code'],'pre_dispatch_rejected')
        self.assertFalse(response.json['retry_allowed'])
        self.assertNotIn(b'PRIVATE',response.data)
        self.assertEqual(before,self.db.records)
        chat=Mock()
        chat.send_message.return_value=SimpleNamespace(text='Verified answer',model_version=None,usage_metadata=None)
        with patch.object(self.module,'create_conversation_chat',return_value=chat):
            success=self.post('/',dict(conversation_id=1,prompt='Aurora question',chat_dispatch_id=str(uuid4())))
        self.assertEqual(success.status_code,200,success.json)
        self.assertEqual(success.json['outcome'],'saved')
        chat.send_message.assert_called_once()

    def test_prompt_insert_fails_before_storage_no_generation(self):
        def fail(query):
            if query.name == 'messages' and query.inserts:
                raise RuntimeError('synthetic private detail')
        self.db.before_execute = fail
        with patch.object(self.module, 'create_conversation_chat') as provider:
            response = self.send()
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json["outcome"], "unknown")
        self.assertFalse(response.json["retry_allowed"])
        self.assertEqual(self.db.records['messages'], [])
        provider.assert_not_called()
        self.assertNotIn(b'synthetic private detail', response.data)

    def test_insert_commits_then_response_lost_preserves_pending_no_generation(self):
        from test_security import SecurityQuery
        original = SecurityQuery.execute
        def lost(query):
            result = original(query)
            if query.name == 'messages' and query.inserts:
                raise TimeoutError('synthetic private detail')
            return result
        with patch.object(SecurityQuery, 'execute', lost), patch.object(self.module, 'create_conversation_chat') as provider:
            response = self.send()
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json["outcome"], "unknown")
        self.assertFalse(response.json["retry_allowed"])
        self.assertEqual(len(self.db.records['messages']), 1)
        self.assertEqual(self.db.records['messages'][0]['status'], 'pending')
        provider.assert_not_called()
        self.assertEqual(self.db.rpc_calls, [])

    def test_duplicate_dispatch_is_unknown_not_rejected(self):
        from postgrest.exceptions import APIError
        from uuid import uuid4
        dispatch=str(uuid4())
        def duplicate(query):
            if query.name=='messages' and query.inserts:
                raise APIError({'code':'23505','message':'duplicate key violates tarvx_chat_dispatch_once'})
        self.db.before_execute=duplicate
        with patch.object(self.module,'create_conversation_chat') as provider:
            result=self.post('/',dict(conversation_id=1,prompt='Exact submitted request',chat_dispatch_id=dispatch))
            provider.assert_not_called()
        self.assertEqual(result.status_code,409)
        self.assertEqual(result.json['outcome'],'unknown')
        self.assertFalse(result.json['retry_allowed'])

    def test_rpc_fails_before_execution_leaves_outcome_unknown(self):
        chat = Mock()
        chat.send_message.return_value = SimpleNamespace(text='Synthetic reply',model_version=None,usage_metadata=None)
        with patch.object(self.module, 'create_conversation_chat', return_value=chat), \
             patch.object(self.db, 'rpc', side_effect=TimeoutError('synthetic private detail')):
            response = self.send()
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json['outcome'], 'unknown')
        self.assertFalse(response.json['retry_allowed'])
        self.assertEqual(self.db.records['messages'][0]['status'], 'pending')
        self.assertEqual(chat.send_message.call_count, 1)

    def test_auth_and_no_text_failures_confirm_state_without_retrying_provider(self):
        for code, reason in [(400,'api_error'), (401,'api_error'), (403,'api_error'), (502,'no_text')]:
            with self.subTest(code=code):
                # Independent fake state for every response contract.
                self.setUp()
                with patch.object(self.module, 'run_model_fallback', side_effect=ModelAttemptsFailed(code, [], reason)) as invoke:
                    response = self.send()
                invoke.assert_called_once()
                self.assertEqual(response.json['outcome'], 'failed')
                self.assertTrue(response.json['retry_allowed'])
                self.assertEqual(self.db.records['messages'][0]['status'], 'failed')
                self.assertEqual(self.db.rpc_calls, [])

    def test_unknown_cleanup_does_not_change_another_accounts_message(self):
        other = dict(id=99,conversation_id=2,role='user',status='pending',content='Synthetic B')
        self.db.records['messages'] = [other]
        before = deepcopy(other)
        self.assertFalse(self.module.fail_owned_prompt(99,2,1))
        self.assertFalse(self.module.fail_owned_prompt(99,1,1))
        self.assertEqual(self.db.records['messages'][0], before)
