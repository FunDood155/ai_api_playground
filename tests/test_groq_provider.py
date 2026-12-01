from support import routing_fields
"""Groq boundary tests with synthetic keys/transports; no live services or .env."""
import io
import json
from copy import deepcopy
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError
from uuid import uuid4
from backend.groq_provider import GroqProvider, GroqHTTPError, GroqUnknownOutcome, NoRedirects, API_MODEL, ENDPOINT
from backend.model_fallback import (MODEL_CATALOG, GROQ_MODEL, GROQ_API_MODELS, DEFAULT_GEMINI_MODEL, AUTO_BACKUP_ORDER,
    resolve_model_attempts, normalize_backup_models, run_model_fallback)
from backend.conversation_history import load_groq_history
from support import load_test_app, routing_fields
from test_authorization import IsolationDatabase
from exchange_fixture import ExchangeDatabase


def response_body(**overrides):
    return dict(model=API_MODEL,choices=[dict(finish_reason='stop',message=dict(role='assistant',content='Safe final text',reasoning='PRIVATE TRACE'))],
                usage=dict(prompt_tokens=3,completion_tokens=5,total_tokens=8),**overrides)


class GroqAdapterTests(TestCase):
    def setup_transport(self,data):
        response=Mock();response.status=200;response.read.return_value=json.dumps(data).encode()
        response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
        opener=Mock();opener.open.return_value=response
        return opener

    def test_fixed_single_request_correct_roles_tone_no_reasoning_and_scalar_usage(self):
        opener=self.setup_transport(response_body())
        with patch('backend.groq_provider.build_opener',return_value=opener):
            result=GroqProvider('offline-groq-test-key').generate([{'role':'user','content':'Past'},{'role':'assistant','content':'Reply'}],'Next','Friendly tone')
        self.assertEqual(opener.open.call_count,1)
        req=opener.open.call_args.args[0];data=json.loads(req.data)
        self.assertEqual(req.full_url,ENDPOINT);self.assertEqual(opener.open.call_args.kwargs['timeout'],90)
        self.assertEqual(req.get_method(),'POST')
        self.assertEqual(dict(req.header_items()),{
            'Authorization':'Bearer offline-groq-test-key',
            'Content-type':'application/json', 'User-agent':'TARVX/1.0'})
        self.assertEqual(data['model'],API_MODEL);self.assertIs(data['stream'],False);self.assertIs(data['include_reasoning'],False)
        self.assertEqual([m['role'] for m in data['messages']],['system','user','assistant','user'])
        self.assertEqual(result.text,'Safe final text');self.assertNotIn('PRIVATE',str(result));self.assertNotIn('offline-groq',str(result))
        self.assertEqual(vars(result.usage_metadata),dict(prompt_token_count=3,candidates_token_count=5,total_token_count=8))
        self.assertIsNone(NoRedirects().redirect_request(req,None,307,'redirect',{},'https://untrusted.invalid'))

    def test_all_three_models_use_exact_mapping_and_one_bounded_request(self):
        self.assertEqual(GROQ_API_MODELS,{
            'groq:openai/gpt-oss-20b':'openai/gpt-oss-20b',
            'groq:openai/gpt-oss-120b':'openai/gpt-oss-120b',
            'groq:qwen/qwen3.8-27b':'qwen/qwen3.8-27b'})
        for internal,api in GROQ_API_MODELS.items():
            with self.subTest(model=internal):
                opener=self.setup_transport(dict(response_body(),model=api))
                with patch('backend.groq_provider.build_opener',return_value=opener) as factory:
                    result=GroqProvider('offline-groq-test-key').chat([], 'Tone',model_id=internal).send_message('Prompt')
                self.assertEqual(opener.open.call_count,1);self.assertIsInstance(factory.call_args.args[0],NoRedirects)
                req=opener.open.call_args.args[0];body=json.loads(req.data)
                self.assertEqual(req.full_url,ENDPOINT);self.assertEqual(req.get_method(),'POST')
                self.assertEqual(req.get_header('User-agent'),'TARVX/1.0')
                self.assertEqual(req.get_header('Authorization'),'Bearer offline-groq-test-key')
                self.assertEqual(req.get_header('Content-type'),'application/json')
                self.assertEqual(opener.open.call_args.kwargs['timeout'],90)
                self.assertEqual(body['model'],api);self.assertIs(body['stream'],False)
                if api.startswith('qwen/'):
                    self.assertEqual(body['reasoning_format'],'hidden');self.assertNotIn('include_reasoning',body)
                else:
                    self.assertIs(body['include_reasoning'],False);self.assertNotIn('reasoning_format',body)
                self.assertEqual(result.model_version,api);self.assertEqual(result.text,'Safe final text')
                self.assertNotIn('PRIVATE TRACE',str(result))
                self.assertEqual(body['messages'],[{'role':'system','content':'Tone'},{'role':'user','content':'Prompt'}])

    def test_unsupported_model_never_constructs_transport(self):
        for model in ['openai/gpt-oss-120b','groq:other','groq:qwen/qwen3-32b',None,[],{},'gemini-3.6-flash']:
            with patch('backend.groq_provider.build_opener') as transport:
                with self.assertRaises(ValueError):GroqProvider('offline').generate([],'Prompt',model_id=model)
                with self.assertRaises(ValueError):GroqProvider('offline').chat([],model_id=model)
                transport.assert_not_called()

    def test_all_models_reject_mismatched_response_and_inline_reasoning_without_retry(self):
        for internal,api in GROQ_API_MODELS.items():
            for content,returned in [('Answer','wrong-model'),('<think>PRIVATE</think>Answer',api),
                                     ('<THINK>PRIVATE',api),('PRIVATE</think>Answer',api)]:
                data=response_body();data['model']=returned;data['choices'][0]['message']['content']=content
                opener=self.setup_transport(data)
                with patch('backend.groq_provider.build_opener',return_value=opener):
                    with self.assertRaises(GroqUnknownOutcome):GroqProvider('offline').generate([],'Prompt',model_id=internal)
                self.assertEqual(opener.open.call_count,1)
        self.assertEqual(run_model_fallback(list(GROQ_API_MODELS),lambda model: SimpleNamespace(text="Success"))[1],next(iter(GROQ_API_MODELS)))
        for internal in GROQ_API_MODELS:
            for mode in ['auto','off']:
                self.assertEqual(resolve_model_attempts(internal,mode,list(GROQ_API_MODELS)),([internal]+[m for m in AUTO_BACKUP_ORDER[:6] if m!=internal][:2] if mode=="auto" else [internal]))
            self.assertEqual(resolve_model_attempts(internal,'custom',[mid for mid in GROQ_API_MODELS if mid!=internal]),[internal]+[mid for mid in GROQ_API_MODELS if mid!=internal])

    def test_missing_key_never_opens_transport(self):
        with patch('backend.groq_provider.build_opener') as transport:
            provider=GroqProvider(None);self.assertFalse(provider.configured)
            with self.assertRaises(ValueError):provider.generate([],'hello')
            transport.assert_not_called()

    def test_http_failures_are_one_attempt_and_never_echo_payloads(self):
        for code in [400,401,403,404,429,500,502,503]:
            opener=Mock();opener.open.side_effect=HTTPError(ENDPOINT,code,'PRIVATE KEY OR BODY',{},io.BytesIO(b'SECRET'))
            with patch('backend.groq_provider.build_opener',return_value=opener):
                with self.assertRaises(GroqHTTPError) as caught:GroqProvider('offline-test').generate([],'hello')
            self.assertEqual(caught.exception.code,code);self.assertNotIn('PRIVATE',str(caught.exception));self.assertEqual(opener.open.call_count,1)

    def test_transport_parse_and_unexpected_model_or_role_are_unknown_not_replayed(self):
        for failure in [TimeoutError('PRIVATE'),URLError('PRIVATE'),HTTPError(ENDPOINT,504,'PRIVATE',{},io.BytesIO())]:
            opener=Mock();opener.open.side_effect=failure
            with patch('backend.groq_provider.build_opener',return_value=opener):
                with self.assertRaises(GroqUnknownOutcome) as caught:GroqProvider('offline-test').generate([],'hello')
            self.assertNotIn('PRIVATE',str(caught.exception));self.assertEqual(opener.open.call_count,1)
        cases=[{},[],dict(response_body(),model='other-model'),dict(response_body(),choices=[]),
               dict(response_body(),choices=[{'message':{'role':'user','content':'bad'},'finish_reason':'stop'}])]
        for data in cases:
            opener=self.setup_transport(data)
            with patch('backend.groq_provider.build_opener',return_value=opener):
                with self.assertRaises(GroqUnknownOutcome):GroqProvider('offline-test').generate([],'hello')
            self.assertEqual(opener.open.call_count,1)

    def test_tools_and_empty_text_are_not_saved_and_usage_is_not_invented(self):
        data=response_body();data['choices'][0]['message'].update(content='Tool output',tool_calls=[{'arguments':'PRIVATE'}])
        data['usage']={'prompt_tokens':True,'completion_tokens':-1,'total_tokens':'99'}
        opener=self.setup_transport(data)
        with patch('backend.groq_provider.build_opener',return_value=opener):result=GroqProvider('offline-test').generate([],'hello')
        self.assertEqual(result.text,'');self.assertEqual(vars(result.usage_metadata),{})
        self.assertFalse(hasattr(result,'reasoning'));self.assertFalse(hasattr(result,'tool_calls'))

    def test_groq_catalog_and_explicit_custom_policy(self):
        self.assertEqual([m for m in MODEL_CATALOG if m.startswith('groq:')],list(GROQ_API_MODELS))
        self.assertNotIn('gemini-3.1-flash-lite',MODEL_CATALOG);self.assertEqual(DEFAULT_GEMINI_MODEL,'gemini-3.6-flash')
        self.assertEqual(len(AUTO_BACKUP_ORDER),9);self.assertEqual(set(AUTO_BACKUP_ORDER),set(MODEL_CATALOG))
        for mode in ['auto','off']:self.assertEqual(resolve_model_attempts(GROQ_MODEL,mode,['gemini-3.8-flash']),[GROQ_MODEL]+([m for m in AUTO_BACKUP_ORDER if m!=GROQ_MODEL][:2] if mode=="auto" else []))
        self.assertEqual(resolve_model_attempts(GROQ_MODEL,'custom',['gemini-3.8-flash']),[GROQ_MODEL,'gemini-3.8-flash'])
        for primary,backups in [(DEFAULT_GEMINI_MODEL,[GROQ_MODEL]),(GROQ_MODEL,[DEFAULT_GEMINI_MODEL])]:
            self.assertEqual(normalize_backup_models(primary,backups),backups)
        invoked=Mock()
        with self.assertRaises(ValueError):run_model_fallback([GROQ_MODEL,GROQ_MODEL],invoked)
        invoked.assert_not_called()


class GroqRoutes(TestCase):
    @classmethod
    def setUpClass(cls):cls.module=load_test_app()

    def setUp(self):
        self.db=self.module.supabase=IsolationDatabase()
        self.db.records['conversations']=[dict(id=i,user_id=i,title='Chat',created_at='2026-11-15T00:00:00Z',model_id=DEFAULT_GEMINI_MODEL,fallback_mode='off',fallback_models=[]) for i in (1,2)]
        self.module.client=Mock();self.module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Gemini fake',model_version='fake',usage_metadata=None)
        self.module.groq_client=GroqProvider('offline-groq')
        self.generated=SimpleNamespace(text='Groq fake',model_version=API_MODEL,usage_metadata=SimpleNamespace(total_token_count=5))
        self.db.records['users'][0]['default_model_id']=GROQ_MODEL
        self.user=self.module.app.test_client()
        with self.user.session_transaction() as s:s.update(user_id=1,username='Account 1',dashboard_csrf='test-token')

    def select_model(self, model):
        route=self.module.global_routing.read(1); keys=self.module.key_service.read(1)
        body=dict(primary=model,mode=route['mode'],backups=route['backups'],max_attempts=route['max_attempts'],revision=route['revision'],key_revision=keys.revision)
        try:body['confirmed_models']=keys.order(model,body['mode'],body['backups'],body['max_attempts'])
        except ValueError:body['confirmed_models']=[]
        return self.user.post('/models/settings',json=body,headers={'X-CSRF-Token':'test-token'})

    def post(self,url='/',data=None):
        data=dict(data or {})
        if url=='/':
            # Set up this provider scenario through the account fixture, never a conversation override.
            model=data.get('model_id',GROQ_MODEL)
            if model in MODEL_CATALOG and 'backup_models' not in data:
                self.module.supabase.records['users'][0]['default_model_id']=model
            data.pop('fallback_mode',None)
            data={**routing_fields(self.module),**data}
        return self.user.post(url,data={'csrf_token':'test-token',**data})
    def send(self,cid='1',**extra):return self.post(data=dict(conversation_id=cid,prompt='Hello provider',model_id=GROQ_MODEL,**extra))

    def test_missing_key_rejects_before_conversation_or_pending_insert_and_gemini_still_works(self):
        self.module.groq_client=GroqProvider(None);before=deepcopy(self.db.records)
        for cid in ('1',''):
            response=self.send(cid);self.assertEqual(response.status_code,409);self.assertEqual(response.json['outcome'],'rejected')
        self.assertEqual(self.db.records,before)
        self.assertEqual(self.select_model(GROQ_MODEL).status_code,409)
        self.assertEqual(self.post(data=dict(conversation_id='1',prompt='Gemini works',model_id=DEFAULT_GEMINI_MODEL)).status_code,200)

    def test_groq_new_and_owned_send_single_attempt_attribution_usage_and_no_gemini(self):
        with patch.object(self.module.groq_client,'generate',return_value=self.generated) as generated:
            for cid in ('1',''):
                response=self.send(cid,fallback_mode='off');self.assertEqual(response.status_code,200,response.json)
                self.assertEqual(response.json['model_used'],GROQ_MODEL);self.assertEqual(response.json['attempt_count'],1)
                self.assertFalse(response.json['fallback_used']);self.assertEqual(self.db.rpc_calls[-1][1]['p_model_id'],GROQ_MODEL)
            self.assertEqual(generated.call_count,2)
        self.module.client.chats.create.assert_not_called()
        self.assertEqual(self.db.rpc_calls[-1][1]['p_model_usage']['total_token_count'],5)

    def test_switching_preserves_gemini_settings_and_never_changes_past_metadata(self):
        self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=['gemini-3.8-flash','gemini-3.5-flash-lite'])
        before=deepcopy(self.db.records['messages'])
        self.assertEqual(self.select_model(GROQ_MODEL).status_code,200)
        self.assertEqual(self.db.records['users'][0]['default_fallback_models'],['gemini-3.8-flash','gemini-3.5-flash-lite'])
        self.assertEqual(self.post('/conversation/1/fallback',{'fallback_mode':'custom','backup_models':GROQ_MODEL}).status_code,409)
        self.assertEqual(self.select_model(DEFAULT_GEMINI_MODEL).status_code,200)
        self.assertEqual(self.db.records['users'][0]['default_fallback_mode'],'custom');self.assertEqual(self.db.records['messages'],before)
        self.assertEqual(self.post('/conversation/2/model',{'model_id':GROQ_MODEL}).status_code,404)

    def test_new_groq_custom_requires_explicit_order_review_before_insert(self):
        before=deepcopy(self.db.records)
        self.assertEqual(self.send('',fallback_mode='custom',backup_models=DEFAULT_GEMINI_MODEL).status_code,409)
        self.assertEqual(self.db.records,before)

    def test_ownership_auth_and_csrf_stop_before_groq_calls(self):
        with patch.object(self.module.groq_client,'generate') as generate:
            self.assertEqual(self.send('2').status_code,404)
            self.assertEqual(self.module.app.test_client().post('/',data={'model_id':GROQ_MODEL,'prompt':'x'}).status_code,401)
            self.assertEqual(self.user.post('/',data={'model_id':GROQ_MODEL,'prompt':'x'}).status_code,403)
            generate.assert_not_called()

    def test_provider_rejections_failed_transport_and_db_ack_unknown_no_fallback(self):
        for code in [401,403,404,429,500,503]:
            self.db.records['messages']=[]
            with patch.object(self.module.groq_client,'generate',side_effect=GroqHTTPError(code)) as generate:
                response=self.send();self.assertEqual(response.json['outcome'],'failed');self.assertFalse(response.json['auto_retry_safe']);self.assertEqual(generate.call_count,1)
                self.assertEqual(self.db.records['messages'][-1]['status'],'failed')
        self.db.records['messages']=[]
        with patch.object(self.module.groq_client,'generate',side_effect=GroqUnknownOutcome('No details')):
            response=self.send();self.assertEqual(response.json['outcome'],'unknown');self.assertFalse(response.json['retry_allowed']);self.assertEqual(self.db.records['messages'][-1]['status'],'pending')
        self.db.records['messages']=[];self.db.complete=False
        with patch.object(self.module.groq_client,'generate',return_value=self.generated):self.assertEqual(self.send().json['outcome'],'unknown')
        self.module.client.chats.create.assert_not_called()

    def test_rewrite_uses_eligible_provider_while_regeneration_needs_lifetime_activation(self):
        self.db.records['users'][0]['default_model_id']=GROQ_MODEL
        with patch.object(self.module.groq_client,'generate',return_value=SimpleNamespace(text='Improved draft')) as auxiliary:
            response=self.user.post('/prompt-assistance/rewrite',json=dict(prompt='Rewrite',conversation_id='1',model_id=GROQ_MODEL,fallback_mode='off',backup_models=[]),headers={'X-CSRF-Token':'test-token'})
            self.assertEqual(response.status_code,200);auxiliary.assert_called_once()
        self.module.client.models.generate_content.assert_not_called()
        for suffix,payload in [('',{'answer_id':2}),('/edit',{'prompt_id':1,'prompt':'Changed'})]:
            response=self.user.post('/conversation/1/regeneration'+suffix,json={**payload,'request_id':str(uuid4())},headers={'X-CSRF-Token':'test-token'})
            self.assertEqual(response.status_code,409);self.assertIn('lifecycle activation',response.json['error'])
        self.assertEqual(self.db.rpc_calls,[])

    def test_availability_does_not_send_groq_id_to_gemini(self):
        response=self.user.get('/models/availability')
        groq=[m for m in response.json['models'] if m['model_id'] in GROQ_API_MODELS]
        self.assertEqual(len(groq),3);self.assertTrue(all(m['status']=='not_checked' for m in groq))
        self.assertTrue(all(c.kwargs['model'].startswith('gemini-') for c in self.module.client.models.get.call_args_list))
        self.module.groq_client=GroqProvider(None)
        self.assertTrue(all(m['status']=='not_configured' for m in self.user.get('/models/availability').json['models'] if m['model_id'] in GROQ_API_MODELS))

    def test_owned_effective_history_excludes_failed_pending_and_foreign_and_keeps_tone(self):
        self.db.records['messages']=[dict(id=i,conversation_id=cid,role=role,status=status,content=text) for i,cid,role,status,text in [
            (1,1,'user','completed','Past'),(2,1,'ai',None,'Answer'),(3,1,'user','failed','Failure'),(4,1,'user','pending','Pending'),
            (5,2,'user','completed','FOREIGN'),(6,2,'ai',None,'SECRET')]]
        self.db.records['users'][0].update(response_tone='friendly',welcome_messages=[])
        with patch.object(self.module.groq_client,'generate',return_value=self.generated) as generate:
            self.assertEqual(self.send().status_code,200)
            history,prompt,tone=generate.call_args.args
            self.assertEqual(history,[{'role':'user','content':'Past'},{'role':'assistant','content':'Answer'}]);self.assertIn('warm, approachable',tone.lower())
        with self.assertRaises(PermissionError):load_groq_history(self.db,2,1)

    def test_history_uses_selected_edited_and_regenerated_effective_rows(self):
        db=ExchangeDatabase();self.module.supabase=db
        db.records['conversations']=[dict(id=1,user_id=1,title='Chat',created_at='2026-11-15T00:00:00Z',model_id=DEFAULT_GEMINI_MODEL,fallback_mode='off',fallback_models=[])]
        first=self.post(data=dict(conversation_id='1',prompt='Original',model_id=DEFAULT_GEMINI_MODEL)).json
        prompt_id=int(first['user_message_id']);answer=next(r['id'] for r in db.records['messages'] if r.get('reply_to_message_id')==prompt_id)
        edited=self.user.post('/conversation/1/regeneration/edit',json=dict(**routing_fields(self.module),prompt_id=prompt_id,prompt='Edited prompt',request_id=str(uuid4())),headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(edited.status_code,200,edited.json)
        regenerated=self.user.post('/conversation/1/regeneration',json=dict(**routing_fields(self.module),answer_id=answer,request_id=str(uuid4())),headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(regenerated.status_code,200,regenerated.json)
        history=load_groq_history(db,1,1)
        self.assertEqual(history[0],{'role':'user','content':'Edited prompt'});self.assertEqual(history[1]['role'],'assistant')
        self.assertNotIn('Original',str(history));self.assertEqual(len(history),2)

    def test_groq_profile_default_preserves_gemini_backup_preferences(self):
        account=self.db.records['users'][0]
        account.update(default_model_id=DEFAULT_GEMINI_MODEL,default_fallback_mode='custom',default_fallback_models=['gemini-3.8-flash'])
        response=self.post('/dashboard/profile',{'action':'preferences','default_model_id':GROQ_MODEL,'default_fallback_mode':'custom','backup_models':['gemini-3.8-flash']})
        self.assertEqual(response.status_code,302);self.assertEqual(account['default_model_id'],DEFAULT_GEMINI_MODEL)
        self.assertEqual(account['default_fallback_models'],['gemini-3.8-flash'])
        self.assertIn(GROQ_MODEL.encode(),self.user.get('/').data)
        self.assertEqual(self.db.records['conversations'][0]['model_id'],DEFAULT_GEMINI_MODEL)

    def test_invalid_final_content_stays_unknown_without_persisting_assistant_or_replaying(self):
        for internal,api in GROQ_API_MODELS.items():
            for content,returned in [('<think>PRIVATE</think>Answer',api),('Answer','mismatched-model')]:
                self.db.records['messages']=[]
                data=response_body();data['model']=returned;data['choices'][0]['message']['content']=content
                opener=GroqAdapterTests().setup_transport(data)
                with patch('backend.groq_provider.build_opener',return_value=opener):
                    result=self.post(data=dict(conversation_id='1',model_id=internal,prompt='Hello'))
                self.assertEqual(result.json['outcome'],'unknown');self.assertFalse(result.json['retry_allowed'])
                self.assertNotIn('PRIVATE',str(result.json));self.assertEqual(opener.open.call_count,1)
                self.assertFalse(any(m['role']=='ai' for m in self.db.records['messages']))
                self.assertEqual(self.db.records['messages'][0]['status'],'pending')
        self.module.client.chats.create.assert_not_called()

    def test_three_model_switching_routes_exact_requests_history_and_persisted_labels(self):
        self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=['gemini-3.8-flash','gemini-3.5-flash-lite'])
        for internal,api in GROQ_API_MODELS.items():
            self.assertEqual(self.select_model(internal).status_code,200)
            for turn in range(2):
                opener=GroqAdapterTests().setup_transport(dict(response_body(),model=api))
                with patch('backend.groq_provider.build_opener',return_value=opener):
                    result=self.post(data=dict(conversation_id='1',model_id=internal,prompt='Next '+api,confirmed_models=[internal,'gemini-3.8-flash','gemini-3.5-flash-lite']))
                self.assertEqual(result.status_code,200,result.json);self.assertEqual(opener.open.call_count,1)
                body=json.loads(opener.open.call_args.args[0].data);self.assertEqual(body['model'],api)
                self.assertEqual(len([m for m in body['messages'] if m['role']=='user']),len(self.db.rpc_calls))
                self.assertEqual(result.json['model_used'],internal);self.assertEqual(result.json['model_version'],api)
                self.assertEqual(self.db.rpc_calls[-1][1]['p_model_id'],internal);self.assertEqual(result.json['attempt_count'],1)
            page=self.user.get('/?conversation_id=1').get_data(as_text=True)
            self.assertIn('value="'+internal+'"',page);self.assertIn(MODEL_CATALOG[internal]['label'],page)
            self.assertEqual(self.db.records['users'][0]['default_fallback_mode'],'custom')
        exported=self.user.get('/export-conversation/1?format=json').get_data(as_text=True)
        dashboard=self.user.get('/dashboard?range=all').get_data(as_text=True)
        for internal in GROQ_API_MODELS:
            self.assertIn(internal,exported);self.assertIn(MODEL_CATALOG[internal]['label'],dashboard)
        self.module.client.chats.create.assert_not_called()
        self.assertEqual(self.select_model(DEFAULT_GEMINI_MODEL).status_code,200)
        self.assertEqual(self.db.records['users'][0]['default_fallback_models'],['gemini-3.8-flash','gemini-3.5-flash-lite'])

    def test_groq_attribution_is_carried_by_json_exports_and_dashboard(self):
        with patch.object(self.module.groq_client,'generate',return_value=self.generated):
            self.assertEqual(self.send().status_code,200)
        exported=self.user.get('/export-conversation/1?format=json')
        self.assertEqual(exported.status_code,200);self.assertIn(GROQ_MODEL,exported.get_data(as_text=True))
        dashboard=self.user.get('/dashboard?range=all')
        self.assertEqual(dashboard.status_code,200);self.assertIn('Groq',dashboard.get_data(as_text=True))
