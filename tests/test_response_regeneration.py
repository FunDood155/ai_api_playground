"""Offline HTTP, provider context, and cross-request state regressions."""
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock
from uuid import uuid4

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
            json={"routing_revision":routing_fields(self.module,client=client or self.user)["routing_revision"],"credential_revision":routing_fields(self.module,client=client or self.user)["credential_revision"],"answer_id": aid, "request_id": rid or str(uuid4()), **extra},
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
        self.assertIn(b"Response regeneration usage", self.user.get("/dashboard?tab=analytics&period=all").data)
        report = self.user.get("/dashboard/export?format=json&period=all").json
        self.assertEqual(report["regeneration_usage"]["known_tokens"], 12)
        self.assertEqual(len(self.db.records["messages"]), 6)
        self.assertEqual(self.user.post("/delete-conversation/1", data={"csrf_token":"test-token"}).status_code, 302)
        self.assertFalse(self.db.claims)
