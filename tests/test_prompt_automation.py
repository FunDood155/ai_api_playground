"""Tools settings ownership, CSRF, missing schema and conservative retry evidence."""
from copy import deepcopy
from unittest import TestCase
from unittest.mock import patch, Mock
from support import routing_fields
from types import SimpleNamespace
from backend.prompt_automation import default_tools, validate_tools, transient_repeat_failure
from backend.model_fallback import ModelAttemptsFailed
from support import load_test_app
from test_security import SecurityDatabase


class ToolsTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module=load_test_app()

    def setUp(self):
        self.db=SecurityDatabase();self.module.supabase=self.db
        self.db.records['conversations']=[dict(id=i,user_id=i,title='Chat',created_at='2026-11-14T10:00:00Z',model_id='gemini-3.6-flash',fallback_mode='off',fallback_models=[],prompt_tools=default_tools()) for i in (1,2)]
        self.db.records['tarvx_global_prompt_tools'] = []
        self.user=self.module.app.test_client()
        with self.user.session_transaction() as s:s.update(user_id=1,username='Account 1',dashboard_csrf='test-token')

    def post(self,body=None,cid=1,token='test-token'):
        return self.user.post(f'/conversation/{cid}/tools',json=default_tools() if body is None else body,headers={'X-CSRF-Token':token})

    def test_global_and_chat_settings_are_independent(self):
        self.db.records['conversations'].append(dict(self.db.records['conversations'][0], id=3))
        url = '/account/prompt-tools'
        headers = {'X-CSRF-Token': 'test-token'}
        global_settings = {
            'quick_prompts': [{'label': str(i), 'prompt': 'Global'} for i in range(5)],
            'auto_repeat': {'prompt': 'Global repeat', 'count': 15, 'retry_once': True},
        }
        local_settings = {
            'quick_prompts': [{'label': str(i), 'prompt': 'This chat'} for i in range(5)],
            'auto_repeat': {'prompt': 'Local repeat', 'count': 3, 'retry_once': False},
        }
        self.assertEqual(self.post(local_settings).status_code, 200)
        original = deepcopy(self.db.records['conversations'])
        self.assertEqual(self.user.get(url).json['settings'], default_tools())
        self.assertEqual(self.db.records['tarvx_global_prompt_tools'], [])
        self.assertEqual(self.user.post(url, json=global_settings, headers=headers).json['settings'], global_settings)
        self.assertEqual(self.user.get(url).json['settings'], global_settings)
        self.assertEqual(self.db.records['conversations'], original)
        self.assertEqual(self.user.get('/conversation/3/tools').json['settings'], default_tools())
        self.assertEqual(self.user.post(url, json=dict(global_settings, user_id=2), headers=headers).status_code, 400)

        second = self.module.app.test_client()
        with second.session_transaction() as account:
            account.update(user_id=2, dashboard_csrf='second')
        self.assertEqual(second.get(url).json['settings'], default_tools())
        saved = second.post(url, json=local_settings, headers={'X-CSRF-Token': 'second'})
        self.assertEqual(saved.json['settings'], local_settings)
        self.assertEqual(second.get('/conversation/1/tools').status_code, 404)
        self.assertEqual(self.user.get(url).json['settings'], global_settings)

        local_settings['auto_repeat'] = default_tools()['auto_repeat']
        self.assertEqual(self.post(local_settings).json['settings'], local_settings)
        global_settings['quick_prompts'].pop()
        global_settings['quick_prompts'][0]['label'] = 'Edited'
        self.assertEqual(self.user.post(url, json=global_settings, headers=headers).json['settings'], global_settings)
        self.assertEqual(self.user.get('/conversation/1/tools').json['settings'], local_settings)
        self.assertEqual(second.get(url).json['settings']['quick_prompts'][0]['label'], '0')

    def test_global_auth_missing_schema_and_unconfirmed_write(self):
        url = '/account/prompt-tools'
        headers = {'X-CSRF-Token': 'test-token'}
        anon = self.module.app.test_client()
        self.assertEqual(anon.get(url).status_code, 401)
        self.assertEqual(anon.post(url).status_code, 401)
        self.assertEqual(self.user.post(url, json=default_tools()).status_code, 403)
        self.assertEqual(self.db.queries, [])
        del self.db.records['tarvx_global_prompt_tools']
        for response in (
            self.user.get(url),
            self.user.post(url, json=default_tools(), headers=headers),
        ):
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.headers['Cache-Control'], 'private, no-store')
        self.assertEqual(self.user.get('/conversation/1/tools').status_code, 200)

        saved = default_tools()
        saved['auto_repeat']['prompt'] = 'Confirmed only on the next read'
        self.db.records['tarvx_global_prompt_tools'] = [{'user_id': 1, 'prompt_tools': default_tools()}]

        def lose_write_response(query):
            if query.name == 'tarvx_global_prompt_tools' and query.updates:
                self.db.records['tarvx_global_prompt_tools'][0]['prompt_tools'] = deepcopy(query.updates['prompt_tools'])
                raise RuntimeError('synthetic private diagnostics')

        self.db.before_execute = lose_write_response
        response = self.user.post(url, json=saved, headers=headers)
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('settings', response.json)
        self.assertNotIn('diagnostics', response.get_data(as_text=True))
        self.assertEqual(self.user.get(url).json['settings'], saved)

    def test_crud_empty_five_and_reload(self):
        self.assertEqual(self.user.get('/conversation/1/tools').json['settings'],default_tools())
        body=default_tools();body['quick_prompts']=[dict(label=v,prompt='Option '+v) for v in 'ABCD']+[dict(label='Next',prompt='Next')]
        body['auto_repeat']=dict(prompt='Continue',count=15,retry_once=True)
        other=deepcopy(self.db.records['conversations'][1])
        self.assertEqual(self.post(body).json['settings'],body)
        self.assertEqual(self.user.get('/conversation/1/tools').json['settings'],body)
        body['quick_prompts'][0]=dict(label='Changed',prompt='Edited');body['quick_prompts'].pop()
        self.assertEqual(self.post(body).json['settings'],body)
        self.assertEqual(self.post().json['settings'],default_tools())
        self.assertEqual(self.db.records['conversations'][1],other)
        self.assertTrue(all(q.name=='conversations' for q in self.db.queries))

    def test_auth_csrf_and_foreign_ids(self):
        before=deepcopy(self.db.records)
        for method in ('get','post'):
            self.assertEqual(getattr(self.module.app.test_client(),method)('/conversation/1/tools').status_code,401)
        for token in ('','wrong','☃','x'*129):self.assertEqual(self.post(token=token).status_code,403)
        self.assertEqual(self.db.queries,[])
        for cid in (2,999,0,9223372036854775808):
            self.assertEqual(self.user.get(f'/conversation/{cid}/tools').status_code,404)
            self.assertEqual(self.post(cid=cid).status_code,404)
        self.assertEqual(self.db.records,before)
        self.assertNotIn('Option',self.user.get('/conversation/2/tools').get_data(as_text=True))

    def test_validation_counts_types_keys_and_text(self):
        bodies=[[],{},dict(default_tools(),user_id=2)]
        for quick in ([dict(label='x',prompt='x')]*6,{},[{}],[dict(label='',prompt='x')],[dict(label=' '*2,prompt='x')],
                      [dict(label='a'*41,prompt='x')],[dict(label='x',prompt='')],[dict(label='x',prompt='x'*32001)],
                      [dict(label='x',prompt='😀'*16001)],[dict(label='x\x00',prompt='x')],[dict(label='x',prompt='\ud800')]):
            body=default_tools();body['quick_prompts']=quick;bodies.append(body)
        for key,values in [('count',[0,16,True,1.5,'2',None]),('retry_once',[0,'yes',None]),('prompt',[None,[],False,'  ','bad\x00text','x'*32001])]:
            for value in values:
                body=default_tools();body['auto_repeat'][key]=value;bodies.append(body)
        before=deepcopy(self.db.records)
        for body in bodies:
            with self.subTest(body=str(body)[:120]):self.assertEqual(self.post(body).status_code,400)
        self.assertEqual(self.db.records,before)
        body=default_tools();body['quick_prompts']=[dict(label='A',prompt='😀'*16000)]
        self.assertEqual(self.post(body).status_code,200)
        self.assertEqual(self.user.post('/conversation/1/tools',data='x'*262145,content_type='application/json',headers={'X-CSRF-Token':'test-token'}).status_code,413)

    def test_missing_migration_and_corrupt_settings_fail_closed(self):
        self.db.records['conversations'][0].pop('prompt_tools')
        self.assertEqual(self.user.get('/conversation/1/tools').status_code,503)
        self.assertEqual(self.user.get('/?conversation_id=1').status_code,200)
        self.db.records['conversations'][0]['prompt_tools']={'bad':'private'}
        response=self.user.get('/conversation/1/tools');self.assertEqual(response.status_code,503);self.assertNotIn('private',response.get_data(as_text=True))
        self.db.before_execute=Mock(side_effect=RuntimeError('secret SQL'))
        response=self.post();self.assertEqual(response.status_code,503);self.assertNotIn('secret',response.get_data(as_text=True))

    def test_missing_column_write_returns_setup_error_without_changing_records(self):
        from postgrest.exceptions import APIError
        before=deepcopy(self.db.records)
        def missing_column(query):
            if query.updates and 'prompt_tools' in query.updates:
                raise APIError({'code':'PGRST204','message':'Synthetic missing prompt_tools column'})
        self.db.before_execute=missing_column
        response=self.post();self.assertEqual(response.status_code,503)
        self.assertIn('manual Tools migration',response.json['error'])
        self.assertEqual(self.db.records,before)

    def test_cache_and_lost_ownership_before_update(self):
        self.assertIn('no-store',self.user.get('/conversation/1/tools').headers['Cache-Control'])
        def transfer(query):
            if query.updates:self.db.records['conversations'][0]['user_id']=2
        self.db.before_execute=transfer
        self.assertEqual(self.post().status_code,404)

    def test_only_explicit_all_503_is_safe(self):
        for codes,reason,expected in [([503],'api_error',True),([503,503],'api_error',True),([429,503],'api_error',False),
            ([504],'api_error',False),([500],'api_error',False),([502],'api_error',False),([403],'api_error',False),
            ([404],'api_error',False),([None],'no_text',False),([],'api_error',False)]:
            error=ModelAttemptsFailed(503,[dict(result='error',status_code=c) for c in codes],reason)
            self.assertEqual(transient_repeat_failure(error),expected)

    def test_chat_failure_metadata_requires_confirmed_failure_cleanup(self):
        provider=Mock();provider.send_message.side_effect=SimpleAPIError(503)
        with patch.object(self.module,'create_conversation_chat',return_value=provider):
            response=self.user.post('/',data=dict(**routing_fields(self.module),conversation_id='1',prompt='Next',csrf_token='test-token'))
            self.assertEqual(response.json['outcome'],'failed');self.assertIs(response.json['auto_retry_safe'],True)
        with patch.object(self.module,'create_conversation_chat',return_value=provider),patch.object(self.module,'fail_owned_prompt',return_value=False):
            response=self.user.post('/',data=dict(**routing_fields(self.module),conversation_id='1',prompt='Next',csrf_token='test-token'))
            self.assertEqual(response.json['outcome'],'unknown');self.assertNotIn('auto_retry_safe',response.json)


class SimpleAPIError(Exception):
    def __init__(self,code):self.code=code
