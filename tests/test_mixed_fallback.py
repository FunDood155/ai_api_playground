"""Explicit Custom plans only; synthetic transports, accounts and completion RPCs."""
from copy import deepcopy
from itertools import permutations
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from backend.model_fallback import (AUTO_BACKUP_ORDER,MODEL_CATALOG, GROQ_MODEL, OPENROUTER_API_MODELS, DEFAULT_GEMINI_MODEL,
    normalize_backup_models, resolve_model_attempts, run_model_fallback, ModelAttemptsFailed, ModelUnavailable,
    friendly_model_error, model_provider)
from backend.groq_provider import GroqProvider, GroqHTTPError, GroqUnknownOutcome
from backend.openrouter_provider import OpenRouterProvider, OpenRouterHTTPError, OpenRouterUnknownOutcome
import test_groq_provider as legacy
from support import expected_auto_route, load_test_app

G=DEFAULT_GEMINI_MODEL
Q=GROQ_MODEL
O=next(iter(OPENROUTER_API_MODELS))

class APIError(Exception):
    def __init__(self,code):self.code=code

def answer(model):
    return SimpleNamespace(text='Completed final reply',model_version=model,usage_metadata=SimpleNamespace(total_token_count=8))


class MixedPolicyTests(TestCase):
    def test_all_504_three_model_orders_and_72_two_model_orders(self):
        self.assertEqual(len(MODEL_CATALOG),9)
        for order in (*permutations(MODEL_CATALOG,2),*permutations(MODEL_CATALOG,3)):
            self.assertEqual(resolve_model_attempts(order[0],'custom',list(order[1:])),list(order))
        for primary in MODEL_CATALOG:
            self.assertEqual(resolve_model_attempts(primary,'off'),[primary])
            auto=resolve_model_attempts(primary)
            self.assertEqual(len(auto),3);self.assertEqual(auto,expected_auto_route(primary, MODEL_CATALOG));self.assertEqual(len(set(auto)),3)

    def test_invalid_plans_fail_closed_before_invoking(self):
        for raw in (None,{},'bad',[Q,Q],[Q,O,G],['paid/model'],['baidu/ernie-5.5-flash-preview:free'],[{}],[None]):
            with self.subTest(raw=raw):
                with self.assertRaises(ValueError):resolve_model_attempts(G,'custom',raw)
        for order in ([],[G]*2,[G,Q,O,'gemini-3.8-flash'],[{}],['paid/model'],None):
            invoke=Mock()
            with self.assertRaises(ValueError):run_model_fallback(order,invoke)
            invoke.assert_not_called()

    def test_sequential_safe_failures_and_success_stop_every_provider_order(self):
        for order in permutations((G,Q,O)):
            for success in range(3):
                called=[]
                def invoke(model):
                    called.append(model)
                    if len(called)-1<success:raise APIError([404,429][len(called)-1])
                    return answer(model)
                response,used,attempts=run_model_fallback(list(order),invoke)
                self.assertEqual(called,list(order[:success+1]));self.assertEqual(used,order[success])
                self.assertEqual([a['model_id'] for a in attempts],called)

    def test_no_fallback_for_rejection_empty_unsafe_or_uncertain_outcomes(self):
        for order in permutations((G,Q,O)):
            for failure in [APIError(code) for code in (400,401,402,403,422)]+[TimeoutError(),GroqUnknownOutcome(),OpenRouterUnknownOutcome()]:
                called=[]
                def invoke(model):called.append(model);raise failure
                with self.assertRaises(Exception):run_model_fallback(list(order),invoke)
                self.assertEqual(called,[order[0]])
            called=[]
            def empty(model):called.append(model);return SimpleNamespace(text='')
            with self.assertRaises(ModelAttemptsFailed):run_model_fallback(list(order),empty)
            self.assertEqual(called,[order[0]])
        called=[]
        def unavailable(model):called.append(model);raise ModelUnavailable()
        with self.assertRaises(ModelAttemptsFailed) as caught:run_model_fallback([G,Q,O],unavailable)
        self.assertEqual(caught.exception.reason,'provider_unavailable');self.assertEqual(called,[G])

    def test_terminal_error_names_actual_provider_and_chain(self):
        error=ModelAttemptsFailed(429,[{'model_id':G},{'model_id':O}])
        message,status=friendly_model_error(error)
        self.assertIn('Gemini',message);self.assertIn('OpenRouter',message);self.assertEqual(status,429)
        self.assertNotIn('No backup',message)


class MixedRoutes(TestCase):
    @classmethod
    def setUpClass(cls):cls.module=load_test_app()
    setUpBase=legacy.GroqRoutes.setUp
    post=legacy.GroqRoutes.post

    def setUp(self):
        self.setUpBase()
        self.db.records['users'][0]['default_model_id']=G
        self.module.openrouter_client=OpenRouterProvider('offline-mixed-key')
        self.db.records['conversations'][0].update(fallback_mode='off',fallback_models=[])
        self.calls=[];self.failures={}
        def invoke(model):
            self.calls.append(model)
            failure=self.failures.get(model)
            if failure:raise failure
            return answer(model)
        self.module.client.chats.create.side_effect=lambda **kwargs:SimpleNamespace(send_message=lambda prompt:invoke(kwargs['model']))
        self.groq_patch=patch.object(self.module.groq_client,'generate',side_effect=lambda *args,model_id,**kwargs:invoke(model_id));self.groq_patch.start();self.addCleanup(self.groq_patch.stop)
        self.or_patch=patch.object(self.module.openrouter_client,'generate',side_effect=lambda *args,model_id,**kwargs:invoke(model_id));self.or_patch.start();self.addCleanup(self.or_patch.stop)

    def save_fallback(self,data):
        route=self.module.global_routing.read(1);keys=self.module.key_service.read(1)
        config=dict(primary=route['primary'],mode=data['fallback_mode'],backups=data.get('backup_models',[]),max_attempts=3,revision=route['revision'],key_revision=keys.revision)
        try:config['confirmed_models']=keys.order(config['primary'],config['mode'],config['backups'])
        except ValueError:config['confirmed_models']=[]
        return self.user.post('/models/settings',json=config,headers={'X-CSRF-Token':'test-token'})

    def configure(self,order):
        self.db.records['users'][0].update(default_model_id=order[0],default_fallback_mode='custom',default_fallback_models=list(order[1:]))

    def send(self,order,ack=True,**extra):
        data=dict(conversation_id='1',prompt='One prompt',model_id=order[0],**extra)
        data['confirmed_models']=list(order) if ack else []
        return self.post(data=data)

    def test_all_72_primary_backup_pairs_save_and_send_without_extra_calls(self):
        for order in permutations(MODEL_CATALOG,2):
            self.db.records['messages']=[];self.calls.clear();self.configure(order)
            saved=self.save_fallback({'fallback_mode':'custom','backup_models':list(order[1:])})
            self.assertEqual(saved.status_code,200,saved.json)
            response=self.send(order)
            self.assertEqual(response.status_code,200,response.json);self.assertEqual(self.calls,[order[0]])
            self.assertEqual(len(self.db.records['messages']),2)

    def test_every_provider_order_persists_one_reply_and_accurate_usage_attempts(self):
        for order in permutations((G,Q,O)):
            self.db.records['messages']=[];self.calls.clear();self.configure(order)
            self.failures={order[0]:APIError(429),order[1]:APIError(503)}
            response=self.send(order)
            self.assertEqual(response.status_code,200,response.json);self.assertEqual(self.calls,list(order))
            self.assertEqual(len(self.db.records['messages']),2)
            params=self.db.rpc_calls[-1][1]
            self.assertEqual(params['p_model_id'],order[2]);self.assertEqual(params['p_preferred_model_id'],order[0])
            self.assertEqual(params['p_model_usage'],{'total_token_count':8})
            self.assertEqual([a['model_id'] for a in params['p_model_attempts']],list(order))
            self.assertTrue(response.json['fallback_used']);self.assertEqual(response.json['attempt_count'],3)
            exported=self.user.get('/export-conversation/1?format=json').get_data(as_text=True)
            self.assertIn(order[2],exported)

    def test_legacy_suspended_custom_requires_explicit_review_before_pending_or_model_update(self):
        order=[Q,G];self.configure(order);before=deepcopy(self.db.records)
        result=self.send(order,ack=False)
        self.assertEqual(result.status_code,409);self.assertEqual(self.db.records,before);self.assertEqual(self.calls,[])
        self.assertEqual(self.send(order).status_code,200)

    def test_unavailable_custom_backup_is_skipped_only_with_current_recipient_order(self):
        order=[G,Q,O];self.configure(order);self.module.groq_client=GroqProvider(None)
        before=deepcopy(self.db.records)
        route=self.module.global_routing.read(1)
        keys=self.module.key_service.read(1)
        stale_route=dict(route,key_revision=keys.revision,confirmed_models=order)
        saved=self.user.post('/models/settings',json=stale_route,headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(saved.status_code,409)
        self.assertEqual(self.db.records,before)
        self.failures[G]=APIError(429)
        result=self.send(order)
        self.assertEqual(result.json['outcome'],'rejected',result.json)
        self.assertEqual(self.calls,[])
        healed=self.send([G,O])
        self.assertEqual(healed.status_code,200,healed.json)
        self.assertEqual(self.calls,[G,O])
        self.assertEqual(self.db.records['users'][0]['default_fallback_models'],[Q,O])

    def test_no_fallback_after_unknown_or_uncertain_persistence(self):
        for first in (G,Q,O):
            order=[first,*[m for m in (G,Q,O) if m!=first]];self.configure(order)
            self.db.records['messages']=[];self.calls.clear();self.failures={first:TimeoutError('PRIVATE')}
            response=self.send(order);self.assertEqual(response.json['outcome'],'unknown');self.assertFalse(response.json['retry_allowed'])
            self.assertEqual(self.calls,[first]);self.assertNotIn('PRIVATE',str(response.json))
            self.failures={};self.db.records['messages']=[];self.calls.clear();self.db.complete=False
            response=self.send(order);self.assertEqual(response.json['outcome'],'unknown');self.assertEqual(self.calls,[first]);self.db.complete=True

    def test_rejections_never_advance_and_mixed_chain_cannot_gain_auto_repeat_retry(self):
        order=[G,Q,O];self.configure(order)
        for code in (400,401,402,403,422):
            self.db.records['messages']=[];self.calls.clear();self.failures={G:APIError(code)}
            response=self.send(order);self.assertEqual(response.json['outcome'],'failed');self.assertEqual(self.calls,[G]);self.assertFalse(response.json['auto_retry_safe'])
        self.db.records['messages']=[];self.calls.clear();self.failures={G:APIError(503),Q:APIError(503),O:APIError(503)}
        result=self.send(order);self.assertEqual(self.calls,order);self.assertFalse(result.json['auto_retry_safe'])

    def test_ownership_csrf_and_invalid_settings_before_any_provider(self):
        for cid in ('1','2'):
            self.assertEqual(self.user.post('/conversation/'+cid+'/fallback',data={'fallback_mode':'custom','backup_models':[Q]}).status_code,403)
        self.assertEqual(self.post('/conversation/2/fallback',{'fallback_mode':'custom','backup_models':[Q]}).status_code,404)
        for raw in ([G],[Q,Q],[Q,O,G],['paid/model'],[O.removesuffix(':free')]):
            self.assertEqual(self.save_fallback({'fallback_mode':'custom','backup_models':raw}).status_code,400)
        self.assertEqual(self.calls,[])

    def test_legacy_profile_and_conversation_writes_cannot_override_global(self):
        before=deepcopy(self.db.records)
        response=self.post('/dashboard/profile',dict(action='preferences',default_model_id=Q,default_fallback_mode='custom',backup_models=[G,O]))
        self.assertEqual(response.status_code,302)
        self.assertEqual(self.post('/conversation/1/model',{'model_id':Q}).status_code,409)
        self.assertEqual(self.db.records,before)

    def test_mixed_rewrite_supported_but_revision_claims_remain_blocked(self):
        self.configure([G,Q,O])
        rewrite=self.user.post('/prompt-assistance/rewrite',json=dict(prompt='Draft',conversation_id='1',model_id=G,fallback_mode='custom',backup_models=[Q,O]),headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(rewrite.status_code,200);self.assertEqual(self.calls,[Q])
        for suffix,payload in [('',{'answer_id':2}),('/edit',{'prompt_id':1,'prompt':'Edited'})]:
            response=self.user.post('/conversation/1/regeneration'+suffix,json={**payload,'request_id':str(uuid4())},headers={'X-CSRF-Token':'test-token'})
            self.assertEqual(response.status_code,409)
        self.assertEqual(self.calls,[Q]);self.assertEqual(self.db.rpc_calls,[])

    def test_each_attempt_rebuilds_same_owned_completed_context_and_tone(self):
        order=[G,Q,O];self.configure(order);self.failures={G:APIError(429),Q:APIError(503)}
        self.db.records['messages']=[dict(id=i,conversation_id=cid,role=role,status=status,content=text) for i,cid,role,status,text in [
            (1,1,'user','completed','Past'),(2,1,'ai',None,'Answer'),(3,1,'user','failed','Failure'),(4,1,'user','pending','Pending'),
            (5,2,'user','completed','FOREIGN'),(6,2,'ai',None,'SECRET')]]
        self.db.records['users'][0].update(response_tone='friendly',welcome_messages=[])
        result=self.send(order);self.assertEqual(result.status_code,200,result.json)
        expected=[{'role':'user','content':'Past'},{'role':'assistant','content':'Answer'}]
        for provider in [self.module.groq_client,self.module.openrouter_client]:
            history,prompt,tone=provider.generate.call_args.args
            self.assertEqual(history,expected);self.assertEqual(prompt,'One prompt');self.assertIn('warm, approachable',tone.lower())
        gemini=self.module.client.chats.create.call_args.kwargs
        self.assertEqual([p.text for item in gemini['history'] for p in item.parts],['Past','Answer'])
        self.assertNotIn('SECRET',str(gemini['history']))

    def test_malformed_conversation_history_cannot_override_global(self):
        self.db.records['conversations'][0].update(model_id=O,fallback_mode='custom',fallback_models=['invalid'])
        self.db.records['users'][0].update(default_model_id=G,default_fallback_mode='off',default_fallback_models=[])
        result=self.send([G]);self.assertEqual(result.status_code,200,result.json)
        self.assertEqual(self.calls,[G]);self.assertEqual(self.db.records['conversations'][0]['fallback_models'],['invalid'])

    def test_all_72_primary_backup_pairs_can_fail_over_exactly_once(self):
        for order in permutations(MODEL_CATALOG,2):
            self.db.records['messages']=[];self.calls.clear();self.configure(order);self.failures={order[0]:APIError(429)}
            response=self.send(order);self.assertEqual(response.status_code,200,response.json)
            self.assertEqual(self.calls,list(order));self.assertEqual(response.json['model_used'],order[1])
            self.assertEqual(len(self.db.records['messages']),2)

    def test_three_same_provider_attempts_use_selected_order_and_persist_last_model(self):
        for provider in ('gemini','groq','openrouter'):
            order=[mid for mid in MODEL_CATALOG if model_provider(mid)==provider]
            self.db.records['messages']=[];self.calls.clear();self.configure(order);self.failures={order[0]:APIError(404),order[1]:APIError(503)}
            response=self.send(order);self.assertEqual(response.status_code,200,response.json)
            self.assertEqual(self.calls,order);self.assertEqual(response.json['model_used'],order[-1]);self.assertEqual(response.json['attempt_count'],3)
