"""Offline HTTP, provider context, and cross-request state regressions."""
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from postgrest.exceptions import APIError

from backend.model_fallback import model_provider, AUTO_BACKUP_ORDER
from regeneration_fixture import RegenerationDatabase
from support import load_test_app, routing_fields
from test_authorization import IsolationDatabase


class RegenerationTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = self.module.supabase = RegenerationDatabase()
        self.module.client = Mock()
        self.module.client.chats.create.side_effect = self.provider
        self.calls = []
        for cid, uid in ((1, 1), (2, 1), (3, 2)):
            self.db.records["conversations"].append(dict(
                id=cid, user_id=uid, title=f"Chat {cid}", model_id="gemini-3.6-flash",
                fallback_mode="off", fallback_models=[], created_at="2026-11-08T00:00:00Z",
                is_archived=cid == 2,
            ))
            self.db.records["messages"] += [
                dict(id=cid*10, role="user", status="completed", content=f"prompt {cid}",
                     created_at="2026-11-08T00:00:00Z", conversation_id=cid),
                dict(id=cid*10+1, role="ai", status=None, content=f"original {cid}",
                     created_at="2026-11-08T00:01:00Z", conversation_id=cid),
            ]
        self.user = self.client(1)

    def client(self, uid):
        client = self.module.app.test_client()
        with client.session_transaction() as session:
            session.update(user_id=uid, dashboard_csrf="test-token")
        return client

    def provider(self, model, history):
        def send(prompt):
            self.calls.append((model, [(row.role, row.parts[0].text) for row in history], prompt))
            return SimpleNamespace(text=f"Variant **answer** {len(self.calls)}", model_version="model-test",
                                   usage_metadata=SimpleNamespace(total_token_count=12))
        return SimpleNamespace(send_message=send)

    def post(self, cid=1, aid=11, rid=None, client=None, **extra):
        return (client or self.user).post(f"/conversation/{cid}/regeneration",
            json={**routing_fields(self.module,client=client or self.user),"answer_id": aid, "request_id": rid or str(uuid4()), **extra},
            headers={"X-CSRF-Token": "test-token"})

    def status(self, cid=1, rid=None):
        return self.user.get(f"/conversation/{cid}/regeneration" + (f"?request_id={rid}" if rid else ""),
                             headers={"X-CSRF-Token": "test-token"}).json

    def select(self, rid, aid=11):
        return self.user.post("/conversation/1/regeneration/selection", json={"answer_id": aid, "version_id": rid},
                              headers={"X-CSRF-Token": "test-token"})

    def send(self, cid, prompt="follow-up", client=None):
        return (client or self.user).post("/", data={**routing_fields(self.module),"conversation_id": cid, "prompt": prompt,
                                                     "csrf_token": "test-token", "model_id": "gemini-3.6-flash"})

    def test_versions_and_frozen_provider_context(self):
        rid = str(uuid4())
        self.assertEqual(self.post(rid=rid).json["state"], "saved")
        self.assertEqual(self.post(rid=rid).status_code, 409)
        self.assertEqual(self.post().status_code, 200)
        self.assertEqual([v["version_number"] for v in self.status()["versions"]["11"]], [1, 2, 3])
        self.assertEqual(len(self.db.records["messages"]), 6)
        self.assertEqual(self.db.records["messages"][1]["content"], "original 1")
        self.assertEqual([call[1:] for call in self.calls], [([], "prompt 1"), ([], "prompt 1")])
        self.assertEqual(self.select(rid).status_code, 200)
        self.assertEqual(self.send(1).status_code, 200)
        self.assertEqual(self.calls[-1][1], [("user","prompt 1"), ("model","Variant **answer** 1")])
        self.assertEqual(self.select(None).status_code, 409)
        self.assertEqual(self.post().status_code, 409)
        self.assertEqual(self.post(aid=int(self.status()["answer_id"])).status_code, 200)
        self.assertEqual(self.calls[-1][1:], ([("user","prompt 1"), ("model","Variant **answer** 1")], "follow-up"))

    def test_atomic_scope_and_send_conflicts(self):
        started, release = Event(), Event()
        real = self.provider
        def blocking(model, history):
            chat = real(model, history)
            def send(prompt):
                if prompt == "prompt 1":
                    started.set()
                    if not release.wait(8):
                        raise RuntimeError("synthetic worker gate expired")
                return chat.send_message(prompt)
            return SimpleNamespace(send_message=send)
        self.module.client.chats.create.side_effect = blocking
        with ThreadPoolExecutor(2) as workers:
            first = workers.submit(lambda: self.post(client=self.client(1)))
            try:
                self.assertTrue(started.wait(5))
                self.assertEqual(self.post(2, 21).status_code, 409)
                self.assertEqual(self.send(1).json["error_code"], "request_in_progress")
                self.assertEqual(self.send(2).status_code, 200)
                self.assertEqual(self.post(3, 31, client=self.client(2)).status_code, 200)
            finally:
                release.set()
            self.assertEqual(first.result().status_code, 200)
        self.assertCountEqual([call[2] for call in self.calls], ["prompt 1", "follow-up", "prompt 3"])

    def test_lost_finish_response_rechecks_saved_without_replay(self):
        rid = str(uuid4())
        self.db.lose_finish_response = 2
        self.assertEqual(self.post(rid=rid).json["state"], "unknown")
        self.assertEqual(self.status(rid=rid)["requested"], "saved")
        self.assertEqual(len(self.status()["versions"]["11"]), 2)
        self.assertEqual(len(self.calls), 1)

    def test_manual_recovery_cooldown_and_late_fencing(self):
        old, new = str(uuid4()), str(uuid4())
        self.assertEqual(self.db.operation("claim", 1, 1, 11, old)["state"], "claimed")
        self.assertEqual(self.status()["active"]["state"], "running")
        self.db.clock = 359
        self.assertEqual(self.post(replace=old, acknowledged=True).status_code, 409)
        self.db.clock = 360
        self.assertEqual(self.post(replace=old, acknowledged=True).status_code, 409)
        self.assertTrue(self.status()["active"]["can_retry"])
        self.assertEqual(self.post(replace=old).status_code, 400)
        started, release = Event(), Event()
        def blocking(model, history):
            chat = self.provider(model, history)
            def send(prompt):
                started.set()
                if not release.wait(8):
                    raise RuntimeError("synthetic worker gate expired")
                return chat.send_message(prompt)
            return SimpleNamespace(send_message=send)
        self.module.client.chats.create.side_effect = blocking
        with ThreadPoolExecutor(1) as worker:
            retry = worker.submit(lambda: self.post(rid=new, replace=old, acknowledged=True, client=self.client(1)))
            try:
                self.assertTrue(started.wait(5))
                self.assertEqual(self.db.operation("finish", 1, rid=old, outcome="saved", payload={
                    "content": "late result", "ai_model_usage": {"total_token_count": 20},
                })["state"], "superseded")
                self.assertEqual(self.status()["active"]["id"], new)
                self.assertEqual(self.send(1).status_code, 409)
            finally:
                release.set()
            self.assertEqual(retry.result().status_code, 200)
        self.assertEqual(self.status(rid=old)["requested"], "superseded")
        self.assertEqual([row["content"] for row in self.status()["versions"]["11"]], ["original 1", "Variant **answer** 1"])
        self.assertEqual(len(self.calls), 1)

    def test_failures_and_security_keep_original_safe(self):
        self.assertEqual(self.post(3, 31).status_code, 404)
        self.assertEqual(self.post(aid=999).status_code, 409)
        self.assertEqual(self.user.post("/conversation/1/regeneration", json={}).status_code, 403)
        self.assertEqual(self.user.get("/conversation/1/regeneration").status_code, 403)
        self.assertEqual(self.module.app.test_client().post("/conversation/1/regeneration", json={}).status_code, 401)
        self.module.client.chats.create.side_effect = None
        self.module.client.chats.create.return_value.send_message.side_effect = TimeoutError("private")
        self.assertEqual(self.post().json["state"], "unknown")
        self.assertEqual(self.post().status_code, 409)
        self.assertEqual(self.module.client.chats.create.return_value.send_message.call_count, 1)
        self.assertFalse(self.status()["versions"])
        self.assertEqual(self.db.records["messages"][1]["content"], "original 1")

    def test_no_eligibility_after_pending_or_failed_prompt(self):
        for state in ("pending", "failed"):
            with self.subTest(state=state):
                self.db.records["messages"].append(dict(
                    id=99, conversation_id=1, role="user", status=state,
                    created_at="2026-11-08T00:02:00Z", content="newer prompt",
                ))
                self.assertIsNone(self.status()["answer_id"])
                self.assertEqual(self.post().status_code, 409)
                self.db.records["messages"].pop()
        self.assertFalse(self.calls)

    def test_database_write_failure_does_not_replay_or_displace_original(self):
        self.db.fail_finish = True
        self.assertEqual(self.post().json["state"], "unknown")
        self.assertEqual(self.post().status_code, 409)
        self.assertEqual(len(self.calls), 1)
        self.assertFalse(self.status()["versions"])
        self.db.clock = 360
        self.assertTrue(self.status()["active"]["can_retry"])

    def test_empty_reply_and_missing_migration(self):
        self.module.client.chats.create.side_effect = None
        self.module.client.chats.create.return_value.send_message.return_value = SimpleNamespace(text="")
        self.assertEqual(self.post().json["state"], "failed")
        self.assertFalse(self.status()["active"])
        legacy = IsolationDatabase()
        legacy.records["conversations"] = self.db.records["conversations"]
        legacy.records["messages"] = self.db.records["messages"]
        self.module.supabase = legacy
        self.assertEqual(self.post().status_code, 503)
        self.assertEqual(self.status()["state"], "unavailable")
        self.assertIn(b"original 1", self.user.get("/?conversation_id=1").data)

    def test_status_distinguishes_missing_contract_and_temporary_failure(self):
        original = self.db.rpc
        for failure, code in (
            (TimeoutError(), "regeneration_status_unverified"),
            (APIError({"code": "PGRST202", "message": "Missing status RPC"}), "regeneration_schema_missing"),
        ):
            def checked_rpc(name, params):
                if name == "tarvx_regen_status":
                    raise failure
                return original(name, params)

            with patch.object(self.db, "rpc", side_effect=checked_rpc):
                status = self.status()
                self.assertEqual(status["error_code"], code)
                self.assertTrue(status["send_safe"])
                self.assertFalse(self.status(rid=str(uuid4()))["send_safe"])
                self.assertFalse(self.status(cid=3)["send_safe"])
                active = dict(user_id=1, conversation_id=1, state="unknown", request_id=str(uuid4()))
                self.db.claims.append(active)
                try:
                    self.assertFalse(self.status()["send_safe"])
                    self.assertEqual(self.send(1).status_code, 409)
                finally:
                    self.db.claims.remove(active)
        self.assertEqual(self.send(1).status_code, 200)
        self.assertEqual(self.status()["state"], "ready")

    def test_history_read_failure_rechecks_owned_pending_state_without_enabling_regeneration(self):
        with patch("backend.response_regeneration.fetch_pages", side_effect=TimeoutError()):
            status = self.status()
            self.assertEqual(status["error_code"], "regeneration_status_unverified")
            self.assertTrue(status["send_safe"])
            self.assertFalse(self.status(rid=str(uuid4()))["send_safe"])
            self.assertEqual(self.status(cid=3)["state"], "missing")
            self.db.records["messages"].append(dict(id=99, conversation_id=1, role="user",
                                                   content="Held send", status="pending"))
            try:
                self.assertFalse(self.status()["send_safe"])
            finally:
                self.db.records["messages"].pop()
        self.assertEqual(self.status()["state"], "ready")
        self.assertFalse(self.calls)

    def test_effective_search_export_formats_and_usage(self):
        self.assertEqual(self.post().status_code, 200)
        search = self.user.get("/search-messages?q=variant&role=ai").json
        self.assertEqual(search["matches"][0]["message_id"], 11)
        self.assertEqual(self.user.get("/search-messages?q=original%201&role=ai").json["conversation_ids"], [])
        root = "/export-conversation/1?format="
        for mode in ("clean", "successful", "complete"):
            for fmt in ("json", "md", "txt", "pdf"):
                result = self.user.get(root+fmt+"&mode="+mode)
                self.assertEqual(result.status_code, 200)
                if fmt == "json":
                    self.assertEqual([row["content"] for row in result.json["messages"]],
                        ["prompt 1"] + (["original 1"] if mode == "complete" else []) + ["Variant **answer** 1"])
                elif fmt == "pdf":
                    self.assertTrue(result.data.startswith(b"%PDF"))
                elif mode == "complete":
                    self.assertIn(b"Version 2", result.data)
        chosen = self.user.post(root+"json&mode=complete", data={
            "csrf_token":"test-token", "selection":"selected", "group_ids":"10",
        }).json
        self.assertEqual([row["content"] for row in chosen["messages"]],
                         ["prompt 1", "original 1", "Variant **answer** 1"])
        self.assertEqual([row.get("version_number") for row in chosen["messages"]], [None, 1, 2])
        self.assertIn(b"Response regeneration usage", self.user.get("/dashboard?tab=overview&period=all").data)
        self.assertNotIn(b"Response regeneration usage", self.user.get("/dashboard?tab=analytics&period=all").data)
        report = self.user.get("/dashboard/export?format=json&period=all").json
        self.assertEqual(report["regeneration_usage"]["known_tokens"], 12)
        self.assertEqual(len(self.db.records["messages"]), 6)
        self.assertEqual(self.user.post("/delete-conversation/1", data={"csrf_token":"test-token"}).status_code, 302)
        self.assertFalse(self.db.claims)


class MultiProviderRegenerationTests(TestCase):
    """UI_12: real HTTP handlers/adapters, synthetic credentials and transactional RPC model."""
    def setUp(self):
        from test_exchange_edits import ExchangeEditTests
        from test_regeneration_lifetime import ProtocolModel
        from unittest.mock import patch
        self.fixture = ExchangeEditTests()
        self.fixture.module = load_test_app({'TARVX_REGEN_LIFETIME_ENABLED':'1',
            'GROQ_API_KEY':'offline-groq', 'OPENROUTER_API_KEY':'offline-openrouter'})
        self.fixture.setUp()
        self.module, self.db, self.user = self.fixture.module, self.fixture.db, self.fixture.user
        self.protocol = ProtocolModel(self.db)
        original = self.db.rpc
        def rpc(name, params):
            if name == 'tarvx_regen_lifetime_status':
                return original('tarvx_regen_status', params)
            if name.startswith('tarvx_regen_lifetime_'):
                def execute():
                    result=self.protocol.call(name.removeprefix('tarvx_regen_'),**params)
                    if name=='tarvx_regen_lifetime_finish' and self.db.lose_finish_response:
                        self.db.lose_finish_response-=1
                        raise OSError('Synthetic lost finish acknowledgement')
                    return SimpleNamespace(data=result)
                return SimpleNamespace(execute=execute)
            return original(name, params)
        self.db.rpc = rpc
        self.calls, self.failures = [], {}
        self.hook = lambda model: None
        def generate(model, history, prompt, tone=None):
            self.calls.append((model, history, prompt, tone))
            self.hook(model)
            if model in self.failures: raise self.failures[model]
            return SimpleNamespace(text='Completed '+model, model_version=model,
                                   usage_metadata=SimpleNamespace(total_token_count=9))
        self.module.client.chats.create.side_effect = lambda model,history,**kw:SimpleNamespace(
            send_message=lambda prompt:generate(model,[(p.role,p.parts[0].text) for p in history],prompt,kw.get('config')))
        for provider in (self.module.groq_client, self.module.openrouter_client):
            mock = patch.object(provider, 'generate', side_effect=lambda history,prompt,tone,model_id:generate(
                model_id,[(p['role'],p['content']) for p in history],prompt,tone))
            mock.start(); self.addCleanup(mock.stop)
        self.db.records['messages'] = [
            dict(id=10,conversation_id=1,role='user',status='completed',content='Earlier',verified_prompt=True),
            dict(id=11,conversation_id=1,role='ai',status=None,content='Earlier answer',reply_to_message_id=10),
            dict(id=20,conversation_id=1,role='user',status='completed',content='Target',verified_prompt=True),
            dict(id=21,conversation_id=1,role='ai',status=None,content='Original answer',reply_to_message_id=20),
            dict(id=30,conversation_id=3,role='user',status='completed',content='FOREIGN'),
            dict(id=31,conversation_id=3,role='ai',status=None,content='SECRET',reply_to_message_id=30)]
        self.models = list(AUTO_BACKUP_ORDER)

    def configure(self, order=None, mode='custom', cap=3):
        order=order or self.models[:cap]
        self.db.records['users'][0].update(default_model_id=order[0],default_fallback_mode=mode,
            default_fallback_models=order[1:] if mode=='custom' else [],default_fallback_max_attempts=cap)
        return self.module.global_routing.current(1)[2]

    def post(self, editing=False, **extra):
        payload = {'prompt_id':20,'prompt':'Changed target','revision_id':None} if editing else {'answer_id':21}
        payload.update(request_id=str(uuid4()))
        payload.update(extra)
        return self.fixture.post('/edit' if editing else '', **payload)

    def failure(self, code):
        error=RuntimeError('PRIVATE provider body');error.code=code;return error

    def assert_saved(self, response, order, editing=False):
        self.assertEqual(response.status_code,200,response.json)
        self.assertEqual(response.json['state'],'saved')
        self.assertEqual([c[0] for c in self.calls],order)
        for model,history,prompt,_ in self.calls:
            role='model' if model.startswith('gemini') else 'assistant'
            self.assertEqual(history,[('user','Earlier'),(role,'Earlier answer')])
            self.assertEqual(prompt,'Changed target' if editing else 'Target')
        saved=self.db.claims[-1]
        self.assertEqual(saved['ai_model_id'],order[-1]);self.assertEqual(saved['ai_preferred_model_id'],order[0])
        self.assertEqual([a['model_id'] for a in saved['ai_model_attempts']],order)
        self.assertEqual(saved['ai_model_usage'],{'total_token_count':9})
        self.assertEqual(len(self.db.records['messages']),6)
        self.assertEqual(self.db.records['messages'][3]['content'],'Original answer')

    def test_off_each_of_nine_models_both_operations_and_original_provider_irrelevant(self):
        for editing in (False,True):
            for model in self.models:
                with self.subTest(editing=editing,model=model):
                    self.setUp();self.configure([model],mode='off',cap=6)
                    self.assert_saved(self.post(editing),[model],editing)
                    self.assertEqual(self.protocol.calls[1][1]['cap'],1)

    def test_automatic_exact_three_and_six_routes_both_operations(self):
        for cap in (3,6):
            for editing in (False,True):
                with self.subTest(cap=cap,editing=editing):
                    self.setUp();order=self.configure(mode='auto',cap=cap)[:cap]
                    self.failures={m:self.failure(429) for m in order[:-1]}
                    self.assert_saved(self.post(editing),order,editing)
                    self.assertEqual(order, list(AUTO_BACKUP_ORDER[:cap]))
                    self.assertNotIn("gemini", {model_provider(m) for m in order})

    def test_quota_skips_preserve_regeneration_order_and_attempt_trail(self):
        from support import PermissiveUsageDatabase
        for editing in (False, True):
            with self.subTest(editing=editing):
                self.setUp()
                order = self.configure(mode='auto', cap=3)
                quota = PermissiveUsageDatabase()
                quota.blocked[order[1]] = 'openrouter_user'
                self.module.app.extensions['shared_usage'].database = lambda: quota
                self.assertEqual(len(order), 3)
                self.failures = {order[0]: self.failure(429)}
                self.assert_saved(self.post(editing), [order[0], order[2]], editing)
                self.assertEqual([fields['model'] for name, fields in self.protocol.calls
                                  if name == 'lifetime_step' and fields['phase'] == 'skip'], [order[1]])

    def test_custom_all_provider_orders_and_success_at_every_position(self):
        from itertools import permutations
        from backend.model_fallback import model_provider
        representatives=[next(m for m in self.models if model_provider(m)==p) for p in ('gemini','groq','openrouter')]
        for editing in (False,True):
            for order in permutations(representatives):
                for winner in range(3):
                    with self.subTest(editing=editing,order=order,winner=winner):
                        self.setUp();self.configure(list(order))
                        self.failures={m:self.failure(503) for m in order[:winner]}
                        self.assert_saved(self.post(editing),list(order[:winner+1]),editing)

    def test_unsafe_and_uncertain_results_never_fall_back_or_expose_provider_body(self):
        for editing in (False,True):
            for code in (400,401,402,403,422,None):
                self.setUp();order=self.configure();self.failures[order[0]]=self.failure(code)
                response=self.post(editing)
                self.assertEqual(len(self.calls),1);self.assertNotIn('PRIVATE',str(response.json))
                self.assertEqual(response.json['state'],'unknown' if code is None else 'failed')
                self.assertEqual(self.db.records['messages'][3]['content'],'Original answer')

    def test_exhaustion_is_failed_without_selectable_version(self):
        for editing in (False,True):
            self.setUp();order=self.configure(mode='auto',cap=6)
            self.failures={m:self.failure(404) for m in order}
            self.assertEqual(self.post(editing).json['state'],'failed')
            self.assertEqual(len(self.calls),6);self.assertFalse(self.db.claims[-1]['selected'])

    def test_recipient_revision_and_file_grant_checks_precede_claim(self):
        for extra in ({'confirmed_models':[]},{'confirmed_models':['paid/model']},
                      {'routing_revision':999},{'credential_revision':'stale'},
                      {'workspace_grant':str(uuid4())},{'workspace_expected':True}):
            for editing in (False,True):
                self.setUp();self.configure()
                response=self.post(editing,**extra)
                self.assertEqual(response.status_code,409,response.json)
                self.assertEqual(self.calls,[]);self.assertEqual(self.db.claims,[])

    def test_foreign_conversation_and_foreign_target_cannot_dispatch(self):
        self.configure()
        for kwargs in ({'cid':3},{'answer_id':31}):
            response=self.fixture.post('',answer_id=kwargs.get('answer_id',21),cid=kwargs.get('cid',1),request_id=str(uuid4()))
            self.assertIn(response.status_code,(404,409));self.assertEqual(self.calls,[])

    def test_route_changes_during_attempt_stop_next_provider(self):
        order=self.configure();self.failures[order[0]]=self.failure(429)
        self.hook=lambda _:self.db.records['users'][0].update(model_routing_revision=2)
        self.post();self.assertEqual([c[0] for c in self.calls],[order[0]])
        self.assertNotEqual(self.db.claims[-1]['state'],'saved')

    def test_missing_protocol_never_downgrades(self):
        self.configure();self.protocol.fail='lifetime_contract'
        self.assertEqual(self.post().status_code,503)
        self.assertEqual(self.calls,[]);self.assertEqual(self.db.claims,[])

    def test_selected_edited_revision_is_used_for_next_regeneration(self):
        model=self.models[0];self.configure([model],mode='off')
        self.assertEqual(self.post(True).json['state'],'saved')
        revision=self.db.claims[-1]['request_id'];self.calls.clear()
        result=self.post(revision_id=revision)
        self.assertEqual(result.json['state'],'saved',result.json)
        self.assertEqual(self.calls[0][2],'Changed target')
        self.assertEqual(self.calls[0][1],[('user','Earlier'),('assistant','Earlier answer')])

    def test_lost_finish_ack_status_confirms_without_duplicate_provider_execution(self):
        self.configure([self.models[0]],mode='off');rid=str(uuid4());self.db.lose_finish_response=2
        self.assertEqual(self.post(request_id=rid).json['state'],'unknown')
        status=self.user.get('/conversation/1/regeneration?request_id='+rid,headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(status.json['requested'],'saved');self.assertEqual(status.json['lifetime_protocol'],1)
        self.assertEqual(len(self.calls),1)

    def test_key_revision_change_blocks_next_attempt(self):
        from unittest.mock import patch
        order=self.configure();self.failures[order[0]]=self.failure(429)
        original=self.module.key_service.read
        def read(uid):
            state=original(uid)
            if self.calls:state.revision='b'*64
            return state
        with patch.object(self.module.key_service,'read',side_effect=read):self.post()
        self.assertEqual([c[0] for c in self.calls],[order[0]])
        self.assertNotEqual(self.db.claims[-1]['state'],'saved')

    def test_cancellation_during_provider_execution_blocks_backup_and_publication(self):
        order=self.configure();self.failures[order[0]]=self.failure(429)
        def cancel(_):
            operation=self.db.claims[-1]
            result=self.db.operation('cancel_edit',uid=1,cid=1,aid=21,rid=operation['request_id'])
            self.assertEqual(result['cancel_result'],'discarded')
        self.hook=cancel
        response=self.post(True)
        self.assertNotEqual(response.json['state'],'saved')
        self.assertEqual([c[0] for c in self.calls],[order[0]])
        self.assertEqual(self.db.records['messages'][3]['content'],'Original answer')

    def test_history_cutoff_paging_effective_edits_and_future_rows(self):
        from backend.conversation_history import load_groq_history,load_provider_history
        from unittest.mock import patch
        self.configure([self.models[0]],mode='off')
        # Target is the second exchange; completed later rows must never enter its context.
        self.db.records['messages'] += [
            dict(id=40,conversation_id=1,role='user',status='completed',content='FUTURE'),
            dict(id=41,conversation_id=1,role='ai',status=None,content='LATER ANSWER',reply_to_message_id=40)]
        with patch('backend.conversation_history.PAGE_SIZE',1):
            actual=load_groq_history(self.db,1,1,before_id=20)
            self.assertEqual(actual,[{'role':'user','content':'Earlier'},{'role':'assistant','content':'Earlier answer'}])
            gemini=load_provider_history(self.db,1,1,self.module.types,before_id=20)
            self.assertEqual([(v.role,v.parts[0].text) for v in gemini],[('user','Earlier'),('model','Earlier answer')])
            with self.assertRaises(PermissionError):load_groq_history(self.db,3,1,before_id=40)

    def test_personal_credentials_are_used_for_both_operations_without_tarvx_fallback(self):
        from test_user_api_keys import service,mutate,KEY
        from backend.model_fallback import model_provider
        for editing in (False,True):
            for provider in ('gemini','groq','openrouter'):
                self.setUp();keys,_,_=service()
                for name in ('gemini','groq','openrouter'):mutate(keys,name,'authorize',key=KEY)
                self.module.key_service.database=keys.database
                self.module.key_service.environment=keys.environment
                self.module.key_service.app_available=keys.app_available
                personal_clients={'gemini':self.module.client,'groq':self.module.groq_client,'openrouter':self.module.openrouter_client}
                self.module.key_service.personal_client=Mock(side_effect=lambda name,key:personal_clients[name])
                self.module.key_service.app_clients=Mock(side_effect=AssertionError('Personal text must never use TARVX credentials'))
                model=next(m for m in self.models if model_provider(m)==provider)
                self.configure([model],mode='off');self.assert_saved(self.post(editing),[model],editing)
                self.module.key_service.personal_client.assert_called_once_with(provider,KEY)
                self.module.key_service.app_clients.assert_not_called()
                # A rejected personal request cannot switch to the TARVX key or another model.
                self.calls.clear();self.failures[model]=self.failure(403)
                result=self.post(False,revision_id=self.db.claims[-1]['request_id'] if editing else None)
                self.assertNotEqual(result.json['state'],'saved');self.assertEqual([c[0] for c in self.calls],[model])
                self.module.key_service.app_clients.assert_not_called()


class RegenerationBrowserFixtureTests(TestCase):
    def test_legacy_and_protected_browser_fixtures_start_without_real_services(self):
        import importlib.util
        from pathlib import Path
        spec=importlib.util.spec_from_file_location('ui12_browser_fixture',Path(__file__).parent/'browser/server.py')
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        for options in ({'regeneration':True},{'exchanges':True},
                        {'exchanges':True,'groq':True,'openrouter':True,'mixed':True}):
            with self.subTest(options=options):
                app=module.create_app(**options);client=app.test_client()
                with client.session_transaction() as session:
                    session.update(user_id=1,dashboard_csrf='offline-fixture')
                status=client.get('/conversation/1/regeneration',headers={'X-CSRF-Token':'offline-fixture'})
                self.assertEqual(status.status_code,200,status.json)
                self.assertEqual(status.json['lifetime_protocol'],1 if options.get('groq') else 0)
