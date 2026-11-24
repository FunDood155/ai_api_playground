from datetime import datetime
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call

from flask import Flask

from backend.chat_recovery_readiness import install_chat_recovery_readiness


class RecoveryReadinessTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.config.update(TESTING=True, SECRET_KEY="synthetic-test-only")
        self.client = app.test_client()
        self.database = Mock(spec=["table"])
        self.queries = {}
        for name in ("conversations", "messages", "tarvx_regenerations", "tarvx_regen_lifecycle"):
            query = Mock(spec=["select", "eq", "or_", "neq", "limit", "execute"])
            for method in ("select", "eq", "or_", "neq", "limit"):
                getattr(query, method).return_value = query
            query.execute.return_value = SimpleNamespace(data=[])
            self.queries[name] = query
        self.database.table.side_effect = self.queries.__getitem__
        install_chat_recovery_readiness(app, lambda: self.database)
        self.login()
        self.rows("conversations", [{"id": 5, "user_id": 7}])

    def login(self, user_id=7):
        with self.client.session_transaction() as session:
            session.clear()
            if user_id is not None:
                session.update(user_id=user_id, dashboard_csrf="test-token")

    def rows(self, table, rows):
        self.queries[table].execute.return_value = SimpleNamespace(data=rows)

    def get(self, chat_id=5, token="test-token", query=""):
        headers = {"X-CSRF-Token": token} if token is not None else {}
        response = self.client.get(f"/conversation/{chat_id}/recovery-readiness{query}", headers=headers)
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        return response

    def test_clear_contract_and_scoped_reads_only(self):
        result = self.get(query="?user_id=81&conversation_id=10")
        self.assertEqual(result.status_code, 200)
        payload = result.get_json()
        datetime.fromisoformat(payload.pop("checked_at"))
        self.assertEqual(payload, dict(state="clear_of_known_blocks", user_id="7",
                                       conversation_id="5", pending_send=False,
                                       unresolved_regeneration=False))
        self.assertEqual(self.database.table.call_args_list, [
            call("conversations"), call("messages"), call("tarvx_regenerations"),
            call("tarvx_regen_lifecycle"), call("conversations"),
        ])
        self.assertEqual(self.queries["conversations"].eq.call_args_list,
                         [call("id", "5"), call("user_id", "7")] * 2)
        self.queries["messages"].eq.assert_has_calls([call("conversation_id", "5"), call("role", "user")])
        self.queries["tarvx_regenerations"].eq.assert_called_once_with("user_id", "7")
        self.queries["tarvx_regen_lifecycle"].eq.assert_called_once_with("user_id", "7")
        self.queries["tarvx_regen_lifecycle"].neq.assert_called_once_with("operation.state", "superseded")

    def test_bad_authentication_csrf_and_ids_never_read(self):
        self.login(None)
        self.assertEqual(self.get().status_code, 401)
        self.login(True)
        self.assertEqual(self.get().status_code, 401)
        self.login()
        self.assertEqual(self.get(token=None).status_code, 403)
        self.assertEqual(self.get(token="wrong").status_code, 403)
        self.assertEqual(self.get(chat_id=0).status_code, 400)
        self.assertEqual(self.get(chat_id=9223372036854775808).status_code, 400)
        self.database.table.assert_not_called()

    def test_missing_and_foreign_chat_share_response_without_state_reads(self):
        self.rows("conversations", [])
        missing = self.get()
        self.login(8)
        foreign = self.get()
        self.assertEqual((missing.status_code, foreign.status_code), (404, 404))
        self.assertEqual(missing.get_json(), foreign.get_json())
        self.assertEqual(self.database.table.call_args_list, [call("conversations")] * 2)
        self.queries["conversations"].eq.assert_called_with("user_id", "8")

    def test_second_account_and_conversation_have_their_own_identity(self):
        self.login("8")
        self.rows("conversations", [{"id": "12", "user_id": "8"}])
        payload = self.get(chat_id=12).get_json()
        self.assertEqual((payload["user_id"], payload["conversation_id"]), ("8", "12"))
        self.queries["messages"].eq.assert_any_call("conversation_id", "12")
        self.queries["tarvx_regenerations"].eq.assert_called_once_with("user_id", "8")

    def test_pending_legacy_message_without_optional_fields_and_busy_after_clear(self):
        self.assertEqual(self.get().get_json()["state"], "clear_of_known_blocks")
        self.rows("messages", [{"conversation_id": 5, "role": "user", "status": "pending"}])
        result = self.get().get_json()
        self.assertEqual(result["state"], "blocked")
        self.assertIs(result["pending_send"], True)

    def test_running_and_unknown_account_operations_block(self):
        for state in ("running", "unknown"):
            with self.subTest(state=state):
                self.rows("tarvx_regenerations", [{"user_id": 7, "state": state}])
                result = self.get().get_json()
                self.assertEqual(result["state"], "blocked")
                self.assertIs(result["unresolved_regeneration"], True)

    def test_lifecycle_state_catches_operation_started_after_parent_read(self):
        self.rows("tarvx_regen_lifecycle", [{
            "user_id": 7, "phase": "inflight", "operation": {"user_id": 7, "state": "running"},
        }])
        self.assertIs(self.get().get_json()["unresolved_regeneration"], True)

    def test_malformed_or_mismatched_results_fail_closed(self):
        cases = (
            ("conversations", [{"id": 5, "user_id": 8}]),
            ("messages", {"unexpected": []}),
            ("messages", [{"conversation_id": 5, "role": "user", "status": None}]),
            ("messages", [{"conversation_id": 6, "role": "user", "status": "pending"}]),
            ("tarvx_regenerations", [{"user_id": 8, "state": "running"}]),
            ("tarvx_regenerations", [{"user_id": 7, "state": "unexpected"}]),
            ("tarvx_regen_lifecycle", [{"user_id": 7, "phase": "inflight",
                                       "operation": {"user_id": 7, "state": "saved"}}]),
        )
        for table, rows in cases:
            with self.subTest(table=table, rows=rows):
                execute = self.queries[table].execute
                previous = execute.return_value
                self.rows(table, rows)
                try:
                    with self.assertLogs(level="WARNING"):
                        result = self.get()
                    self.assertEqual(result.status_code, 503)
                    self.assertEqual(result.get_json()["state"], "unavailable")
                finally:
                    execute.return_value = previous

    def test_database_error_is_unavailable_without_leaking_details(self):
        self.queries["tarvx_regenerations"].execute.side_effect = TimeoutError("private SQL detail")
        with self.assertLogs(level="WARNING") as logs:
            result = self.get()
        self.assertEqual(result.status_code, 503)
        self.assertEqual(result.get_json(), dict(state="unavailable", reason="status_unavailable"))
        self.assertNotIn("private SQL detail", str(logs.output))

    def test_ownership_lost_during_reads_is_not_clear(self):
        self.queries["conversations"].execute.side_effect = [
            SimpleNamespace(data=[{"id": 5, "user_id": 7}]), SimpleNamespace(data=[]),
        ]
        self.assertEqual(self.get().status_code, 404)
