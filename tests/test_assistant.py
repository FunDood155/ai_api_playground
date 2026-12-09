import unittest
from datetime import date
from unittest.mock import Mock
from uuid import uuid4
from types import SimpleNamespace
from support import load_test_app
from test_authorization import IsolationDatabase
from backend.assistant import exact_task_read, exact_task_create_with_date, direct_task_action, today_summary, task_read_reply, task_create_reply, AssistantError

class AssistantTests(unittest.TestCase):
    def test_exact_read_and_negation(self):
        self.assertTrue(exact_task_read('Show my tasks?'))
        for value in ('Show my tasks and delete one','Do not show my tasks','How do I show my tasks'):
            self.assertFalse(exact_task_read(value))
        for value in ('Plan only: create a task named X','Do not create a task named X','How do I create a task'):
            self.assertFalse(direct_task_action(value))
        self.assertTrue(direct_task_action('Create a task named QA'))
    def test_dates_and_compound_safety(self):
        self.assertEqual(exact_task_create_with_date('Create a task named QA API Test, high priority, due December 31, 2026.')['due_date'],'2026-12-31')
        self.assertEqual(exact_task_create_with_date('Create a task named QA, due tomorrow', date(2026,12,9))['due_date'],'2026-12-10')
        for text in ('Create a task named QA and mark it done','Create a task named QA, due December 31','Create a task named QA, high priority, low priority','Create a task named QA if absent','Create a task named QA, due 2026-02-30'):
            self.assertIsNone(exact_task_create_with_date(text))
    def test_today_and_no_model_read(self):
        rows=[dict(title='Past',status='todo',priority='normal',due_date='2026-12-08'),dict(title='Done',status='done',priority='normal',due_date='2026-12-08'),dict(title='Today',status='in_progress',priority='high',due_date='2026-12-09')]
        summary=today_summary(rows,date(2026,12,9))
        self.assertEqual((len(summary['overdue']),len(summary['due']),summary['pending'],summary['done']),(1,1,2,1))
        service=Mock();service.rpc.side_effect=[{'agent_enabled':True},{'tasks':rows}]
        text=task_read_reply(service,1,'show my pending tasks')
        self.assertIn('2 matching tasks',text);self.assertNotIn('| Done |',text)
    def test_review_results_not_model_claims(self):
        service=Mock();service.rpc.return_value={'agent_enabled':True,'timezone_name':'UTC','revision':1}
        service.review.return_value={'state':'pending'}
        self.assertIn('No task has been created',task_create_reply(service,1,2,3,'Create task named QA'))
        service.review.return_value={'state':'applied','result':{}}
        with self.assertRaises(AssistantError):task_create_reply(service,1,2,3,'Create task named QA')

class AssistantRouteTests(unittest.TestCase):
    def setUp(self):
        self.module=load_test_app({'TARVX_ASSISTANT_ENABLED':'1'})
        self.module.supabase=IsolationDatabase()
        self.app=self.module.app
        self.client=self.app.test_client()
        self.service=self.app.extensions['tarvx_assistant']
        self.service.rpc=Mock(side_effect=lambda owner,action,**data: {'timezone_name':'Asia/Kolkata','revision':0} if action=='settings' else {'tasks':[]} if action=='tasks' else {'task':{'id':data.get('id')}})
        self.service.review=Mock(return_value={'reviews':[]})
    def login(self):
        with self.client.session_transaction() as s:s.update(user_id=1,username='User',dashboard_csrf='token')
    def test_auth_and_csrf(self):
        for url in ['/tasks','/today','/account/assistant-settings']:
            self.assertEqual(self.client.post(url,data={'csrf_token':'token'}).status_code,302)
        self.service.rpc.assert_not_called()
        self.login()
        for url in ['/tasks','/today','/account/assistant-settings']:
            self.assertEqual(self.client.post(url,data={}).status_code,403)
        self.service.rpc.assert_not_called()
    def test_chat_result_owner_receipt_and_revision(self):
        self.login()
        db=self.module.supabase
        task_id=str(uuid4()); other_id=str(uuid4())
        db.records['conversations']=[dict(id=1,user_id=1),dict(id=2,user_id=2)]
        db.records['messages']=[dict(id=12,conversation_id=1,reply_to_message_id=11,role='ai',
            ai_model_usage={'tarvx_assistant':True,'tarvx_assistant_details':{'kind':'task_read','task_rows':[{'id':task_id}]}})]
        task=dict(id=task_id,revision=4,title='Owned',status='todo',priority='normal',due_date=None)
        self.service.rpc.side_effect=lambda owner,action,**data: {'tasks':[task,dict(task,id=other_id)]} if action=='tasks' else {'task':task}
        url='/assistant/chat-result/1/11'
        self.assertEqual(self.client.get('/assistant/chat-result/2/11').status_code,404)
        self.assertEqual(self.client.get('/assistant/chat-result/1/99').status_code,404)
        self.assertEqual([r['id'] for r in self.client.get(url).json['tasks']],[task_id])
        headers={'X-CSRF-Token':'token'}
        def change(target,rev):
            return self.client.post(url,json=dict(action='task_status',id=target,revision=rev,status='done',operation_id=str(uuid4())),headers=headers)
        self.assertEqual(change(other_id,4).status_code,404)
        self.assertEqual(change(task_id,3).status_code,409)
        self.assertFalse(any(c.args[1]=='task_update' for c in self.service.rpc.call_args_list))
        self.assertEqual(change(task_id,4).status_code,200)
        self.assertEqual(sum(c.args[1]=='task_update' for c in self.service.rpc.call_args_list),1)

    def test_manual_views_and_create(self):
        self.login()
        self.assertEqual(self.client.get('/today').status_code,200)
        self.assertIn(b'No tasks',self.client.get('/tasks').data)
        op=str(uuid4())
        response=self.client.post('/tasks',data=dict(csrf_token='token',action='task_create',operation_id=op,title='Task',status='todo',priority='high',due_date='2026-12-31',user_id=2))
        self.assertEqual(response.status_code,302)
        self.service.rpc.assert_called_with(1,'task_create',operation_id=op,id=op,title='Task',description='',status='todo',priority='high',due_date='2026-12-31')

class AssistantProviderTests(unittest.TestCase):
    def test_native_capability_catalog_and_gemini_roundtrip(self):
        from google.genai import types
        from backend.assistant_provider import NATIVE_MODELS,gemini_first,gemini_finish
        from backend.model_fallback import MODEL_CATALOG
        self.assertEqual(set(NATIVE_MODELS),set(MODEL_CATALOG))
        provider=Mock()
        part=types.Part(function_call=types.FunctionCall(name='list_tasks',args={'status':'all'},id='id-1'),thought_signature=b'opaque')
        content=types.Content(role='model',parts=[part])
        provider.models.generate_content.return_value=SimpleNamespace(candidates=[SimpleNamespace(finish_reason='STOP',content=content)],usage_metadata=None)
        result=gemini_first(provider,'gemini-3.6-flash',[],'What tasks do I have?','Read only')
        config=provider.models.generate_content.call_args.kwargs['config']
        self.assertTrue(config.automatic_function_calling.disable)
        self.assertEqual(config.tool_config.function_calling_config.mode,'ANY')
        gemini_finish(provider,'gemini-3.6-flash',result,result.tool_calls[0],{'tasks':[]},'Read only')
        history=provider.models.generate_content.call_args.kwargs['contents']
        self.assertEqual(history[1].parts[0].thought_signature,b'opaque')
        self.assertEqual(history[2].parts[0].function_response.id,'id-1')
    def test_openai_compatible_native_only_with_tools(self):
        import json
        from unittest.mock import patch
        from backend.assistant import READ_TOOLS
        from backend.groq_provider import GroqProvider
        from backend.openrouter_provider import OpenRouterProvider
        from backend.model_fallback import GROQ_API_MODELS,OPENROUTER_API_MODELS
        for adapter,models,path in [(GroqProvider,GROQ_API_MODELS,'backend.groq_provider'),(OpenRouterProvider,OPENROUTER_API_MODELS,'backend.openrouter_provider')]:
            for model,api in models.items():
                response=Mock(status=200)
                body={'model':api,'choices':[{'finish_reason':'tool_calls','message':{'role':'assistant','content':None,'tool_calls':[{'id':'native1','type':'function','function':{'name':'list_tasks','arguments':'{"status":"all"}'}}]}}]}
                response.read.return_value=json.dumps(body).encode();response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
                opener=Mock();opener.open.return_value=response
                with patch(path+'.build_opener',return_value=opener):
                    result=adapter('offline').generate([],'Task question',model_id=model,tools=READ_TOOLS)
                    self.assertEqual(result.tool_calls,[{'id':'native1','name':'list_tasks','arguments':{'status':'all'}}])
                    wire=json.loads(opener.open.call_args.args[0].data)
                    self.assertEqual(wire['tools'],READ_TOOLS)
                    if adapter==OpenRouterProvider:self.assertEqual(wire['provider'],{'allow_fallbacks':False,'require_parameters':True})
                    ordinary=adapter('offline').generate([],'Task question',model_id=model)
                    self.assertFalse(hasattr(ordinary,'tool_calls'))
    def test_malformed_native_and_read_only_authority(self):
        from backend.assistant import normalize_native_calls,native_task_read
        with self.assertRaises(ValueError):normalize_native_calls({'tool_calls':[{'type':'function','id':'x','function':{'name':'list_tasks','arguments':'[]'}}]},'tool_calls')
        service=Mock();service.rpc.return_value={'agent_enabled':True,'timezone_name':'UTC'}
        send=lambda tools:SimpleNamespace(tool_calls=[{'id':'x','name':'delete_task','arguments':{'status':'all'}}])
        with self.assertRaises(AssistantError):native_task_read(service,1,'Show my tasks',send)
        service.rpc.assert_called_once_with(1,'settings')

class AssistantPlanTests(unittest.TestCase):
    def test_compound_and_conditional(self):
        from backend.assistant import task_plan
        service=Mock()
        ops,pending=task_plan(service,1,'Create three tasks named QA A, QA B and QA C. Mark QA A as completed and tell me what is pending.',date(2026,12,9))
        self.assertTrue(pending);self.assertEqual([d['status'] for _,d in ops],['done','todo','todo'])
        ops,_=task_plan(service,1,'Check whether QA API Test exists. Create it only if absent',date(2026,12,9));self.assertEqual(ops[0][0],'task_conditional')
        service.rpc.assert_not_called()
    def test_memory_batch_revision_and_privacy(self):
        from backend.assistant import memory_plan,exact_memory_capture
        service=Mock();service.memory.return_value={'projects':[{'id':'project-1','name':'Synthetic'}]}
        ops=memory_plan(service,1,'Remember these memories:\n- Global preference: Tea at 7 PM\n- Project Synthetic fact: Python\n- Global preference: Tea at 7 PM')
        self.assertEqual(len(ops),2)
        self.assertEqual(ops[1][1]['project_id'],'project-1')
        self.assertIsNone(exact_memory_capture('Remember that I prefer my API key secret'))
        service.memory.return_value={'entries':[dict(id='memory-1',version=1,category='preference',title='Tea',content='Tea at 7 PM')]}
        ops=memory_plan(service,1,'Correct my preference from 7 PM to 8 PM')
        self.assertEqual(ops[0][1]['content'],'Tea at 8 PM')
        self.assertEqual(ops[0][1]['version'],1)
    def test_chunk_overlap_and_vector_validation(self):
        from backend.assistant_knowledge import chunks_for_text,validate_embeddings
        chunks=chunks_for_text('x'*1200)
        self.assertEqual(chunks[0]['content'][-150:],chunks[1]['content'][:150])
        vec=[1.0]+[0.0]*767
        self.assertEqual(validate_embeddings(SimpleNamespace(embeddings=[SimpleNamespace(values=vec)]),1),[vec])
        for bad in ([0.0]*768,[float('nan')]*768,[1.0]):
            with self.assertRaises(ValueError):validate_embeddings(SimpleNamespace(embeddings=[SimpleNamespace(values=bad)]),1)

class NativeProposalSafetyTests(unittest.TestCase):
    def test_model_proposal_evidence_and_forced_review(self):
        from backend.assistant import verify_model_task_plan, native_task_read_intent
        service=Mock()
        prompt='Add a task about QA API Test with high priority'
        call={'name':'propose_task_action','arguments':{'action':'create','title':'QA API Test','priority':'high','evidence':prompt}}
        ops=verify_model_task_plan(service,1,prompt,date(2026,12,9),[call])
        self.assertEqual(ops[0][1]['title'],'QA API Test')
        for invalid in [{**call['arguments'],'title':'Invented'},{**call['arguments'],'priority':'low'},{**call['arguments'],'action':'delete'}]:
            self.assertEqual(verify_model_task_plan(service,1,prompt,date(2026,12,9),[{'name':'propose_task_action','arguments':invalid}]),[])
        self.assertFalse(native_task_read_intent('What is a task?'))
        self.assertTrue(native_task_read_intent('Which of my tasks are overdue?'))
        service.rpc.return_value={'agent_enabled':True,'timezone_name':'UTC','revision':1}
        service.review.return_value={'state':'pending'}
        answer=task_create_reply(service,1,1,9,prompt,lambda _:ops)
        self.assertIn('requires your approval',answer)
        self.assertTrue(service.review.call_args.kwargs['force_review'])
