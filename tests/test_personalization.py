"""Offline account personalization and actual generation entry-point regressions."""
import json
from support import routing_fields
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock
from uuid import uuid4

from backend.personalization import (safe_personalization, personalization_ready, validate_greetings,
                             validate_tone, tone_instruction)
from backend.dashboard_profile import profile_ready
from support import load_test_app
from test_themes import Database
import test_exchange_edits as exchanges
import test_model_fallback as fallback


class PersonalizationValidationTests(TestCase):
    def test_greeting_boundaries(self):
        for count in (0, 1, 30):
            values = [f"Hello {index}" for index in range(count)]
            self.assertEqual(validate_greetings(values), values)
        self.assertEqual(validate_greetings([" x " * 1]), ["x"])
        self.assertEqual(validate_greetings(["😀" * 100]), ["😀" * 100])
        for bad in (["x"] * 31, ["x" * 101], [" "], [""], ["x", " x "], [None],
                    ["hello\nworld"], ["\x00"], ["\ud800"], ["\u200b"], ["\u200d"],
                    ["\u0301"], ["\u202eabc"], ["é", "e\u0301"], "hello", {}, [" " * 100000]):
            with self.subTest(value=repr(bad)[:80]), self.assertRaises(ValueError):
                validate_greetings(bad)

    def test_defaults_and_invalid_stored_fields(self):
        for account in (None, {}, {"welcome_messages": None, "response_tone": []},
                        {"welcome_messages": ["x", " x "], "response_tone": "arbitrary"}):
            self.assertEqual(safe_personalization(account), {"greetings": [], "tone": "balanced"})
        self.assertFalse(personalization_ready({}))
        self.assertTrue(personalization_ready({"welcome_messages": [], "response_tone": "balanced"}))
        for value in (None, [], {}, "arbitrary", "Friendly"):
            with self.assertRaises(ValueError):
                validate_tone(value)

    def test_fixed_tone_precedence(self):
        self.assertIsNone(tone_instruction("balanced"))
        for value in ("friendly", "professional", "concise"):
            instruction = tone_instruction(value)
            self.assertIn("take priority", instruction)
            self.assertIn("500 words", instruction)
            self.assertIn("safety", instruction)

    def test_migration_is_additive_and_not_runtime_executed(self):
        root = Path(__file__).resolve().parents[1]
        sql = (root / "tests/fixtures/historical_schema/20261113174650_welcome_tones.sql").read_text()
        self.assertIn("ADD COLUMN IF NOT EXISTS welcome_messages", sql)
        self.assertIn("DEFAULT 'balanced'", sql)
        self.assertIn("jsonb_array_length", sql)
        self.assertNotIn("SECURITY DEFINER", sql)
        self.assertNotIn("GRANT", sql)


class PersonalizationRouteTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = self.module.supabase = Database()
        for row in self.db.records["users"]:
            row.update(welcome_messages=[f"Hello account {row['id']}"], response_tone="friendly")
        self.user = self.client(1)

    def client(self, uid):
        client = self.module.app.test_client()
        with client.session_transaction() as session:
            session.update(user_id=uid, dashboard_csrf="test-token")
        return client

    def post(self, data, client=None, token="test-token"):
        return (client or self.user).post("/dashboard/personalization", data=json.dumps(data), content_type="application/json",
                                        headers={"X-CSRF-Token": token})

    def test_auth_csrf_and_owner_scoping(self):
        before = deepcopy(self.db.records)
        self.assertEqual(self.post({"action": "tone", "tone": "concise"}, token="wrong").status_code, 403)
        anonymous = self.module.app.test_client()
        self.assertEqual(self.post({"action": "restore_tone"}, anonymous).status_code, 401)
        self.assertEqual(self.db.records, before)
        self.assertEqual(self.post({"action": "tone", "tone": "concise", "user_id": 2}).status_code, 400)
        response = self.post({"action": "tone", "tone": "concise"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        self.assertEqual(self.db.records["users"][1], before["users"][1])
        self.assertEqual(self.db.records["users"][0]["response_tone"], "concise")

    def test_save_restore_are_independent_and_persist(self):
        self.assertEqual(self.post({"action": "greetings", "greetings": [" Hi "]}).status_code, 200)
        account = self.db.records["users"][0]
        self.assertEqual(account["welcome_messages"], ["Hi"])
        self.assertEqual(account["response_tone"], "friendly")
        self.assertEqual(self.post({"action": "restore_tone"}).status_code, 200)
        self.assertEqual(account["response_tone"], "balanced")
        self.assertEqual(account["welcome_messages"], ["Hi"])
        self.assertEqual(self.post({"action": "restore_greetings"}).status_code, 200)
        self.assertEqual(account["welcome_messages"], [])
        self.assertEqual(account["response_tone"], "balanced")
        self.assertEqual(self.client(1).get('/dashboard?tab=profile').status_code, 200)
        self.assertIn(b'Hello account 2', self.client(2).get('/dashboard?tab=profile').data)

    def test_combined_restore_is_one_owner_scoped_atomic_update(self):
        account = self.db.records["users"][0]
        before = deepcopy(self.db.records)
        from unittest.mock import patch
        with patch.object(self.db, "table", wraps=self.db.table) as table:
            result = self.post({"action": "restore_defaults"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json["saved"], {"welcome_messages": [], "response_tone": "balanced"})
        # One account read and one atomic update, without another reset request.
        self.assertEqual(table.call_count, 2)
        self.assertEqual(account["welcome_messages"], [])
        self.assertEqual(account["response_tone"], "balanced")
        for key, value in before["users"][0].items():
            if key not in ("welcome_messages", "response_tone"):
                self.assertEqual(account[key], value)
        self.assertEqual(self.db.records["users"][1], before["users"][1])

    def test_combined_restore_rejects_extra_fields_and_failure_preserves_state(self):
        before = deepcopy(self.db.records)
        self.assertEqual(self.post({"action":"restore_defaults", "tone":"friendly"}).status_code, 400)
        self.assertEqual(self.post({"action":"restore_defaults"}, token="wrong").status_code, 403)
        self.db.fail_save = True
        self.assertEqual(self.post({"action":"restore_defaults"}).status_code, 503)
        self.assertEqual(self.db.records, before)

    def test_invalid_requests_never_write(self):
        before = deepcopy(self.db.records)
        for value in ({}, [], None, {"action": []}, {"action": "tone", "tone": "custom"},
                      {"action": "greetings", "greetings": [" "]},
                      {"action": "greetings", "greetings": ["x"] * 31},
                      {"action": "restore_tone", "greetings": []}):
            self.assertEqual(self.post(value).status_code, 400)
        response = self.user.post('/dashboard/personalization', data='x' * 32769,
                                  headers={'X-CSRF-Token': 'test-token'})
        self.assertEqual(response.status_code, 413)
        self.assertEqual(self.db.records, before)

    def test_missing_schema_does_not_block_old_profile(self):
        account = self.db.records["users"][0]
        del account["welcome_messages"]
        self.assertTrue(profile_ready(account))
        page = self.user.get('/dashboard?tab=profile')
        self.assertIn(b'personalization SQL migration', page.data)
        self.assertEqual(self.post({"action": "restore_tone"}).status_code, 409)
        response = self.user.post('/dashboard/profile', data={"csrf_token": "test-token",
                                  "action": "display_name", "display_name": "Still available"})
        self.assertEqual(response.status_code, 302)
        self.assertEqual(account["display_name"], "Still available")

    def test_save_failure_is_truthful_and_private(self):
        self.db.fail_save = True
        result = self.post({"action": "restore_greetings"})
        self.assertEqual(result.status_code, 503)
        self.assertNotIn(b'private database', result.data)
        self.assertIn(b'could not be confirmed', result.data)

    def test_greetings_escape_html_and_stay_out_of_messages(self):
        text = '<img src=x onerror=alert(1)>'
        self.post({"action": "greetings", "greetings": [text]})
        before = deepcopy(self.db.records["messages"])
        page = self.user.get('/')
        self.assertNotIn(text.encode(), page.data)
        self.assertIn(b'&lt;img', page.data)
        self.assertEqual(self.db.records["messages"], before)
        self.assertEqual(self.user.get('/new-chat').location, '/#welcome-new')


class PersonalizationGenerationTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    # Exercise the existing real send/edit/regenerate HTTP paths and RPC fixture.
    client = exchanges.ExchangeEditTests.client
    post = exchanges.ExchangeEditTests.post
    send = exchanges.ExchangeEditTests.send
    edit = exchanges.ExchangeEditTests.edit

    def setUp(self):
        exchanges.ExchangeEditTests.setUp(self)
        self.options = []
        self.module.client.chats.create.side_effect = self.provider
        for row in self.db.records["users"]:
            row.update(welcome_messages=["NEVER SEND THIS WELCOME"], response_tone="friendly")

    def provider(self, model, history, config=None):
        self.options.append((model, config, deepcopy(history)))
        return SimpleNamespace(send_message=lambda prompt: SimpleNamespace(
            text="Stored response", model_version="offline", usage_metadata=None))

    def assert_tone(self, value):
        config = self.options[-1][1]
        self.assertEqual(config.system_instruction if config else None, tone_instruction(value))

    def test_send_regenerate_edit_and_revision_use_current_account_tone(self):
        pid, aid = self.send("Explicitly write 500 words")
        self.assert_tone("friendly")
        original = deepcopy(self.db.records["messages"])
        account = self.db.records["users"][0]
        account["response_tone"] = "professional"
        self.assertEqual(self.post(answer_id=aid, request_id=str(uuid4())).status_code, 200)
        self.assert_tone("professional")
        self.assertEqual(self.db.records["messages"], original)
        account["response_tone"] = "concise"
        rid = str(uuid4())
        self.assertEqual(self.edit(pid, "edited", rid=rid).status_code, 200)
        self.assert_tone("concise")
        account["response_tone"] = "balanced"
        self.assertEqual(self.post(answer_id=aid, revision_id=rid, request_id=str(uuid4())).status_code, 200)
        self.assert_tone("balanced")
        self.assertNotIn("NEVER SEND THIS WELCOME", str(self.options))
        # Title requests continue to use their independent fixed configuration.
        self.module.client.models.generate_content.assert_not_called()

    def test_fallback_keeps_snapshot_and_next_send_uses_new_tone(self):
        conversation = self.db.records["conversations"][0]
        self.db.records["users"][0].update(default_fallback_mode="custom", default_fallback_models=["gemini-3.8-flash"])
        original = self.provider
        def invoke(model, history, config=None):
            chat = original(model, history, config)
            if len(self.options) == 1:
                self.db.records["users"][0]["response_tone"] = "concise"
                chat.send_message = Mock(side_effect=fallback.FakeApiError(503))
            return chat
        self.module.client.chats.create.side_effect = invoke
        self.send("prompt")
        self.assertEqual(len(self.options), 2)
        self.assertTrue(all(option[1].system_instruction == tone_instruction("friendly") for option in self.options))
        self.send("next")
        self.assert_tone("concise")

    def test_regeneration_fallback_retains_captured_tone(self):
        pid, aid = self.send("initial")
        self.options.clear()
        self.db.records["users"][0]["response_tone"] = "friendly"
        self.db.records["users"][0].update(
            default_fallback_mode="custom", default_fallback_models=["gemini-3.8-flash"])
        original = self.provider
        def invoke(model, history, config=None):
            chat = original(model, history, config)
            if len(self.options) == 1:
                self.db.records["users"][0]["response_tone"] = "professional"
                chat.send_message = Mock(side_effect=fallback.FakeApiError(503))
            return chat
        self.module.client.chats.create.side_effect = invoke
        self.assertEqual(self.post(answer_id=aid, request_id=str(uuid4())).status_code, 200)
        self.assertEqual(len(self.options), 2)
        self.assertTrue(all(option[1].system_instruction == tone_instruction("friendly") for option in self.options))

    def test_confirmed_failure_retry_and_account_isolation(self):
        self.module.client.chats.create.return_value = Mock()
        self.module.client.chats.create.side_effect = lambda **kwargs: SimpleNamespace(
            send_message=Mock(side_effect=fallback.FakeApiError(503)))
        response = self.user.post('/', data={**routing_fields(self.module),"conversation_id": 1, "prompt": "retry me", "csrf_token": "test-token"})
        self.assertTrue(response.json["retry_allowed"])
        self.db.records["users"][0]["response_tone"] = "professional"
        self.module.client.chats.create.side_effect = self.provider
        self.send("retry me")  # Browser's confirmed-failure Retry uses this same submit path.
        self.assert_tone("professional")
        self.send("other account", cid=3, client=self.client(2))
        self.assert_tone("friendly")

    def test_malformed_or_missing_columns_keep_balanced_generation(self):
        self.db.records["users"][0].pop("response_tone")
        self.send("old account")
        self.assert_tone("balanced")
