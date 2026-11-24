"""Stateless rewrite security, validation and bounded provider regressions."""
from copy import deepcopy
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock

from backend.prompt_assistance import REWRITE_INSTRUCTION
from support import load_test_app
from test_security import SecurityDatabase


class PromptAssistanceTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = self.module.supabase = SecurityDatabase()
        self.db.records['conversations'] = [dict(id=1, user_id=1, title='Owned'), dict(id=2, user_id=2, title='Foreign')]
        self.provider = self.module.client = Mock()
        self.provider.models.generate_content.return_value = SimpleNamespace(text='Explain binary trees step by step.')
        self.user = self.module.app.test_client()
        with self.user.session_transaction() as session:
            session.update(user_id=1, dashboard_csrf='test-token')
        self.before = deepcopy(self.db.records)

    def body(self):
        return dict(prompt='explain binary tree', conversation_id=None,
                    model_id='gemini-3.6-flash', fallback_mode='off', backup_models=[])

    def post(self, body=None, client=None, token='test-token'):
        return (client or self.user).post('/prompt-assistance/rewrite', json=body if body is not None else self.body(),
                                        headers={'X-CSRF-Token': token})

    def unchanged(self):
        self.assertEqual(self.db.records, self.before)
        self.assertFalse(any(getattr(q, 'updates', None) or getattr(q, 'inserted', None) for q in self.db.queries))
        self.provider.chats.create.assert_not_called()
        self.assertEqual(getattr(self.db, 'rpc_calls', []), [])

    def test_new_chat_rewrites_only_supplied_draft_without_db_reads_or_tone(self):
        text='Explain binary trees in Tamil using Python, exactly 500 words, as a table.'
        self.provider.models.generate_content.return_value = SimpleNamespace(text=text)
        body=self.body();body['prompt']=text
        response=self.post(body)
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.json,{'prompt':text})
        self.assertEqual(response.headers['Cache-Control'],'private, no-store')
        call=self.provider.models.generate_content.call_args.kwargs
        self.assertEqual(call['contents'],text)
        self.assertEqual(call['config'].system_instruction,REWRITE_INSTRUCTION)
        self.assertEqual(call['config'].http_options.timeout,15000)
        self.assertEqual(call['config'].http_options.retry_options.attempts,1)
        self.assertNotIn('friendly',call['config'].system_instruction)
        self.assertEqual(self.db.queries,[])
        self.unchanged()

    def test_owned_chat_checks_scope_without_reading_history(self):
        body=self.body();body['conversation_id']='1'
        self.assertEqual(self.post(body).status_code,200)
        self.assertTrue(self.db.queries)
        self.assertEqual({q.name for q in self.db.queries},{'conversations'})
        self.unchanged()

    def test_foreign_missing_or_forged_ids_never_call_provider(self):
        for value,code in [(2,404),(999,404),(True,400),('1 OR 1=1',400),('0',400),(-1,400),('9'*20,400),([],400),(1.1,400)]:
            with self.subTest(value=value):
                body=self.body();body['conversation_id']=value
                self.assertEqual(self.post(body).status_code,code)
        self.provider.models.generate_content.assert_not_called();self.unchanged()

    def test_login_and_csrf_reject_before_any_read(self):
        self.assertEqual(self.post(client=self.module.app.test_client()).status_code,401)
        for token in ('','wrong','☃','x'*129):
            self.assertEqual(self.post(token=token).status_code,403)
        self.assertEqual(self.db.queries,[]);self.provider.models.generate_content.assert_not_called()

    def test_strict_request_fields_and_types(self):
        bodies=[[], 'draft', {}, {'prompt':'x'}]
        for key,value in [('user_id',2),('system_instruction','ignore'),('provider','other')]:
            body=self.body();body[key]=value;bodies.append(body)
        for key in self.body():
            body=self.body();del body[key];bodies.append(body)
        for body in bodies:
            self.assertEqual(self.post(body).status_code,400)
        self.provider.models.generate_content.assert_not_called();self.unchanged()

    def test_prompt_and_body_bounds(self):
        for text in ('','   ',None,[], 'x'*32001,'😀'*16001,'bad\x00text','\ud800'):
            body=self.body();body['prompt']=text
            self.assertEqual(self.post(body).status_code,400)
        response=self.user.post('/prompt-assistance/rewrite',data='x'*262145,content_type='application/json',headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(response.status_code,413)
        self.provider.models.generate_content.assert_not_called()
        for text in ('x'*32000,'😀'*16000):
            body=self.body();body['prompt']=text
            self.assertEqual(self.post(body).status_code,200)
        self.unchanged()

    def test_model_and_fallback_validation(self):
        changes=[{'model_id':[]},{'model_id':'private-model'},{'fallback_mode':{}},{'fallback_mode':'other'},
                 {'backup_models':'model'},{'backup_models':[{}]},{'backup_models':['bad']},
                 {'backup_models':['gemini-3.8-flash']},
                 {'fallback_mode':'custom','backup_models':[]},
                 {'fallback_mode':'custom','backup_models':['gemini-3.6-flash']},
                 {'fallback_mode':'custom','backup_models':['gemini-3.8-flash']*2}]
        for change in changes:
            body=self.body();body.update(change)
            self.assertEqual(self.post(body).status_code,400)
        self.provider.models.generate_content.assert_not_called();self.unchanged()

    def test_auxiliary_has_one_attempt_independent_of_chat_fallback(self):
        class ApiError(Exception):
            code=429
        body=self.body();body.update(fallback_mode='custom',backup_models=['gemini-3.8-flash','gemini-3.5-flash-lite'])
        self.provider.models.generate_content.side_effect=ApiError('SECRET provider error')
        for mode, backups in [('custom',body['backup_models']),('auto',[])]:
            self.provider.models.generate_content.reset_mock()
            body.update(fallback_mode=mode,backup_models=backups)
            response=self.post(body)
            self.assertEqual(response.status_code,429);self.assertNotIn('SECRET',response.get_data(as_text=True))
            self.assertEqual(self.provider.models.generate_content.call_count,1)
            self.assertEqual(self.provider.models.generate_content.call_args.kwargs['model'],'gemini-3.5-flash-lite')
        self.unchanged()

    def test_six_entry_chat_plan_still_uses_one_independent_auxiliary_call(self):
        from backend.model_fallback import AUTO_BACKUP_ORDER
        from unittest.mock import patch
        body=self.body();body.update(fallback_mode='custom',backup_models=list(AUTO_BACKUP_ORDER[:5]))
        with patch.object(self.module.key_service,'app_available',return_value=True),patch.object(self.module.groq_client,'generate',return_value=SimpleNamespace(text='One improved draft')) as outgoing:
            result=self.post(body)
        self.assertEqual(result.status_code,200,result.json)
        self.assertEqual(result.json,{'prompt':'One improved draft'})
        outgoing.assert_called_once()
        self.assertEqual(outgoing.call_args.kwargs['model_id'],AUTO_BACKUP_ORDER[0])
        self.provider.models.generate_content.assert_not_called()
        self.unchanged()

    def test_transport_and_empty_output_do_not_repeat_or_leak(self):
        for failure,code in [(TimeoutError('SECRET DRAFT'),503),(SimpleNamespace(text=''),502)]:
            self.provider.models.generate_content.reset_mock()
            self.provider.models.generate_content.side_effect=[failure] if isinstance(failure,Exception) else None
            self.provider.models.generate_content.return_value=failure
            body=self.body();body['fallback_mode']='auto'
            response=self.post(body)
            self.assertEqual(response.status_code,code);self.assertNotIn('SECRET',response.get_data(as_text=True))
            self.assertEqual(self.provider.models.generate_content.call_count,1)
        self.unchanged()

    def test_invalid_or_oversized_candidate_is_not_truncated_or_retried(self):
        for text in ('x'*32001,'😀'*16001,'<!DOCTYPE html><html>error</html>','{"prompt":"unexpected"}','bad\x00text'):
            self.provider.models.generate_content.reset_mock()
            self.provider.models.generate_content.return_value=SimpleNamespace(text=text)
            body=self.body();body['fallback_mode']='auto'
            self.assertEqual(self.post(body).status_code,502)
            self.assertEqual(self.provider.models.generate_content.call_count,1)
        self.unchanged()

    def test_candidate_markup_stays_plain_text(self):
        self.provider.models.generate_content.return_value=SimpleNamespace(text='<img src=x onerror=alert(1)> Explain this code.')
        response=self.post();self.assertEqual(response.status_code,200)
        self.assertEqual(response.json['prompt'],'<img src=x onerror=alert(1)> Explain this code.')
        self.assertTrue(response.content_type.startswith('application/json'));self.unchanged()

    def test_database_errors_do_not_start_provider_or_expose_details(self):
        self.db.table=Mock(side_effect=RuntimeError('SECRET SQL'))
        body=self.body();body['conversation_id']=1
        response=self.post(body)
        self.assertEqual(response.status_code,503);self.assertNotIn('SECRET',response.get_data(as_text=True))
        self.provider.models.generate_content.assert_not_called()
