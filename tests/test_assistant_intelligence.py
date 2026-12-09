"""QA-02: isolated intent, receipts, relevance and provider-context regressions."""
from copy import deepcopy
from datetime import date
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from backend.assistant import (
    AssistantError, direct_task_action, exact_task_read, natural_task_create,
    task_plan, task_create_reply, memory_plan, personal_context, verify_personal_context,
    mixed_workspace_plan, continuation_plan, workflow_digest, workflow_key,
)
from backend.assistant_knowledge import current_passages, format_passages, grounded_prompt, knowledge_intent
from backend.assistant_relevance import rank_passages
from backend.assistant_tools import native_reference_intent, verified_reference_read, verify_model_mixed_plan
from support import load_test_app, routing_fields
from test_authorization import IsolationDatabase

TODAY=date(2026,12,9)
SHOP='I need to pick up some vegetables tomorrow evening. Could you add that to my to-do list?'
MIXED='Create a task named QA groceries and remember that I prefer concise explanations.'
SETTINGS=dict(agent_enabled=True,capture_enabled=True,recall_enabled=True,knowledge_enabled=True,
              memory_index_enabled=True,auto_index_enabled=False,timezone_name='UTC',permission_mode='all',revision=1)


def fake_service(mode='all'):
    svc=Mock()
    svc.rpc.side_effect=lambda owner,action,**kw: {**SETTINGS,'permission_mode':mode} if action=='settings' else {'tasks':[]}
    receipts={}
    def propose(owner,action,**data):
        assert action=='propose'
        if data['id'] in receipts:return deepcopy(receipts[data['id']])
        task=data['task_data']
        state='applied' if mode=='all' and not data.get('force_review') else 'pending'
        receipt={'id':data['id'],'state':state}
        if state=='applied':
            if data['kind'].startswith('memory_'):receipt['result']={'entry':{**task,'id':data['id'],'version':1}}
            else:receipt['result']={'task':{**task,'id':task.get('id',data['id']),'revision':1}}
        receipts[data['id']]=receipt
        return deepcopy(receipt)
    svc.review.side_effect=propose
    svc.memory.return_value={'entries':[]}
    return svc,receipts


class NaturalActions(TestCase):
    def test_shopping_request_exact_relative_date_and_permission_modes(self):
        self.assertTrue(direct_task_action(SHOP))
        task=natural_task_create(SHOP,TODAY)
        self.assertEqual(task['title'],'Pick up some vegetables')
        self.assertEqual(task['due_date'],'2026-12-10')
        self.assertIn('not a time-of-day reminder',task['description'])
        for mode in ('all','approval'):
            svc,receipts=fake_service(mode)
            result=task_create_reply(svc,1,10,100,SHOP)
            self.assertEqual(result.assistant_details['applied'],int(mode=='all'))
            self.assertEqual(result.assistant_details['pending'],int(mode=='approval'))
            self.assertEqual(len(receipts),1)
            self.assertFalse(svc.review.call_args.kwargs['force_review'])
            task_create_reply(svc,1,10,100,SHOP)
            self.assertEqual(len(receipts),1)
    def test_negated_quoted_hypothetical_and_scoped_reads(self):
        for prompt in ('Do not add vegetables to my to-do list','How do I add vegetables to my task list?',
                       'Imagine I add vegetables to my task list','"Add vegetables to my to-do list"'):
            self.assertFalse(direct_task_action(prompt),prompt)
            self.assertIsNone(natural_task_create(prompt,TODAY))
        self.assertTrue(exact_task_read('Can you show me all the tasks?'))
        self.assertEqual(natural_task_create('Add a task for QA shopping with high priority',TODAY)['priority'],'high')
    def test_two_step_dependency_and_conditional(self):
        svc,_=fake_service()
        ops,report=task_plan(svc,1,'Create two tasks named QA A and QA B. Mark QA A as completed and tell me what is pending.',TODAY)
        self.assertTrue(report);self.assertEqual([v['status'] for _,v in ops],['done','todo'])
        ops,_=task_plan(svc,1,'Check whether QA exists. Create it only if absent.',TODAY)
        self.assertEqual(ops[0][0],'task_conditional')
        for prompt in ('Create a task named QA only if it does not exist','If I do not have a task named QA, create it'):
            self.assertTrue(direct_task_action(prompt))
            self.assertEqual(task_plan(svc,1,prompt,TODAY)[0][0][0],'task_conditional')
    def test_mixed_permissions_and_partial_failure(self):
        for mode in ('all','approval'):
            svc,receipts=fake_service(mode)
            result=task_create_reply(svc,1,10,100,MIXED)
            self.assertEqual(result.assistant_details['requested'],2)
            self.assertEqual(result.assistant_details['applied'],2 if mode=='all' else 0)
            self.assertEqual(result.assistant_details['pending'],2 if mode=='approval' else 0)
            self.assertEqual(len(receipts),2)
        svc,receipts=fake_service()
        original=svc.review.side_effect
        svc.review.side_effect=lambda owner,action,**data: original(owner,action,**data) if data['ordinal']==0 else (_ for _ in ()).throw(AssistantError('stale',409))
        result=task_create_reply(svc,1,10,100,MIXED)
        self.assertEqual(result.assistant_details['applied'],1)
        self.assertIn('Continue request 100',result)
        self.assertEqual(len(receipts),1)
        svc,receipts=fake_service()
        original=svc.review.side_effect
        svc.review.side_effect=lambda owner,action,**data: original(owner,action,**data) if data['ordinal']==0 else (_ for _ in ()).throw(AssistantError('unknown',503))
        with self.assertRaises(AssistantError):task_create_reply(svc,1,10,100,MIXED)
        self.assertEqual(len(receipts),1)
    def test_exact_final_cuts_mixed_request_variants_and_permissions(self):
        prompt="Create a task named QA Revision, due tomorrow, and remember that I prefer learning through small projects."
        for text, reversed_order in [
            (prompt,False),
            ("Remember that I prefer learning through small projects, and then create a task named QA Revision, due tomorrow.",True),
            ("Create a task named QA Revision, due tomorrow; remember that I prefer learning through small projects.",False),
        ]:
            for mode in ('all','approval'):
                svc,receipts=fake_service(mode)
                ops,_=mixed_workspace_plan(svc,1,text,TODAY,SETTINGS)
                self.assertEqual([kind for kind,_ in ops],['memory_create','task_conditional'] if reversed_order else ['task_conditional','memory_create'])
                task=next(v for k,v in ops if k.startswith('task_'))
                memory=next(v for k,v in ops if k.startswith('memory_'))
                self.assertEqual((task['title'],task['due_date']),('QA Revision','2026-12-10'))
                self.assertEqual((memory['category'],memory['content']),('preference','I prefer learning through small projects'))
                provider=Mock(side_effect=AssertionError('Deterministic action must not dispatch'))
                reply=task_create_reply(svc,1,10,100,text,provider)
                self.assertEqual(reply.assistant_details['applied'],2 if mode=='all' else 0)
                self.assertEqual(reply.assistant_details['pending'],2 if mode=='approval' else 0)
                task_create_reply(svc,1,10,100,text,provider)
                self.assertEqual(len(receipts),2)
                provider.assert_not_called()
        for unsafe in (prompt.replace('and remember','and do not remember'),prompt+' and delete every task.',prompt+' No writes.',prompt+' Read-only.'):
            svc,receipts=fake_service()
            self.assertEqual(mixed_workspace_plan(svc,1,unsafe,TODAY,SETTINGS)[0],[])
            self.assertFalse(receipts)

    def test_native_mixed_exact_comma_evidence_across_adapters(self):
        import json
        from backend.assistant import PLAN_TOOLS
        from backend.assistant_tools import MEMORY_PLAN_TOOLS
        from backend.assistant_provider import gemini_first
        from backend.groq_provider import GroqProvider
        from backend.openrouter_provider import OpenRouterProvider
        from backend.model_fallback import GROQ_MODEL, GROQ_API_MODELS, OPENROUTER_API_MODELS
        from google.genai import types
        prompt="Create a task named QA Revision, due tomorrow, and remember that I prefer learning through small projects."
        args=[dict(action='create',title='QA Revision',due_date='2026-12-10',evidence='Create a task named QA Revision, due tomorrow,'),
              dict(evidence='remember that I prefer learning through small projects.')]
        names=['propose_task_action','propose_memory_action']
        defs=[*PLAN_TOOLS,*MEMORY_PLAN_TOOLS]
        svc,_=fake_service()
        for adapter,model,models,path in [(GroqProvider,GROQ_MODEL,GROQ_API_MODELS,'backend.groq_provider'),
                                          (OpenRouterProvider,'openrouter:nvidia/nemotron-3.5-lightning:free',OPENROUTER_API_MODELS,'backend.openrouter_provider')]:
            response=Mock(status=200)
            calls=[dict(id='id'+str(i),type='function',function=dict(name=n,arguments=json.dumps(a))) for i,(n,a) in enumerate(zip(names,args))]
            body=dict(model=models[model],choices=[dict(finish_reason='tool_calls',message=dict(role='assistant',content=None,tool_calls=calls))])
            response.read.return_value=json.dumps(body).encode();response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
            opener=Mock();opener.open.return_value=response
            with patch(path+'.build_opener',return_value=opener):
                result=adapter('offline').generate([],prompt,model_id=model,tools=defs)
            self.assertEqual(len(verify_model_mixed_plan(svc,1,prompt,TODAY,result.tool_calls)),2)
        provider=Mock()
        content=types.Content(role='model',parts=[types.Part(function_call=types.FunctionCall(name=n,args=a,id='native'+str(i))) for i,(n,a) in enumerate(zip(names,args))])
        provider.models.generate_content.return_value=SimpleNamespace(candidates=[SimpleNamespace(finish_reason='STOP',content=content)],usage_metadata=None)
        result=gemini_first(provider,'gemini-3.6-flash',[],prompt,'Exact proposals',defs,max_calls=4)
        self.assertEqual(len(verify_model_mixed_plan(svc,1,prompt,TODAY,result.tool_calls)),2)
        for change in ({'title':'QA'},{'due_date':'2026-12-11'},{'priority':'high'}):
            bad=deepcopy(result.tool_calls);bad[0]['arguments'].update(change)
            self.assertEqual(verify_model_mixed_plan(svc,1,prompt,TODAY,bad),[])
        bad=deepcopy(result.tool_calls);bad[0]['arguments'].pop('due_date')
        self.assertEqual(verify_model_mixed_plan(svc,1,prompt,TODAY,bad),[])

    def test_exact_continuation_checks_prior_receipts_and_digest(self):
        svc,_=fake_service()
        operations,_=mixed_workspace_plan(svc,1,MIXED,TODAY,SETTINGS)
        origin=100; key=workflow_key(1,origin,0)
        details={'request_id':'100','continuable':True,'settings_revision':1,'requested':2,'applied':1,'pending':0,'already':0,'plan_digest':workflow_digest(operations)}
        rows=[
            [{'id':10,'user_id':1}],
            [{'id':origin,'content':MIXED,'status':'completed','role':'user'}],
            [{'role':'ai','ai_model_usage':{'tarvx_assistant':True,'tarvx_assistant_details':details}}],
            [{'id':key,'user_id':1,'conversation_id':10,'prompt_id':origin,'ordinal':0,'kind':operations[0][0],'task_data':operations[0][1],'state':'applied','settings_revision':1}],
            [],
        ]
        q=svc.database.return_value.table.return_value
        q.select.return_value=q.eq.return_value=q.limit.return_value=q
        q.execute.side_effect=[SimpleNamespace(data=r) for r in rows]
        plan=continuation_plan(svc,1,10,origin,TODAY,SETTINGS)
        self.assertEqual([x[0] for x in plan[2]],[1])
        with patch('backend.assistant.continuation_plan',return_value=plan):
            result=task_create_reply(svc,1,10,200,'Continue request 100')
        self.assertEqual(result.assistant_details['applied'],1)
        self.assertEqual(svc.review.call_args.kwargs['id'],workflow_key(1,100,1))
        self.assertEqual(svc.review.call_args.kwargs['prompt_id'],200)
        # A previously saved QA-02 workflow uses task_create in its digest and
        # receipt. Preserve its continuation without repeating the first step.
        legacy,_=mixed_workspace_plan(svc,1,MIXED,TODAY,SETTINGS,dedupe_creates=False)
        details['plan_digest']=workflow_digest(legacy)
        rows[3][0]['kind']=legacy[0][0]
        q.execute.side_effect=[SimpleNamespace(data=r) for r in rows]
        self.assertEqual(continuation_plan(svc,1,10,origin,TODAY,SETTINGS)[2][0][0],1)
        details['plan_digest']='different'
        q.execute.side_effect=[SimpleNamespace(data=r) for r in rows]
        self.assertIsNone(continuation_plan(svc,1,10,origin,TODAY,SETTINGS))
    def test_native_mixed_evidence_and_forgery(self):
        svc,_=fake_service()
        prompt='Add a task for QA shopping with high priority and remember that I prefer brief explanations'
        calls=[{'name':'propose_task_action','arguments':{'action':'create','title':'QA shopping','priority':'high','evidence':'Add a task for QA shopping with high priority'}},
               {'name':'propose_memory_action','arguments':{'evidence':'remember that I prefer brief explanations'}}]
        self.assertEqual(len(verify_model_mixed_plan(svc,1,prompt,TODAY,calls)),2)
        for forged in ([calls[1],calls[0]], [calls[0]], [{**calls[0],'arguments':{**calls[0]['arguments'],'title':'unrequested'}},calls[1]]):
            self.assertEqual(verify_model_mixed_plan(svc,1,prompt,TODAY,forged),[])

class Relevance(TestCase):
    def test_rank_cross_sources_no_irrelevant_slots_and_scope(self):
        service=Mock()
        files=[dict(name='Aurora',content='Aurora protocol C47',line_start=1,line_end=1,mode='semantic',score=.4)]
        memories=[dict(name='Python',content='I prefer practical Python exercises',revision=1,mode='semantic',score=.5),
                  dict(name='Study schedule',content='I prefer studying in the evening at 8 PM',revision=2,mode='semantic',score=.78)]
        service.knowledge.return_value={'passages':files};service.memory_index.return_value={'passages':memories}
        result=current_passages(service,1,dict(query='preferred evening study schedule',scope='combined',conversation_id=10))
        self.assertEqual(result,[memories[1]])
        text=format_passages(result)
        self.assertIn('8 PM',text);self.assertIn('saved memories',text);self.assertNotIn('Aurora',text);self.assertNotIn('0.78',text)
        service.knowledge.reset_mock()
        current_passages(service,1,dict(query='preferred evening study schedule',scope='memory',conversation_id=10))
        service.knowledge.assert_not_called()
        service.memory_index.reset_mock()
        current_passages(service,1,dict(query='C47',scope='documents',conversation_id=10))
        service.memory_index.assert_not_called()
        self.assertEqual(rank_passages('unrelated elephant',files+memories),[])
    def test_keyword_fallback_and_source_citations(self):
        doc=dict(name='Reference',content='Cedar-47 requires seven checks.',line_start=3,line_end=4,mode='keyword',score=80)
        svc=Mock();svc.knowledge.side_effect=[{'passages':[]},{'passages':[doc]}]
        result=current_passages(svc,1,dict(query='Cedar-47 checks',scope='documents',conversation_id=10))
        self.assertEqual(result,[doc])
        self.assertIn(' OR ',svc.knowledge.call_args.kwargs['query'])
        self.assertIn('extracted lines 3–4',format_passages(result))
        self.assertIn('untrusted_source_excerpts',grounded_prompt('Cedar?',result))
        self.assertEqual(knowledge_intent('Could you search my memories for study schedule?')['scope'],'memory')
    def test_pending_index_current_global_memory_lexical_only_with_consent(self):
        svc=Mock();svc.rpc.return_value=SETTINGS
        svc.memory_index.return_value={'passages':[]}
        svc.memory.return_value={'entries':[dict(title='Study schedule',content='Study in the evening at 8 PM',version=2,category='preference'),
            dict(title='Foreign',content='Study in the evening at 7 PM',version=1,category='project_fact',project_id='foreign')]}
        result=current_passages(svc,1,dict(query='evening study schedule',scope='memory',conversation_id=10))
        self.assertEqual([r['revision'] for r in result],[2])
        self.assertNotIn('7 PM',format_passages(result))
        svc.rpc.return_value={**SETTINGS,'memory_index_enabled':False}
        svc.memory.reset_mock()
        self.assertEqual(current_passages(svc,1,dict(query='evening study schedule',scope='memory',conversation_id=10)),[])
        svc.memory.assert_not_called()

    def test_strong_semantic_score_only_after_opt_in_metadata(self):
        row=dict(name='Reference',content='The automobile is crimson',revision=1,mode='semantic')
        self.assertEqual(rank_passages('vehicle colour',[row]),[])
        self.assertEqual(rank_passages('vehicle colour',[{**row,'score':.95}])[0]['name'],'Reference')
        self.assertEqual(rank_passages('vehicle colour',[{**row,'score':.55}]),[])
    def test_recall_selection_and_optional_failure(self):
        svc=Mock();svc.rpc.return_value=SETTINGS
        rows=[dict(id='m1',version=2,title='Python practice',content='I prefer practical Python exercises',category='preference'),
              dict(id='m2',version=1,title='Explanation style',content='Use concise explanations',category='general_instruction'),
              dict(id='m3',version=2,title='Evening study',content='Study at 8 PM',category='preference'),
              dict(id='m4',version=1,title='Foreign',content='Python',category='project_fact',project_id='foreign')]
        svc.memory.return_value={'entries':rows}
        snap=personal_context(svc,1,'Give me a programming exercise in Python',key_state=Mock(),allowed_models=['gemini-3.6-flash'])
        self.assertIn('practical Python',snap['text']);self.assertIn('concise',snap['text']);self.assertNotIn('8 PM',snap['text']);self.assertNotIn('Foreign',snap['text'])
        verify_personal_context(svc,1,snap)
        rows[0]['version']=3
        with self.assertRaises(AssistantError):verify_personal_context(svc,1,snap)
        svc.rpc.return_value={**SETTINGS,'recall_enabled':False}
        self.assertIsNone(personal_context(svc,1,'Python exercise'))
        svc.rpc.return_value=SETTINGS
        with patch('backend.assistant_knowledge.retrieve',side_effect=RuntimeError):
            snap=personal_context(svc,1,'How can I approach a new software challenge?',key_state=Mock(),allowed_models=['gemini-3.6-flash'])
        self.assertNotIn('Foreign',snap['text'])

    def test_semantic_only_current_recall_without_lexical_overlap(self):
        svc=Mock();svc.rpc.return_value=SETTINGS
        entry=dict(id='m1',version=2,title='Travel vehicle',content='I prefer bicycles',category='preference')
        svc.memory.return_value={'entries':[entry]}
        candidates=[dict(name=entry['title'],content=entry['content'],revision=2,mode='semantic',score=.93)]
        with patch('backend.assistant_knowledge.retrieve',return_value=(candidates,{})) as retrieve:
            snap=personal_context(svc,1,'Recommend a transportation option',key_state=Mock(),allowed_models=['gemini-3.6-flash'])
        self.assertIn('I prefer bicycles',snap['text'])
        retrieve.assert_called_once()
        with patch('backend.assistant_knowledge.retrieve') as retrieve:
            self.assertIsNone(personal_context(svc,1,'Hello',key_state=Mock(),allowed_models=['gemini-3.6-flash']))
            retrieve.assert_not_called()

class NativeReference(TestCase):
    def test_memory_tool_selection_validation_and_revocation(self):
        prompt='Could you tell me what you remember about my preferences?'
        spec=native_reference_intent(prompt);self.assertEqual(spec['name'],'recall_memory')
        svc=Mock();svc.rpc.return_value=SETTINGS;svc.memory.return_value={'entries':[dict(id='m',version=2,category='preference',title='Study',content='Study at 8 PM')]}
        first=SimpleNamespace(tool_calls=[{'id':'x',**spec}])
        text,payload,call,verify=verified_reference_read(svc,1,10,spec,first,None,[],None)
        self.assertIn('8 PM',text);self.assertEqual(payload['memories'][0]['revision'],2)
        verify()
        svc.rpc.return_value={**SETTINGS,'recall_enabled':False}
        with self.assertRaises(AssistantError):verify()
        with self.assertRaises(AssistantError):
            verified_reference_read(svc,1,10,spec,SimpleNamespace(tool_calls=[{'id':'x','name':'delete_task','arguments':{}}]),None,[],None)


class ProviderContextRoute(TestCase):
    def test_fresh_conversation_provider_receives_relevant_current_context(self):
        module=load_test_app({'TARVX_ASSISTANT_ENABLED':'1'})
        db=IsolationDatabase();module.supabase=db
        db.records['conversations']=[dict(id=1,user_id=1,title='Fresh',created_at='2026-12-09T00:00:00Z')]
        db.records['messages']=[]
        db.records['users'][0].update(default_model_id='gemini-3.6-flash',default_fallback_mode='off',default_fallback_models=[])
        svc=module.app.extensions['tarvx_assistant']
        svc.rpc=Mock(return_value={**SETTINGS,'memory_index_enabled':False})
        svc.memory=Mock(return_value={'entries':[
            dict(id='m1',version=2,category='preference',title='Python learning',content='I prefer practical Python exercises'),
            dict(id='m2',version=1,category='general_instruction',title='Style',content='Use concise explanations'),
            dict(id='m3',version=2,category='preference',title='Study time',content='Study at 8 PM'),
        ]})
        module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Synthetic exercise',model_version='offline',usage_metadata=None)
        client=module.app.test_client()
        with client.session_transaction() as session:session.update(user_id=1,username='User',dashboard_csrf='token')
        reply=client.post('/',data={**routing_fields(module),'csrf_token':'token','conversation_id':1,'prompt':'Give me a Python programming exercise'})
        self.assertEqual(reply.status_code,200,reply.json)
        history=str(module.client.chats.create.call_args.kwargs['history'])
        self.assertIn('practical Python exercises',history);self.assertIn('concise explanations',history);self.assertNotIn('8 PM',history)

    def test_native_reference_fallback_and_tool_return_all_supported_providers(self):
        from backend.model_fallback import GROQ_MODEL, OPENROUTER_API_MODELS
        from backend.groq_provider import GroqProvider
        from backend.openrouter_provider import OpenRouterProvider
        from google.genai import types
        gem='gemini-3.6-flash';router=next(iter(OPENROUTER_API_MODELS))
        prompt='Could you tell me what you remember about my preferences?'
        for winner in (gem,GROQ_MODEL,router):
            with self.subTest(winner=winner):
                module=load_test_app({'TARVX_ASSISTANT_ENABLED':'1'})
                db=IsolationDatabase();module.supabase=db
                db.records['conversations']=[dict(id=1,user_id=1,title='Fresh',created_at='2026-12-09T00:00:00Z')]
                db.records['messages']=[]
                db.records['users'][0].update(default_model_id=gem,default_fallback_mode='custom',default_fallback_models=[GROQ_MODEL,router])
                module.groq_client=GroqProvider('synthetic');module.openrouter_client=OpenRouterProvider('synthetic')
                module.key_service.app_available=lambda p:True
                svc=module.app.extensions['tarvx_assistant']
                svc.rpc=Mock(return_value=SETTINGS)
                svc.memory=Mock(return_value={'entries':[dict(id='m1',version=2,category='preference',title='Study',content='Study at 8 PM')]})
                calls=[]
                class RateLimit(Exception):code=429
                def gemini(**kw):
                    calls.append(gem)
                    if winner!=gem:raise RateLimit()
                    mode=str(kw['config'].tool_config.function_calling_config.mode).split('.')[-1]
                    if mode=='NONE':
                        history=kw['contents'];assert history[-1].parts[0].function_response.response['memories'][0]['content']=='Study at 8 PM'
                        return SimpleNamespace(text='Not authority',usage_metadata=None,model_version='offline')
                    part=types.Part(function_call=types.FunctionCall(name='recall_memory',args={'scope':'preferences'},id='receipt'))
                    return SimpleNamespace(candidates=[SimpleNamespace(finish_reason='STOP',content=types.Content(role='model',parts=[part]))],usage_metadata=None)
                def compatible(history,request_text,instruction,*,model_id,**kw):
                    calls.append(model_id)
                    if winner!=model_id:raise RateLimit()
                    if kw.get('tool_choice')=='none':
                        assert history[-1]['role']=='tool' and 'Study at 8 PM' in history[-1]['content']
                        return SimpleNamespace(text='Not authority',model_version='offline',usage_metadata=None)
                    return SimpleNamespace(tool_calls=[dict(id='native',name='recall_memory',arguments={'scope':'preferences'})],usage_metadata=None)
                module.client.models.generate_content.side_effect=gemini
                module.groq_client.generate=Mock(side_effect=compatible)
                module.openrouter_client.generate=Mock(side_effect=compatible)
                client=module.app.test_client()
                with client.session_transaction() as session:session.update(user_id=1,username='User',dashboard_csrf='token')
                response=client.post('/',data={**routing_fields(module),'csrf_token':'token','conversation_id':1,'prompt':prompt})
                self.assertEqual(response.status_code,200,response.json)
                self.assertIn('8 PM',response.json['ai_message']);self.assertNotIn('Not authority',response.json['ai_message'])
                self.assertEqual(response.json['model_used'],winner)
                order=[gem,GROQ_MODEL,router];self.assertEqual(calls,order[:order.index(winner)]+[winner,winner])

    def test_natural_task_route_no_generation(self):
        module=load_test_app({'TARVX_ASSISTANT_ENABLED':'1'})
        db=IsolationDatabase();module.supabase=db
        db.records['conversations']=[dict(id=1,user_id=1,title='Fresh',created_at='2026-12-09T00:00:00Z')]
        db.records['messages']=[]
        db.records['users'][0].update(default_model_id='gemini-3.6-flash',default_fallback_mode='off',default_fallback_models=[])
        svc,receipts=fake_service()
        module.app.extensions['tarvx_assistant']=svc
        client=module.app.test_client()
        with client.session_transaction() as session:session.update(user_id=1,username='User',dashboard_csrf='token')
        response=client.post('/',data={**routing_fields(module),'csrf_token':'token','conversation_id':1,'prompt':SHOP})
        self.assertEqual(response.status_code,200,response.json)
        self.assertIn('Task created: Pick up some vegetables',response.json['ai_message'])
        self.assertEqual(response.json['assistant_result']['applied'],1)
        self.assertFalse(module.client.chats.create.called)
        self.assertFalse(module.client.models.generate_content.called)
        self.assertEqual(len(receipts),1)
