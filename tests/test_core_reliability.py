"""QA-01: exact route, bounded credential reads and durable request reconciliation."""
from hashlib import sha256
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from httpx import ConnectError
from backend.assistant import AssistantError, propose_with_receipt
from backend.model_fallback import (
    GROQ_MODEL, MODEL_CATALOG, ModelAttemptsFailed, model_provider,
    resolve_model_attempts, run_model_fallback, AUTO_BACKUP_ORDER, DEFAULT_GEMINI_MODEL,
)
from backend.user_api_keys import KeySettingsError
from test_user_api_keys import service
import test_chat_recovery_readiness as readiness
from support import load_test_app


class CoreFallback(TestCase):
    def test_automatic_model_specific_failures_follow_rank_without_implicit_gemini(self):
        for cap in (3, 6):
            order = resolve_model_attempts(GROQ_MODEL, 'auto', max_attempts=cap)
            self.assertEqual(order, list(AUTO_BACKUP_ORDER[:cap]))
            calls = []
            def invoke(model):
                calls.append(model)
                if len(calls) < cap:
                    exc = RuntimeError()
                    exc.code = 429 if model_provider(model) == 'groq' else 503
                    raise exc
                return SimpleNamespace(text='saved')
            _, used, attempts = run_model_fallback(order, invoke, cap)
            self.assertEqual(calls, order)
            self.assertEqual(used, order[-1])
            self.assertEqual([a['model_id'] for a in attempts], order)
            calls.clear()
            def exhausted(model):
                calls.append(model)
                exc = RuntimeError(); exc.code = 429
                raise exc
            with self.assertRaises(ModelAttemptsFailed):
                run_model_fallback(order, exhausted, cap)
            self.assertEqual(calls, order)

    def test_explicit_custom_cross_provider_429_then_503_then_gemini(self):
        order = resolve_model_attempts(GROQ_MODEL, 'custom', [AUTO_BACKUP_ORDER[1], DEFAULT_GEMINI_MODEL])
        seen = []
        def invoke(model):
            seen.append(model)
            if model != DEFAULT_GEMINI_MODEL:
                exc = RuntimeError(); exc.code = 429 if model_provider(model) == 'groq' else 503
                raise exc
            return SimpleNamespace(text='saved')
        _, used, attempts = run_model_fallback(order, invoke)
        self.assertEqual(seen, order)
        self.assertEqual(used, DEFAULT_GEMINI_MODEL)
        self.assertEqual([a['model_id'] for a in attempts], seen)

    def test_custom_same_provider_never_adds_gemini(self):
        groq = [m for m in MODEL_CATALOG if model_provider(m) == 'groq']
        order = resolve_model_attempts(groq[0], 'custom', groq[1:])
        tried = []
        def fail(model):
            tried.append(model)
            exc = RuntimeError()
            exc.code = 429
            raise exc
        with self.assertRaises(ModelAttemptsFailed):
            run_model_fallback(order, fail)
        self.assertEqual(tried, groq)


class CredentialRetry(TestCase):
    def test_transient_read_retries_without_changing_authority(self):
        keys, db, _ = service()
        original = db.table
        with patch.object(db, 'table', side_effect=[ConnectError('offline'), original('tarvx_provider_keys')]) as read:
            self.assertTrue(keys.read(1).installed)
            self.assertEqual(read.call_count, 2)

    def test_repeated_read_failure_stays_closed(self):
        keys, db, _ = service()
        with patch.object(db, 'table', side_effect=ConnectError('offline')) as read:
            with self.assertRaises(KeySettingsError):
                keys.read(1)
            self.assertEqual(read.call_count, 3)


class ReceiptRead(TestCase):
    def test_lost_ack_reads_matching_receipt_without_replaying_mutation(self):
        svc = Mock()
        svc.review.side_effect = AssistantError('unknown',503)
        data = dict(id=str(uuid4()),conversation_id=2,prompt_id=3,ordinal=0,
                    prompt_text='Extend task QA by three days',settings_revision=1,
                    kind='task_update',task_data={'id':str(uuid4())})
        row = {**data,'user_id':1,'force_review':False,'state':'applied',
               'prompt_sha':sha256(data['prompt_text'].encode()).hexdigest()}
        q = svc.database.return_value.table.return_value
        q.select.return_value = q.eq.return_value = q.limit.return_value = q
        q.execute.return_value.data = [row]
        self.assertEqual(propose_with_receipt(svc,1,**data),row)
        svc.review.assert_called_once()
        q.execute.return_value.data = [{**row,'user_id':2}]
        with self.assertRaises(AssistantError):
            propose_with_receipt(svc,1,**data)
        self.assertEqual(svc.review.call_count,2)


class DispatchStatus(TestCase):
    def setUp(self):
        fixture = readiness.RecoveryReadinessTests()
        fixture.setUp()
        self.client, self.queries = fixture.client, fixture.queries
        self.database = fixture.database
        self.app = fixture.client.application

    def test_exact_completed_and_failed_dispatch(self):
        dispatch = str(uuid4())
        prompt = dict(id=10,conversation_id=5,role='user',status='completed',tarvx_chat_dispatch_id=dispatch)
        answer = dict(id=11,conversation_id=5,role='ai',reply_to_message_id=10)
        query = self.queries['messages']
        path = '/conversation/5/dispatch-status?dispatch_id='+dispatch
        headers = {'X-CSRF-Token':'test-token'}
        query.execute.side_effect = [SimpleNamespace(data=[prompt]),SimpleNamespace(data=[answer])]
        self.assertEqual(self.client.get(path,headers=headers).json['state'],'saved')
        query.execute.side_effect = [SimpleNamespace(data=[{**prompt,'status':'failed'}])]
        self.assertEqual(self.client.get(path,headers=headers).json['state'],'failed')
        query.execute.side_effect = [SimpleNamespace(data=[{**prompt,'status':'pending'}])]
        self.assertEqual(self.client.get(path,headers=headers).json['state'],'pending')
        query.execute.side_effect = [SimpleNamespace(data=[])]
        self.assertEqual(self.client.get(path,headers=headers).json['state'],'unknown')

    def test_failed_chat_with_committed_action_is_not_replayable(self):
        dispatch = str(uuid4())
        self.app.config['TARVX_ASSISTANT_ENABLED'] = True
        review = Mock()
        review.select.return_value = review.eq.return_value = review.limit.return_value = review
        review.execute.return_value.data = [
            dict(id=str(uuid4()),user_id=7,conversation_id=5,prompt_id=10,state='applied')]
        self.queries['tarvx_assistant_task_reviews'] = review
        self.queries['messages'].execute.return_value.data = [
            dict(id=10,conversation_id=5,role='user',status='failed',tarvx_chat_dispatch_id=dispatch)]
        response = self.client.get('/conversation/5/dispatch-status?dispatch_id='+dispatch,
                                   headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(response.json['state'],'unknown')
        self.assertEqual(response.json['committed_actions'],1)
        review.execute.return_value.data[0]['user_id'] = 8
        self.assertEqual(self.client.get('/conversation/5/dispatch-status?dispatch_id='+dispatch,
                                         headers={'X-CSRF-Token':'test-token'}).status_code,503)

    def test_rejected_receipts_are_safe_failed_but_missing_reply_commits_remain_unknown(self):
        dispatch=str(uuid4())
        self.app.config['TARVX_ASSISTANT_ENABLED']=True
        review=Mock()
        review.select.return_value=review.eq.return_value=review.limit.return_value=review
        receipt=dict(id=str(uuid4()),user_id=7,conversation_id=5,prompt_id=10,state='rejected')
        review.execute.return_value.data=[receipt]
        self.queries['tarvx_assistant_task_reviews']=review
        prompt=dict(id=10,conversation_id=5,role='user',status='failed',tarvx_chat_dispatch_id=dispatch)
        query=self.queries['messages']
        path='/conversation/5/dispatch-status?dispatch_id='+dispatch
        headers={'X-CSRF-Token':'test-token'}
        query.execute.return_value.data=[prompt]
        self.assertEqual(self.client.get(path,headers=headers).json['state'],'failed')
        receipt['state']='pending'
        self.assertEqual(self.client.get(path,headers=headers).json['state'],'unknown')
        receipt['state']='applied'
        query.execute.side_effect=[SimpleNamespace(data=[{**prompt,'status':'completed'}]), SimpleNamespace(data=[])]
        result=self.client.get(path,headers=headers).json
        self.assertEqual(result['state'],'unknown')
        self.assertEqual(result['committed_actions'],1)
        query.execute.side_effect=[SimpleNamespace(data=[prompt,prompt])]
        self.assertEqual(self.client.get(path,headers=headers).status_code,503)



class CompletionRead(TestCase):
    def test_lost_completion_ack_requires_exact_link_and_text(self):
        module = load_test_app()
        db = Mock()
        q = db.table.return_value
        q.select.return_value = q.eq.return_value = q.limit.return_value = q
        q.execute.side_effect = [
            SimpleNamespace(data=[dict(id=10,role='user',status='completed')]),
            SimpleNamespace(data=[dict(id=11,role='ai',status='completed',reply_to_message_id=10,content='verified reply')]),
        ]
        with patch.object(module,'supabase',db), patch.object(module,'require_owned_conversation') as owned:
            self.assertTrue(module.confirmed_chat_completion(7,5,10,'verified reply'))
            owned.assert_called_once_with(5,7)
            q.execute.side_effect = [
                SimpleNamespace(data=[dict(id=10,role='user',status='completed')]),
                SimpleNamespace(data=[dict(id=11,role='ai',status='completed',reply_to_message_id=99,content='verified reply')]),
            ]
            self.assertFalse(module.confirmed_chat_completion(7,5,10,'verified reply'))
