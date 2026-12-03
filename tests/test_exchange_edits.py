"""Exercise the real Flask routes with an offline exchange database contract."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Event
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock
from uuid import uuid4

from exchange_fixture import ExchangeDatabase
from support import load_test_app, routing_fields


class ExchangeEditTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = self.module.supabase = ExchangeDatabase()
        self.module.client = Mock()
        self.module.client.chats.create.side_effect = self.provider
        self.calls = []
        for cid, uid in [(1, 1), (2, 1), (3, 2)]:
            self.db.records["conversations"].append(dict(
                id=cid, user_id=uid, title=f"Chat {cid}", model_id="gemini-3.6-flash",
                fallback_mode="off", fallback_models=[], is_pinned=cid == 1, is_archived=cid == 2,
                created_at="2026-11-09T01:00:00Z"))
        self.user = self.client(1)

    def client(self, uid):
        client = self.module.app.test_client()
        with client.session_transaction() as session:
            session.update(user_id=uid, dashboard_csrf="test-token")
        return client

    def provider(self, model, history):
        def send(prompt):
            self.calls.append((prompt, [(row.role, row.parts[0].text) for row in history]))
            return SimpleNamespace(text=f"Answer to {prompt}", model_version="offline",
                                   usage_metadata=SimpleNamespace(total_token_count=12))
        return SimpleNamespace(send_message=send)

    def post(self, action="", cid=1, client=None, **payload):
        return (client or self.user).post(f"/conversation/{cid}/regeneration{action}",
                                         json={**routing_fields(self.module,client=client or self.user),**payload}, headers={"X-CSRF-Token": "test-token"})

    def send(self, prompt, cid=1, client=None):
        response = (client or self.user).post("/", data={**routing_fields(self.module,client=client or self.user),"conversation_id": cid, "prompt": prompt,
            "csrf_token": "test-token", "model_id": "gemini-3.6-flash"})
        self.assertEqual(response.status_code, 200, response.json)
        pid = int(response.json["user_message_id"])
        answer = next(row for row in self.db.records["messages"] if row.get("reply_to_message_id") == pid)
        self.assertEqual(answer["ai_model_version"], "offline")
        return pid, answer["id"]

    def edit(self, pid, prompt, revision=None, cid=1, rid=None, client=None, **extra):
        return self.post("/edit", cid, client, prompt_id=str(pid), prompt=prompt, revision_id=revision,
                         request_id=rid or str(uuid4()), **extra)

    def status(self, cid=1):
        return self.user.get(f"/conversation/{cid}/regeneration",
                             headers={"X-CSRF-Token": "test-token"}).json

    def test_effective_pair_versions_exports_search_and_usage(self):
        self.send("earlier")
        pid, aid = self.send("original")
        original_variant, edited, edited_variant = (str(uuid4()) for _ in range(3))
        self.assertEqual(self.post(answer_id=aid, request_id=original_variant).json["state"], "saved")
        self.assertEqual(self.edit(pid, "edited keyword", rid=edited).json["state"], "saved")
        self.assertEqual(self.calls[-1], ("edited keyword", [("user","earlier"), ("model","Answer to earlier")]))
        self.assertEqual(self.post(answer_id=aid, request_id=edited_variant, revision_id=edited).json["state"], "saved")
        self.assertEqual(self.calls[-1][0], "edited keyword")
        pair = self.status()["exchanges"][str(aid)]
        self.assertEqual([[v["version_id"] for v in r["answers"]] for r in pair["revisions"]],
                         [[None, original_variant], [None, edited_variant]])
        self.assertEqual(len(self.db.records["messages"]), 4)
        self.assertIn(b"edited keyword", self.user.get("/?conversation_id=1").data)
        self.assertEqual(self.user.get("/search-messages?q=edited%20keyword&role=user").json["matches"][0]["message_id"], pid)
        self.assertFalse(self.user.get("/search-messages?q=original").json["matches"])
        root = "/export-conversation/1?format="
        for mode in ("clean", "successful", "complete"):
            for fmt in ("txt", "md", "pdf", "json"):
                result = self.user.get(root+fmt+"&mode="+mode)
                self.assertEqual(result.status_code, 200)
                if fmt == "pdf":
                    self.assertTrue(result.data.startswith(b"%PDF"))
                elif fmt == "json":
                    contents = [row["content"] for row in result.json["messages"]]
                    self.assertEqual(contents.count("edited keyword"), 1)
                    self.assertEqual("original" in contents, mode == "complete")
                elif mode == "complete":
                    self.assertIn(b"Exchange revision 2", result.data)
        selected = self.user.post(root+"json&mode=complete", data={
            "csrf_token":"test-token", "selection":"selected", "group_ids":str(pid)}).json["messages"]
        self.assertEqual([row["content"] for row in selected],
                         ["original", "Answer to original", "Answer to original",
                          "edited keyword", "Answer to edited keyword", "Answer to edited keyword"])
        self.assertEqual([row["exchange_revision"] for row in selected], [1,1,1,2,2,2])
        report = self.user.get("/dashboard/export?format=json&period=all").json
        self.assertEqual(report["edit_usage"]["known_tokens"], 12)
        self.assertEqual(report["regeneration_usage"]["known_tokens"], 24)
        self.assertIn(b"Edited prompt generation usage", self.user.get("/dashboard?tab=overview&period=all").data)

    def test_followup_freezes_pair_even_if_followup_is_deleted(self):
        pid, aid = self.send("first")
        edit = str(uuid4())
        self.assertEqual(self.edit(pid, "first edited", rid=edit).status_code, 200)
        self.assertEqual(self.post("/selection", answer_id=aid, version_id=None, revision_id=edit,
                                   pick_revision=True).status_code, 200)
        self.assertEqual(self.edit(pid, "stale", revision=edit).status_code, 409)
        self.assertEqual(self.post("/selection", answer_id=aid, version_id=edit, revision_id=None,
                                   pick_revision=True).status_code, 200)
        followup, _ = self.send("second")
        self.assertEqual(self.calls[-1][1], [("user","first edited"), ("model","Answer to first edited")])
        self.assertEqual(self.post("/selection", answer_id=aid, version_id=None, revision_id=edit,
                                   pick_revision=True).status_code, 409)
        self.assertEqual(self.post("/delete", prompt_id=followup).status_code, 200)
        self.assertEqual(self.edit(pid, "still frozen", revision=edit).status_code, 409)
        self.assertTrue(self.status()["exchanges"][str(aid)]["frozen"])

    def test_deletion_uses_only_verified_link_and_cascades(self):
        self.db.records["messages"].extend([
            dict(id=i,conversation_id=1,role=role,status=status,content=f"legacy {i}",
                 created_at="2026-11-08T01:00:00Z")
            for i, role, status in [(1,"user","completed"), (2,"user","failed"), (3,"ai",None)]])
        before = deepcopy(self.db.records["messages"])
        for pid in (1,2,3):
            self.assertEqual(self.post("/delete", prompt_id=pid).status_code, 404)
            self.assertEqual(self.edit(pid, "change legacy").status_code, 404)
        self.assertEqual(before, self.db.records["messages"])
        first, first_ai = self.send("first linked")
        middle, middle_ai = self.send("middle linked")
        edit = str(uuid4())
        self.assertEqual(self.edit(middle, "middle edited", rid=edit).status_code, 200)
        self.assertEqual(self.post(answer_id=middle_ai, request_id=str(uuid4()), revision_id=edit).status_code, 200)
        last, last_ai = self.send("last linked")
        snapshot = deepcopy(self.db.records["messages"])
        self.db.fail_delete = True
        self.assertEqual(self.post("/delete", prompt_id=middle).status_code, 503)
        self.assertEqual(snapshot, self.db.records["messages"])
        self.db.fail_delete = False
        self.assertEqual(self.post("/delete", prompt_id=middle, answer_id=last_ai).status_code, 200)
        self.assertEqual([r["id"] for r in self.db.records["messages"]], [1,2,3,first,first_ai,last,last_ai])
        self.assertEqual(self.post("/delete", prompt_id=middle).status_code, 404)
        self.assertEqual(self.db.claims, [])
        self.assertEqual(self.post(answer_id=last_ai, request_id=edit).json["state"], "duplicate")
        self.assertFalse(self.user.get("/search-messages?q=middle").json["matches"])
        self.assertEqual(self.post("/delete", prompt_id=first).status_code, 200)
        self.assertEqual(self.post("/delete", prompt_id=last).status_code, 200)
        self.assertTrue(self.db.records["conversations"][0]["is_pinned"])

    def test_confirmed_new_standalone_failure_can_be_deleted_without_neighbors(self):
        pid, aid = self.send("keep this pair")
        self.module.client.chats.create.side_effect = None
        self.module.client.chats.create.return_value.send_message.return_value = SimpleNamespace(text="")
        failure = self.user.post("/", data={**routing_fields(self.module),"conversation_id": 1, "prompt":"failed standalone",
            "csrf_token":"test-token", "model_id":"gemini-3.6-flash"}).json
        self.assertEqual(failure["outcome"], "failed")
        failed = failure["user_message_id"]
        self.assertEqual(self.status()["failed_prompts"], [failed])
        self.assertEqual(self.edit(failed, "forbidden edit").status_code, 404)
        result = self.post("/delete", prompt_id=failed)
        self.assertEqual(result.json, {"state":"deleted", "answer_id":None})
        self.assertEqual([row["id"] for row in self.db.records["messages"]], [pid, aid])
        self.assertEqual(self.status()["failed_prompts"], [])

    def test_optional_owner_checked_completion_stays_supported(self):
        previous = self.module.app.config["AI_COMPLETION_RPC"]
        try:
            self.module.app.config["AI_COMPLETION_RPC"] = "complete_ai_prompt_with_model_v2"
            pid, aid = self.send("v2 verified turn")
            self.assertEqual(self.status()["exchanges"][str(aid)]["prompt_id"], str(pid))
        finally:
            self.module.app.config["AI_COMPLETION_RPC"] = previous

    def test_validation_and_ownership(self):
        pid, aid = self.send("same text")
        foreign, _ = self.send("private", 3, self.client(2))
        for value in ("", "   ", "same text", "x"*32001, "\x00", 99):
            self.assertEqual(self.edit(pid, value).status_code, 400)
        self.assertEqual(self.edit(foreign, "attack", cid=3).status_code, 404)
        self.assertEqual(self.post("/delete", 3, prompt_id=foreign).status_code, 404)
        self.assertEqual(self.post("/delete", prompt_id=foreign).status_code, 404)
        self.assertEqual(self.post("/delete", prompt_id=aid).status_code, 404)
        self.assertEqual(self.user.post("/conversation/1/regeneration/edit", json={}).status_code, 403)
        self.assertEqual(self.user.post("/conversation/1/regeneration/delete", json={}).status_code, 403)
        self.assertEqual(len(self.calls), 2)

    def test_concurrent_edit_blocks_chat_mutations_and_account_generation(self):
        pid, aid = self.send("base")
        _, other_ai = self.send("other chat", 2)
        started, release = Event(), Event()
        def provider(model, history):
            real = self.provider(model, history)
            def send(prompt):
                if prompt == "working edit":
                    started.set()
                    if not release.wait(8):
                        raise RuntimeError("fixture expired")
                return real.send_message(prompt)
            return SimpleNamespace(send_message=send)
        self.module.client.chats.create.side_effect = provider
        with ThreadPoolExecutor() as workers:
            future = workers.submit(self.edit, pid, "working edit", client=self.client(1))
            try:
                self.assertTrue(started.wait(5))
                self.assertEqual(self.post("/delete", prompt_id=pid).status_code, 409)
                self.assertEqual(self.post(answer_id=aid, request_id=str(uuid4())).status_code, 409)
                self.assertEqual(self.post(cid=2, answer_id=other_ai, request_id=str(uuid4())).status_code, 409)
                self.assertEqual(self.user.post("/", data={**routing_fields(self.module),"conversation_id": 1, "prompt":"blocked",
                    "csrf_token":"test-token"}).json["error_code"], "request_in_progress")
                self.send("allowed other chat", 2)
            finally:
                release.set()
            self.assertEqual(future.result().status_code, 200)

    def test_ambiguous_edit_checks_status_and_fences_late_finish(self):
        pid, aid = self.send("base")
        old, new = str(uuid4()), str(uuid4())
        self.module.client.chats.create.side_effect = None
        self.module.client.chats.create.return_value.send_message.side_effect = TimeoutError("private")
        self.assertEqual(self.edit(pid, "uncertain edit", rid=old).json["state"], "unknown")
        self.assertEqual(self.edit(pid, "retry", replace=old, acknowledged=True).status_code, 409)
        self.assertEqual(self.post("/delete", prompt_id=pid).status_code, 409)
        self.db.clock = 360
        self.assertTrue(self.status()["active"]["can_retry"])
        self.assertEqual(self.status()["active"]["edit_prompt"], "uncertain edit")
        self.assertEqual(self.status()["exchanges"][str(aid)]["revisions"][0]["prompt"]["content"], "base")
        self.module.client.chats.create.side_effect = self.provider
        self.assertEqual(self.edit(pid, "recovered", rid=new, replace=old, acknowledged=True).status_code, 200)
        self.assertEqual(self.db.operation("finish", 1, rid=old, outcome="saved",
                                           payload={"content":"late"}), {"state":"superseded"})
        self.assertEqual(self.post("/delete", prompt_id=pid).status_code, 200)
        self.assertEqual(self.db.operation("finish", 1, rid=old, outcome="saved",
                                           payload={"content":"late"}), {"state":"missing"})

    def cancel(self, aid, rid, cid=1, client=None):
        return self.post("/edit/cancel", cid, client, answer_id=aid, request_id=rid)

    def test_cancel_running_edit_retains_account_slot_until_worker_finishes(self):
        pid, aid = self.send("keep selected")
        _, other = self.send("other conversation", 2)
        rid = str(uuid4())
        entered, release = Event(), Event()
        def provider(model, history):
            chat = self.provider(model, history)
            def send(prompt):
                entered.set()
                if not release.wait(8):
                    raise RuntimeError("fixture expired")
                return chat.send_message(prompt)
            return SimpleNamespace(send_message=send)
        self.module.client.chats.create.side_effect = provider
        with ThreadPoolExecutor() as workers:
            work = workers.submit(self.edit, pid, "discard me", rid=rid, client=self.client(1))
            try:
                self.assertTrue(entered.wait(5))
                self.assertEqual(self.cancel(aid, rid, cid=2).status_code, 404)
                self.assertEqual(self.cancel(aid, rid, client=self.client(2)).status_code, 404)
                self.assertEqual(self.cancel(aid, str(uuid4())).status_code, 404)
                self.assertEqual(self.user.post("/conversation/1/regeneration/edit/cancel",json={}).status_code,403)
                self.assertEqual(self.module.app.test_client().post("/conversation/1/regeneration/edit/cancel",json={}).status_code,401)
                self.assertEqual(self.cancel(aid, rid).json["state"], "discarded")
                self.assertEqual(self.cancel(aid, rid).json["state"], "discarded")
                self.assertEqual(self.status()["active"]["cancel_result"], "discarded")
                self.assertEqual(self.post(cid=2, answer_id=other, request_id=str(uuid4())).status_code,409)
            finally:
                release.set()
            self.assertEqual(work.result().json["state"], "superseded")
        self.assertIsNone(self.status()["active"])
        self.assertEqual(len(self.status()["exchanges"][str(aid)]["revisions"]),1)
        self.assertEqual(len(self.db.records["messages"]),4)
        report = self.user.get("/dashboard/export?format=json&period=all").json
        self.assertEqual(report["edit_usage"]["known_tokens"],12)

    def test_completion_wins_restore_only_without_intervening_selection_or_followup(self):
        pid, aid = self.send("original")
        first, second, third, fourth = (str(uuid4()) for _ in range(4))
        self.assertEqual(self.edit(pid,"previous revision",rid=first).status_code,200)
        self.assertEqual(self.edit(pid,"completed first",revision=first,rid=second).status_code,200)
        self.assertEqual(self.cancel(aid,second).json["state"],"restored")
        self.assertEqual(self.cancel(aid,second).json["state"],"restored")
        revisions = self.status()["exchanges"][str(aid)]["revisions"]
        self.assertEqual([r["id"] for r in revisions if r["selected"]],[first])
        self.assertEqual([r["id"] for r in revisions],[None,first])
        self.assertEqual([r["number"] for r in revisions],[1,2])
        self.assertEqual(self.post("/selection",answer_id=aid,version_id=second,
                                   revision_id=first,pick_revision=True).status_code,404)
        self.assertEqual(self.edit(pid,"tab switch",revision=first,rid=third).status_code,200)
        for target, expected in [(first,third),(third,first)]:
            self.assertEqual(self.post("/selection",answer_id=aid,version_id=target,
                                       revision_id=expected,pick_revision=True).status_code,200)
        self.assertEqual(self.cancel(aid,third).json["state"],"saved_unchanged")
        self.assertEqual([r["id"] for r in self.status()["exchanges"][str(aid)]["revisions"]],
                         [None,first,third])
        self.assertEqual(self.edit(pid,"freeze me",revision=third,rid=fourth).status_code,200)
        self.send("follow-up")
        self.assertEqual(self.cancel(aid,fourth).json["state"],"saved_unchanged")
        self.assertEqual(self.post("/delete",prompt_id=pid).status_code,200)
        self.assertEqual(self.cancel(aid,fourth).status_code,404)

    def test_cancel_unknown_keeps_slot_and_cooldown(self):
        pid, aid = self.send("original")
        rid = str(uuid4())
        self.module.client.chats.create.side_effect = None
        self.module.client.chats.create.return_value.send_message.side_effect = TimeoutError("private")
        self.assertEqual(self.edit(pid,"uncertain",rid=rid).json["state"],"unknown")
        self.assertEqual(self.cancel(aid,rid).json["state"],"discarded")
        self.assertFalse(self.status()["active"]["can_retry"])
        self.assertEqual(self.edit(pid,"retry",replace=rid,acknowledged=True).status_code,409)
        self.db.clock=360
        self.assertTrue(self.status()["active"]["can_retry"])

    def test_restored_edit_is_absent_from_history_exports_and_context_but_usage_remains(self):
        pid, aid = self.send("keep original")
        rid = str(uuid4())
        self.assertEqual(self.edit(pid,"canceled needle",rid=rid).status_code,200)
        self.assertEqual(self.cancel(aid,rid).json["state"],"restored")
        pair = self.status()["exchanges"][str(aid)]
        self.assertEqual([r["id"] for r in pair["revisions"]],[None])
        self.assertEqual(self.post("/selection",answer_id=aid,version_id=rid,
                                   revision_id=None,pick_revision=True).status_code,404)
        self.assertFalse(self.user.get("/search-messages?q=canceled%20needle").json["matches"])
        for mode in ("clean","successful","complete"):
            for fmt in ("json","md","txt","pdf"):
                export = self.user.get(f"/export-conversation/1?format={fmt}&mode={mode}")
                self.assertEqual(export.status_code,200)
                self.assertNotIn(b"canceled needle",export.data)
                if fmt=="json":
                    self.assertEqual([m["content"] for m in export.json["messages"]],
                                     ["keep original","Answer to keep original"])
        chosen=self.user.post("/export-conversation/1?format=json&mode=complete",data={
            "csrf_token":"test-token","selection":"selected","group_ids":str(pid)}).json["messages"]
        self.assertEqual(len(chosen),2)
        self.assertEqual(self.db.claims[0]["state"],"saved")
        self.assertEqual(self.db.claims[0]["ai_model_usage"]["total_token_count"],12)
        report=self.user.get("/dashboard/export?format=json&period=all").json
        self.assertEqual(report["edit_usage"]["known_tokens"],12)
        self.assertEqual(self.post("/selection",1,self.client(2),answer_id=aid,version_id=rid,
                                   revision_id=None,pick_revision=True).status_code,404)
        self.send("next")
        self.assertEqual(self.calls[-1][1],[("user","keep original"),("model","Answer to keep original")])

    def test_hidden_edit_children_are_excluded_and_rejected(self):
        from copy import deepcopy
        from backend.response_regeneration import exchange_rows, version_rows
        pid, aid=self.send("base")
        rid=str(uuid4())
        self.assertEqual(self.edit(pid,"hidden edit",rid=rid).status_code,200)
        self.assertEqual(self.cancel(aid,rid).json["state"],"restored")
        # Compatibility fixture for child variants left by the old selection path.
        child=deepcopy(self.db.claims[0])
        child.update(request_id=str(uuid4()),revision_id=rid,edit_prompt=None,
                     cancel_result=None,exchange_selected=False,selected=True,
                     content="hidden child",version_number=3)
        self.db.claims.append(child)
        self.assertEqual(len(self.status()["exchanges"][str(aid)]["revisions"]),1)
        self.assertEqual(self.post("/selection",answer_id=aid,version_id=child["request_id"],
                                   revision_id=None).status_code,404)
        self.assertEqual(len(exchange_rows(self.db.records["messages"],self.db.claims)[aid]["revisions"]),1)
        self.assertEqual(version_rows(self.db.records["messages"],self.db.claims),{})
        self.assertEqual(self.user.get("/dashboard/export?format=json&period=all").json[
            "regeneration_usage"]["known_tokens"],12)

    def test_migrated_last_pair_removes_owned_parent_and_repeated_delete_is_safe(self):
        self.db.empty_delete_migrated = True
        self.db.records['messages'].clear()
        pid, aid = self.send('only pair')
        result = self.post('/delete', prompt_id=pid)
        self.assertEqual(result.json, {'state':'deleted','answer_id':str(aid),'conversation_deleted':True})
        self.assertFalse(self.db.owns(1,1))
        self.assertEqual(self.post('/delete',prompt_id=pid).status_code,404)
        self.assertTrue(self.db.owns(1,2))

    def test_migrated_delete_keeps_every_kind_of_remaining_physical_row(self):
        self.db.empty_delete_migrated = True
        self.db.records['messages'].clear()
        pid, aid = self.send('pair with hidden historical neighbors')
        for role,status in [('ai',None),('user','failed'),('user','completed')]:
            self.db.records['messages'].append(dict(id=900+len(self.db.records['messages']),conversation_id=1,
                role=role,status=status,content='unlinked historical row',created_at='2020-01-01T00:00:00Z'))
        result = self.post('/delete',prompt_id=pid)
        self.assertIs(result.json['conversation_deleted'],False)
        self.assertTrue(self.db.owns(1,1))
        self.assertEqual(len(self.db.records['messages']),3)

    def test_migrated_final_failed_prompt_and_parent_rollback(self):
        self.db.empty_delete_migrated = True
        self.db.records['messages'][:] = [dict(id=4,conversation_id=1,role='user',status='failed',
            managed_prompt=True,content='failed',created_at='2026-11-13T00:00:00Z')]
        before=deepcopy(self.db.records)
        self.db.fail_parent_delete=True
        self.assertEqual(self.post('/delete',prompt_id=4).status_code,503)
        self.assertEqual(self.db.records,before)
        self.db.fail_parent_delete=False
        self.assertIs(self.post('/delete',prompt_id=4).json['conversation_deleted'],True)
        self.assertFalse(self.db.owns(1,1))

    def test_migrated_delete_serializes_with_pending_insert_and_rejects_late_insert(self):
        from postgrest.exceptions import APIError
        self.db.empty_delete_migrated=True
        self.db.records['messages'].clear()
        pid,aid=self.send('sole pair')
        inserted=Event();release=Event()
        def insert():
            with self.db.atomic:
                self.db.table('messages').insert(dict(conversation_id=1,role='user',status='pending',content='new')).execute()
                inserted.set();self.assertTrue(release.wait(3))
        with ThreadPoolExecutor(2) as pool:
            writer=pool.submit(insert);self.assertTrue(inserted.wait(3))
            deletion=pool.submit(lambda:self.post('/delete',prompt_id=pid))
            release.set();writer.result()
            self.assertEqual(deletion.result().status_code,409)
        self.assertTrue(self.db.owns(1,1))
        self.db.records['messages'][:]=[r for r in self.db.records['messages'] if r['id'] in (pid,aid)]
        self.assertIs(self.post('/delete',prompt_id=pid).json['conversation_deleted'],True)
        with self.assertRaises(APIError):
            self.db.table('messages').insert(dict(conversation_id=1,role='user',status='pending',content='late')).execute()

    def test_new_delete_migration_keeps_signature_scope_and_transaction_guards(self):
        from pathlib import Path
        sql=(Path(__file__).resolve().parents[1]/'tests/fixtures/historical_schema/20261113_delete_empty_conversation_after_exchange.sql').read_text()
        self.assertIn('CREATE OR REPLACE FUNCTION public.tarvx_regen_delete_exchange(uid bigint,cid bigint,pid bigint) RETURNS jsonb',sql)
        self.assertIn("current_setting('transaction_isolation') <> 'read committed'",sql)
        self.assertLess(sql.index("PERFORM public.tarvx_regen_lock('chat',cid)"),sql.index('FOR UPDATE'))
        self.assertLess(sql.index('DELETE FROM public.messages'),sql.index('IF NOT EXISTS (SELECT 1 FROM public.messages'))
        self.assertIn('DELETE FROM public.conversations WHERE id=cid AND user_id=uid',sql)
        self.assertIn('SECURITY INVOKER',sql)
        self.assertIn('FROM PUBLIC, anon, authenticated',sql)
        self.assertNotIn('DELETE FROM public.tarvx_generation_replay_fences',sql)
        self.assertNotIn('SECURITY DEFINER',sql)

    def test_migrated_delete_keeps_pending_unknown_and_foreign_conversations_safe(self):
        self.db.empty_delete_migrated=True
        self.db.records['messages'].clear()
        pid,aid=self.send('protected pair')
        self.db.records['messages'].append(dict(id=999,conversation_id=1,role='user',status='pending',content='pending'))
        before=deepcopy(self.db.records)
        self.assertEqual(self.post('/delete',prompt_id=pid).status_code,409)
        self.assertEqual(self.db.records,before)
        self.db.records['messages'][:]=[r for r in self.db.records['messages'] if r['id']!=999]
        self.module.client.chats.create.side_effect=None
        self.module.client.chats.create.return_value.send_message.side_effect=TimeoutError('synthetic uncertainty')
        self.assertEqual(self.post(answer_id=aid,request_id=str(uuid4())).status_code,503)
        fences=set(self.db.fences)
        self.assertEqual(self.post('/delete',prompt_id=pid).status_code,409)
        foreign=self.client(2)
        self.assertEqual(foreign.post('/conversation/1/regeneration/delete',json={'prompt_id':pid},headers={'X-CSRF-Token':'test-token'}).status_code,404)
        self.assertTrue(self.db.owns(1,1))
        self.assertEqual(self.db.fences,fences)
