from types import SimpleNamespace
from unittest.mock import Mock, patch
import unittest
import test_security as fixture
from backend.model_fallback import ModelAttemptsFailed

class ReliabilityTests(unittest.TestCase):
    setUpClass=classmethod(fixture.SecurityRouteTests.setUpClass.__func__)
    setUp=fixture.SecurityRouteTests.setUp
    post=fixture.SecurityRouteTests.post
    def send(self): return self.post('/',{'conversation_id':1,'prompt':'test draft'})
    def provider(self):
        chat=Mock();chat.send_message.return_value=SimpleNamespace(text='safe reply',model_version=None,usage_metadata=None)
        return patch.object(self.module,'create_conversation_chat',return_value=chat)
    def test_multiline_form_prompt_is_canonical_before_storage_and_dispatch(self):
        chat=Mock()
        chat.send_message.return_value=SimpleNamespace(text='safe reply',model_version=None,usage_metadata=None)
        with patch.object(self.module,'create_conversation_chat',return_value=chat):
            response=self.post('/',{'conversation_id':1,'prompt':'First\r\nSecond\rThird'})
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.json['user_message'],'First\nSecond\nThird')
        self.assertEqual(self.db.records['messages'][0]['content'],'First\nSecond\nThird')
        chat.send_message.assert_called_once_with('First\nSecond\nThird')
    def test_rpc_commit_then_response_lost_keeps_completed_state(self):
        original=self.db.rpc
        def lost(name,params):
            def execute():
                original(name,params).execute()
                raise TimeoutError('PRIVATE')
            return SimpleNamespace(execute=execute)
        with self.provider(),patch.object(self.db,'rpc',side_effect=lost): response=self.send()
        self.assertEqual(response.status_code,503)
        self.assertEqual(response.json['outcome'],'unknown')
        self.assertFalse(response.json['retry_allowed'])
        self.assertEqual(self.db.records['messages'][0]['status'],'completed')
        self.assertEqual(len(self.db.records['messages']),2)
        self.assertNotIn(b'PRIVATE',response.data)
    def test_timeout_no_repeat_or_cleanup(self):
        chat=Mock();chat.send_message.side_effect=TimeoutError('PRIVATE')
        with patch.object(self.module,'create_conversation_chat',return_value=chat): response=self.send()
        self.assertEqual(response.json['outcome'],'unknown')
        self.assertEqual(chat.send_message.call_count,1)
        self.assertEqual(self.db.rpc_calls,[])
        self.assertEqual(self.db.records['messages'][0]['status'],'pending')
    def test_retry_only_after_confirmed_failure_cleanup(self):
        for cleanup in [True,False]:
            with patch.object(self.module,'run_model_fallback',side_effect=ModelAttemptsFailed(429,[])),patch.object(self.module,'fail_owned_prompt',return_value=cleanup): response=self.send()
            self.assertEqual(response.json['outcome'],'failed' if cleanup else 'unknown')
            self.assertEqual(response.json['retry_allowed'],cleanup)
    def test_database_failure_before_prompt_no_provider(self):
        self.db.before_execute=Mock(side_effect=RuntimeError('PRIVATE'))
        with patch.object(self.module,'create_conversation_chat') as provider:
            response=self.send();provider.assert_not_called()
        self.assertEqual(response.status_code,500)
        self.assertNotIn(b'PRIVATE',response.data)
        self.assertEqual(self.db.records['messages'],[])
    def test_success_and_expired_contract(self):
        with self.provider(): response=self.send()
        self.assertEqual(response.json['outcome'],'saved')
        self.db.complete=False
        with self.provider(): response=self.send()
        self.assertEqual(response.status_code,409)
        self.assertEqual(response.json['outcome'],'unknown')
    def test_cleanup_failure_best_effort(self):
        self.db.before_execute=Mock(side_effect=RuntimeError('PRIVATE'))
        self.assertFalse(self.module.fail_owned_prompt(1,1,1))

    def test_known_failure_records_failed_prompt(self):
        with patch.object(self.module,'run_model_fallback',side_effect=ModelAttemptsFailed(403,[])):
            response=self.send()
        self.assertEqual(response.status_code,403)
        self.assertEqual(response.json['outcome'],'failed')
        self.assertTrue(response.json['retry_allowed'])
        self.assertEqual(self.db.records['messages'][0]['status'],'failed')
    def test_cleanup_database_failure_preserves_unknown_outcome(self):
        def fail_updates(query):
            if query.name=='messages' and query.updates: raise RuntimeError('PRIVATE')
        self.db.before_execute=fail_updates
        with patch.object(self.module,'run_model_fallback',side_effect=ModelAttemptsFailed(503,[])):
            response=self.send()
        self.assertEqual(response.status_code,503)
        self.assertEqual(response.json['outcome'],'unknown')
        self.assertEqual(self.db.records['messages'][0]['status'],'pending')
        self.assertNotIn(b'PRIVATE',response.data)
