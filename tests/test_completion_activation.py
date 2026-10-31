"""Explicit staged RPC activation; fake providers and database only."""
import os
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import test_security as fixture
from test_themes import load_test_app

class CompletionActivationTests(unittest.TestCase):
    setUpClass = classmethod(fixture.SecurityRouteTests.setUpClass.__func__)
    post = fixture.SecurityRouteTests.post

    def setUp(self):
        fixture.SecurityRouteTests.setUp(self)
        self.app.config['AI_COMPLETION_RPC'] = 'complete_ai_prompt_with_model'
        self.chat = Mock()
        self.chat.send_message.return_value = SimpleNamespace(text='safe reply', model_version='test', usage_metadata=None)

    def send(self, **extra):
        with patch.object(self.module, 'create_conversation_chat', return_value=self.chat):
            return self.post('/', dict(conversation_id=1, prompt='valid owned prompt', **extra))

    def test_default_keeps_legacy_signature(self):
        response = self.send()
        self.assertEqual(response.status_code, 200)
        name, params = self.db.rpc_calls[-1]
        self.assertEqual(name, 'complete_ai_prompt_with_model')
        self.assertNotIn('p_user_id', params)

    def test_v2_uses_session_identity_and_preserves_metadata(self):
        self.app.config['AI_COMPLETION_RPC'] = 'complete_ai_prompt_with_model_v2'
        self.assertEqual(self.send(user_id='2',p_user_id='2',rpc_name='evil').status_code,200)
        name, params = self.db.rpc_calls[-1]
        self.assertEqual(name,'complete_ai_prompt_with_model_v2')
        self.assertEqual(params['p_user_id'],1)
        self.assertEqual(params['p_conversation_id'],1)
        self.assertEqual(params['p_reply'],'safe reply')
        self.assertEqual(params['p_model_version'],'test')
        self.assertEqual(params['p_model_id'],'gemini-3.6-flash')
        self.assertEqual(params['p_model_attempts'][0]['result'],'success')

    def test_v2_foreign_chat_never_reaches_rpc(self):
        self.app.config['AI_COMPLETION_RPC'] = 'complete_ai_prompt_with_model_v2'
        with patch.object(self.module,'create_conversation_chat') as provider:
            response=self.post('/',{'conversation_id':2,'prompt':'attack','user_id':2})
            self.assertEqual(response.status_code,404); provider.assert_not_called()
        self.assertEqual(self.db.rpc_calls,[])

    def test_v2_false_result_keeps_existing_expired_response(self):
        self.app.config['AI_COMPLETION_RPC'] = 'complete_ai_prompt_with_model_v2'
        self.db.complete=False
        response=self.send()
        self.assertEqual(response.status_code,409)
        self.assertEqual(response.json['error_code'],'request_expired')
        self.assertNotIn('ai_message',response.json)

    def test_missing_v2_fails_safely_without_legacy_fallback(self):
        self.app.config['AI_COMPLETION_RPC'] = 'complete_ai_prompt_with_model_v2'
        with patch.object(self.db,'rpc',side_effect=RuntimeError('PRIVATE missing function details')) as rpc:
            response=self.send()
        self.assertEqual(response.status_code,503)
        self.assertNotIn(b'PRIVATE',response.data)
        self.assertEqual(rpc.call_count,1)
        self.assertEqual(rpc.call_args.args[0],'complete_ai_prompt_with_model_v2')

    def test_invalid_activation_name_rejected_at_startup(self):
        with patch.dict(os.environ,{'AI_COMPLETION_RPC':'arbitrary_function'}):
            with self.assertRaisesRegex(RuntimeError,'AI_COMPLETION_RPC'):
                load_test_app()
