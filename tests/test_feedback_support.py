"""Support privacy, validation, authenticated inserts and receipt safety (offline)."""
from copy import deepcopy
import json
import re
from unittest import TestCase
from unittest.mock import Mock
from postgrest.exceptions import APIError
from support import load_test_app
from support_fixture import attach_support_store
from test_security import SecurityDatabase
from backend.feedback_support import browser_info


class SupportTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module=load_test_app()

    def setUp(self):
        self.db=attach_support_store(SecurityDatabase());self.module.supabase=self.db
        self.db.records['conversations']=[dict(id=i,user_id=i,title='Chat',created_at='2026-11-14T00:00:00Z',model_id='gemini-3.6-flash',fallback_mode='off',fallback_models=[]) for i in (1,2)]
        self.user=self.client(1);self.other=self.client(2)
        self.module.create_conversation_chat=Mock(side_effect=AssertionError('No provider calls allowed'))

    def client(self,uid):
        client=self.module.app.test_client()
        with client.session_transaction() as s:s.update(user_id=uid,username='Account '+str(uid),dashboard_csrf='test-token')
        return client

    def config(self,client=None,ua=None):
        response=(client or self.user).get('/support',headers={'User-Agent':ua or 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0 Secret/private/path'})
        self.assertEqual(response.status_code,200)
        return json.loads(re.search(r'<script id="support-config" type="application/json">(.*?)</script>',response.get_data(as_text=True),re.S).group(1))

    def body(self,kind='error',client=None):
        return dict(kind=kind,title='A useful title',details='User-provided details',feature='chat' if kind=='error' else None,
            rating=3 if kind=='review' else None,include_diagnostics=kind=='error',include_conversation=False,
            submission_token=self.config(client)['token'])

    def post(self,body,client=None,token='test-token'):
        return (client or self.user).post('/support/submissions',json=body,headers={'X-CSRF-Token':token})

    def context(self,**overrides):
        data=dict(feature='chat',error_code='outcome_unknown',conversation_id='1',model_id='gemini-3.6-flash');data.update(overrides)
        response = self.user.post('/support/context',json=data,headers={'X-CSRF-Token':'test-token'})
        if response.status_code == 200:
            self.context_config = json.loads(re.search(r'<script id="support-config" type="application/json">(.*?)</script>',response.get_data(as_text=True),re.S).group(1))
        return response

    def test_groq_context_and_consented_diagnostics_preserve_provider_qualified_id(self):
        model='groq:openai/gpt-oss-20b'
        self.db.records['conversations'][0]['model_id']=model
        self.assertEqual(self.context(model_id=model).status_code,200)
        cfg=self.context_config
        self.assertEqual(cfg['context']['model_id'],model)
        body=self.body();body.update(submission_token=cfg['token'],include_conversation=True)
        self.assertEqual(self.post(body).status_code,200)
        self.assertEqual(self.db.support_rows[-1]['diagnostics']['model_id'],model)
        self.assertEqual(self.db.support_rows[-1]['diagnostics']['conversation_id'],'1')
        self.module.create_conversation_chat.assert_not_called()

    def test_four_kinds_persist_only_allowed_fields_and_server_metadata(self):
        before=deepcopy(self.db.records)
        for kind in ('error','feedback','suggestion','review'):
            result=self.post(self.body(kind));self.assertEqual(result.status_code,200)
            self.assertRegex(result.json['reference'],r'^[0-9a-f-]{36}$')
            row=self.db.support_rows[-1];self.assertEqual(row['kind'],kind);self.assertEqual(row['status'],'submitted');self.assertEqual(row['user_id'],1)
            self.assertEqual(row['rating'],3 if kind=='review' else None)
            self.assertEqual(row['diagnostics'],{'browser':'Chrome 143','os':'Windows','build':'not available','feature':'chat'} if kind=='error' else None)
        self.assertEqual(self.db.records,before);self.module.create_conversation_chat.assert_not_called()

    def test_new_form_after_confirmed_receipt_has_fresh_nonce_and_no_prior_context(self):
        self.assertEqual(self.context().status_code, 200)
        contextual = self.context_config
        first = dict(self.body('error'), submission_token=contextual['token'], include_conversation=True)
        result = self.post(first)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.post(first).json['reference'], result.json['reference'])
        fresh = self.config()
        self.assertNotEqual(fresh['token'], contextual['token'])
        self.assertNotIn('conversation_id', fresh['context'])
        self.assertNotIn('error_code', fresh['context'])
        self.assertNotIn('model_id', fresh['context'])
        self.assertEqual(len(self.db.support_rows), 1)  # GET does not submit.
        second = dict(first, submission_token=fresh['token'], include_conversation=False)
        another = self.post(second)
        self.assertEqual(another.status_code, 200)
        self.assertNotEqual(another.json['reference'], result.json['reference'])
        self.assertEqual(len(self.db.support_rows), 2)
        self.assertNotIn('conversation_id', self.db.support_rows[-1]['diagnostics'])
        self.module.create_conversation_chat.assert_not_called()

    def test_auth_csrf_and_no_read_history_or_admin_routes(self):
        anonymous=self.module.app.test_client()
        self.assertEqual(anonymous.get('/support').location,'/login')
        for url in ('/support/context','/support/submissions'):
            self.assertEqual(anonymous.post(url,json={}).status_code,401)
            for token in ('','bad','☃','x'*129):self.assertEqual(self.user.post(url,json={},headers={'X-CSRF-Token':token}).status_code,403)
        self.assertEqual(self.db.queries,[]);self.assertEqual(self.db.support_rows,[])
        for url in ('/support/submissions','/support/submissions/1','/support/admin','/support/reviews'):
            self.assertIn(self.user.get(url).status_code,(404,405))

    def test_strict_fields_no_forged_identity_status_timestamp_or_diagnostics(self):
        body=self.body()
        for key,value in [('user_id',2),('status','reviewed'),('created_at','yesterday'),('id','forged'),('diagnostics',{'secret':'x'}),('logs','private')]:
            self.assertEqual(self.post(dict(body,**{key:value})).status_code,400)
        for key in body:
            bad=dict(body);bad.pop(key);self.assertEqual(self.post(bad).status_code,400)
        for bad in ([],'x',{}):self.assertEqual(self.post(bad).status_code,400)
        self.assertEqual(self.post(None).status_code,413)
        self.assertEqual(self.db.support_rows,[])

    def test_each_kind_accepts_empty_details_and_required_title_boundaries(self):
        for kind in ('error', 'feedback', 'suggestion', 'review'):
            with self.subTest(kind=kind):
                body = self.body(kind)
                body['details'] = ''
                for title in ('', '   ', 'x' * 121):
                    self.assertEqual(self.post(dict(body, title=title)).status_code, 400)
                body['title'] = 'x' * 120
                self.assertEqual(self.post(body).status_code, 200)
                self.assertEqual(self.db.support_rows[-1]['details'], '')
                self.assertEqual(self.db.support_rows[-1]['title'], body['title'])

    def test_each_kind_normalizes_whitespace_details_and_duplicate_retry(self):
        for kind in ('error', 'feedback', 'suggestion', 'review'):
            with self.subTest(kind=kind):
                body = dict(self.body(kind), details=' \t\r\n ')
                first = self.post(body)
                self.assertEqual(first.status_code, 200)
                self.assertEqual(self.db.support_rows[-1]['details'], '')
                self.assertEqual(self.post(dict(body, details='')).json['reference'], first.json['reference'])
                self.assertEqual(self.post(dict(body, details='Changed')).status_code, 409)
        self.assertEqual(len(self.db.support_rows), 4)

    def test_sizes_types_unicode_and_controls_remain_strict(self):
        base = self.body()
        for field, maximum in [('title', 120), ('details', 3000)]:
            for value in (None, [], 'x' * (maximum + 1), 'bad\x00value', '\x01', '\ud800'):
                with self.subTest(field=field, value_type=type(value).__name__):
                    self.assertEqual(self.post(dict(base, **{field: value})).status_code, 400)
        self.assertEqual(self.db.support_calls, [])
        self.assertEqual(self.user.post('/support/submissions', data='x' * 32769,
            content_type='application/json', headers={'X-CSRF-Token': 'test-token'}).status_code, 413)
        for kind in ('error', 'feedback', 'suggestion', 'review'):
            body = dict(self.body(kind), details='x' * 3000)
            self.assertEqual(self.post(body).status_code, 200)
            self.assertEqual(len(self.db.support_rows[-1]['details']), 3000)
        body = dict(self.body('feedback'), details=' \nUse Unicode ☃ safely.\t ')
        self.assertEqual(self.post(body).status_code, 200)
        self.assertEqual(self.db.support_rows[-1]['details'], 'Use Unicode ☃ safely.')

    def test_all_five_integer_ratings_and_other_category_rules(self):
        for n in range(1,6):
            body=self.body('review');body['rating']=n;self.assertEqual(self.post(body).status_code,200)
        for n in (0,6,True,2.5,'5',None):
            body=self.body('review');body['rating']=n;self.assertEqual(self.post(body).status_code,400)
        for kind in ('error','feedback','suggestion'):
            body=self.body(kind);body['rating']=1;self.assertEqual(self.post(body).status_code,400)
        for field,value in [('feature',None),('feature','unsupported'),('feature',[])]:
            body=self.body();body[field]=value;self.assertEqual(self.post(body).status_code,400)
        body=self.body('feedback');body['feature']='chat';self.assertEqual(self.post(body).status_code,400)

    def test_token_tampering_cross_account_and_missing_token(self):
        body=self.body('feedback')
        for token in ('',None,[],body['submission_token']+'x'):
            bad=dict(body,submission_token=token);self.assertEqual(self.post(bad).status_code,400)
        self.assertEqual(self.post(body,client=self.other).status_code,400);self.assertEqual(self.db.support_rows,[])

    def test_safe_context_and_owned_conversation_rechecked(self):
        self.assertEqual(self.context().status_code,200)
        cfg=self.context_config;self.assertEqual(cfg['context']['conversation_id'],'1');self.assertEqual(cfg['context']['error_code'],'outcome_unknown')
        body=self.body();body['submission_token']=cfg['token'];body['include_conversation']=True
        result=self.post(body);self.assertEqual(result.status_code,200)
        self.assertEqual(self.db.support_rows[-1]['diagnostics']['conversation_id'],'1')
        self.assertNotIn('Secret',str(self.db.support_rows[-1]['diagnostics']))
        self.db.records['conversations'][0]['user_id']=2
        self.assertEqual(self.post(body).status_code,404)

    def test_two_context_forms_keep_their_own_conversation_without_shared_session_state(self):
        self.db.records['conversations'].append(dict(self.db.records['conversations'][0],id=3))
        self.context(conversation_id='1');first=self.context_config
        self.context(conversation_id='3');second=self.context_config
        self.assertNotIn('conversation_id',self.config()['context'])
        for cfg,cid in ((first,'1'),(second,'3')):
            body=self.body();body.update(submission_token=cfg['token'],include_conversation=True)
            self.assertEqual(self.post(body).status_code,200)
            self.assertEqual(self.db.support_rows[-1]['diagnostics']['conversation_id'],cid)

    def test_native_context_post_renders_form_without_redirect_or_submission(self):
        response=self.user.post('/support/context',data=dict(feature='chat',error_code='chat_error',conversation_id='1',model_id='gemini-3.6-flash',csrf_token='test-token'))
        self.assertEqual(response.status_code,200);self.assertNotIn('Location',response.headers)
        self.assertIn(b'Feedback &amp; Support',response.data);self.assertIn(b'chat_error',response.data)
        self.assertEqual(self.db.support_rows,[])

    def test_context_rejects_foreign_forged_and_arbitrary_payloads(self):
        for cid in ('2','999','-1','0','9'*20,True,1,[]):self.assertIn(self.context(conversation_id=cid).status_code,(400,404))
        for values in ({'feature':'bad'},{'error_code':'raw exception'},{'model_id':'SECRET'},{'feature':'account'},{'url':'/private?token=secret'}):
            self.assertEqual(self.context(**values).status_code,400)
        self.assertEqual(self.db.support_rows,[])

    def test_diagnostics_consent_can_remove_every_optional_context_field(self):
        self.context();cfg=self.context_config;body=self.body();body['submission_token']=cfg['token'];body['include_diagnostics']=False
        self.assertEqual(self.post(body).status_code,200);self.assertIsNone(self.db.support_rows[-1]['diagnostics'])
        body=self.body('feedback');body['include_diagnostics']=True;self.assertEqual(self.post(body).status_code,400)
        body=self.body();body['include_diagnostics']=False;body['include_conversation']=True;self.assertEqual(self.post(body).status_code,400)
        for field in ('include_diagnostics','include_conversation'):
            body=self.body();body[field]='true';self.assertEqual(self.post(body).status_code,400)

    def test_duplicate_retry_returns_same_reference_but_modified_payload_is_rejected(self):
        body=self.body('suggestion');first=self.post(body);second=self.post(body)
        self.assertEqual(first.json['reference'],second.json['reference']);self.assertEqual(len(self.db.support_rows),1)
        body['details']='Different item';self.assertEqual(self.post(body).status_code,409);self.assertEqual(len(self.db.support_rows),1)

    def test_persisted_per_user_limit_and_existing_receipt_does_not_consume_limit(self):
        original=self.body('feedback')
        for i in range(5):self.assertEqual(self.post(original if i==0 else self.body('feedback')).status_code,200)
        response=self.post(self.body('error'));self.assertEqual(response.status_code,429);self.assertEqual(response.headers['Retry-After'],'3600')
        self.assertEqual(self.post(original).status_code,200)
        self.assertEqual(self.post(self.body('review',self.other),self.other).status_code,200)

    def test_missing_migration_database_and_parse_failures_are_private(self):
        body=dict(self.body(), details='')
        for error in (APIError({'code':'PGRST202','message':'secret SQL details'}),
                      APIError({'code':'23514','message':'secret SQL details: support_submissions_details_check'}),
                      RuntimeError('private ticket contents')):
            self.db.support_error=error
            with self.assertNoLogs(self.module.app.logger,level='WARNING'):
                response=self.post(body)
            self.assertEqual(response.status_code,503);self.assertIn('manual Support migration',response.json['error']);self.assertNotIn('secret',str(response.json));self.assertNotIn('private ticket',str(response.json))
        self.assertEqual(self.db.support_rows,[])

    def test_browser_info_never_returns_raw_user_agent(self):
        for raw in ('x'*513,'secret API key /path',None,'Mozilla Android Chrome/99999.1 private'):
            result=browser_info(raw);self.assertNotIn('secret',str(result));self.assertNotIn('/path',str(result));self.assertLess(len(str(result)),150)
        self.assertEqual(browser_info('Mozilla iPhone Version/18.2 Mobile Safari/605')['browser'],'Safari 18')
        self.assertEqual(browser_info('Mozilla Android Chrome/143.2 EdgA/143.1')['browser'],'Edge 143')

    def test_cache_escaping_and_no_context_in_urls(self):
        self.context();response=self.user.get('/support?ignored_secret=not_attached')
        self.assertIn('no-store',response.headers['Cache-Control']);self.assertNotIn(b'ignored_secret',response.data)
        body=self.body('feedback');body['title']='<script>alert(1)</script>'
        self.assertEqual(self.post(body).status_code,200)
        self.assertNotIn('<script>',str(self.post(body).json));self.assertEqual(self.db.support_rows[-1]['title'],body['title'])
