"""Offline account preference tests with real Flask routes and synthetic users."""
import json
from pathlib import Path
import re
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from support import load_test_app
from test_themes import Database, Query
from backend.voice_input import VOICE_MODE_COLUMN, voice_preference


class VoicePreferenceTests(unittest.TestCase):
    endpoint = "/settings/voice-input"

    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = Database()
        self.module.supabase = self.db
        self.accounts = self.db.records["users"]
        for row in self.accounts:
            row[VOICE_MODE_COLUMN] = "auto"
        self.client = self.account(1)

    def account(self, uid):
        client = self.module.app.test_client()
        with client.session_transaction() as session:
            session.update(user_id=uid, username=f"Account {uid}", dashboard_csrf=f"test-{uid}")
        return client

    def save(self, mode, **extra):
        return self.client.post(self.endpoint, json={"mode": mode, **extra}, headers={"X-CSRF-Token": "test-1"})

    @staticmethod
    def configuration(client):
        html = client.get("/").get_data(as_text=True)
        return json.loads(re.search(r'<script id="settings-config" type="application/json">(.*?)</script>', html, re.S)[1])["voice"]

    def test_confirmed_keys_persist_and_only_touch_the_session_account(self):
        before = [dict(row) for row in self.accounts]
        for mode in ("fast", "accuracy", "auto"):
            response = self.save(mode)
            self.assertEqual(response.json, {"saved": {"mode": mode}})
            self.assertEqual(response.headers["Cache-Control"], "private, no-store")
            self.assertEqual(self.configuration(self.account(1)), {"mode": mode, "ready": True})
            self.assertEqual(self.configuration(self.account(2)), {"mode": "auto", "ready": True})
            self.assertEqual(self.accounts, [{**before[0], VOICE_MODE_COLUMN: mode}, before[1]])

    def test_auth_csrf_bounds_and_exact_payload(self):
        before = [dict(row) for row in self.accounts]
        anonymous = self.module.app.test_client()
        self.assertEqual(anonymous.post(self.endpoint, json={"mode": "fast"}).status_code, 401)
        for csrf in (None, "test-2"):
            headers = {"X-CSRF-Token": csrf} if csrf else {}
            self.assertEqual(self.client.post(self.endpoint, json={"mode": "fast"}, headers=headers).status_code, 403)
        for mode in ("AUTO", "whisper-large-v3", [], {}, None, 1):
            self.assertEqual(self.save(mode).status_code, 400)
        self.assertEqual(self.save("fast", user_id=2).status_code, 400)
        self.assertEqual(self.save("a" * 1024).status_code, 413)
        for payload in ("[1]", '{"mode":', '{}'):
            self.assertEqual(self.client.post(self.endpoint, data=payload, content_type="application/json",
                                            headers={"X-CSRF-Token": "test-1"}).status_code, 400)
        self.assertEqual(self.accounts, before)

    def test_legacy_account_has_safe_default_and_no_update(self):
        del self.accounts[0][VOICE_MODE_COLUMN]
        self.assertEqual(self.configuration(self.client), {"mode": "auto", "ready": False})
        with patch.object(Query, "update", side_effect=AssertionError("No write expected")) as update:
            self.assertEqual(self.save("accuracy").status_code, 409)
            update.assert_not_called()
        for value in (None, "unknown", []):
            self.assertEqual(voice_preference({VOICE_MODE_COLUMN: value}), {"mode": "auto", "ready": True})

    def test_failed_or_ambiguous_write_is_never_confirmed(self):
        original = Query.execute
        for rows in ([], [{"id": 2, VOICE_MODE_COLUMN: "fast"}],
                     [{"id": 1, VOICE_MODE_COLUMN: "auto"}],
                     [{"id": 1, VOICE_MODE_COLUMN: "fast"}] * 2):
            def execute(query):
                return original(query) if query.updates is None else SimpleNamespace(data=rows)
            with patch.object(Query, "execute", execute):
                self.assertEqual(self.save("fast").status_code, 503)
        self.db.fail_save = True
        response = self.save("accuracy")
        self.assertEqual(response.status_code, 503)
        self.assertIn("Reload to verify", response.json["error"])
        self.assertNotIn("private database", response.get_data(as_text=True))

    def test_manual_migration_has_additive_schema_and_no_privilege_changes(self):
        path = Path(__file__).resolve().parents[1] / "tests/fixtures/historical_schema/20261120040000_voice_input_mode.sql"
        sql = path.read_text().lower()
        self.assertIn("add column if not exists voice_transcription_mode text not null default 'auto'", sql)
        self.assertIn("check (voice_transcription_mode in ('auto', 'fast', 'accuracy'))", sql)
        self.assertIn("pg_catalog.pg_constraint", sql)
        self.assertNotRegex(sql, r"\b(drop|truncate|grant|revoke|update|delete)\b")
