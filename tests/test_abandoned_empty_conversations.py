"""Offline sidebar contract, using only synthetic rows; PostgreSQL checks are separate."""
from pathlib import Path
from types import SimpleNamespace
import unittest

from backend.conversation_history import load_chat_page_history


class Query:
    def __init__(self, rows):
        self.rows = list(rows)

    def select(self, *_): return self
    def eq(self, key, value):
        self.rows = [row for row in self.rows if row.get(key) == value]
        return self
    def order(self, *_args, **_kwargs): return self
    def execute(self): return SimpleNamespace(data=self.rows)


class Database:
    def __init__(self, result):
        self.result = result
        self.calls = []
        self.conversations = [
            dict(id=1, user_id=1, is_archived=False),
            dict(id=2, user_id=1, is_archived=False),
            dict(id=3, user_id=1, is_archived=True),
            dict(id=4, user_id=2, is_archived=False),
        ]

    def table(self, name):
        return Query(self.conversations if name == "conversations" else [])

    def rpc(self, name, params):
        self.calls.append((name, params))
        if isinstance(self.result, Exception):
            raise self.result
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=self.result))


class AbandonedEmptyConversationTests(unittest.TestCase):
    def test_sidebar_excludes_only_confirmed_candidates_and_keeps_open_chat(self):
        db = Database([{"conversation_id": 1}, {"conversation_id": 4}])
        visible, _ = load_chat_page_history(db, 1, None, lambda x: x)
        self.assertEqual([x["id"] for x in visible], [2])
        self.assertEqual(db.calls, [("tarvx_abandoned_empty_chat_ids", {"p_uid": 1})])
        visible, _ = load_chat_page_history(db, 1, 1, lambda x: x)
        self.assertEqual([x["id"] for x in visible], [1, 2])
        visible, _ = load_chat_page_history(db, 1, None, lambda x: x, archived=True)
        self.assertEqual([x["id"] for x in visible], [3])

    def test_current_only_or_empty_view_skips_redundant_lookup(self):
        db = Database([{"conversation_id": 1}])
        db.conversations = [db.conversations[0]]
        visible, _ = load_chat_page_history(db, 1, 1, lambda x: x)
        self.assertEqual([x["id"] for x in visible], [1])
        self.assertEqual(db.calls, [])
        visible, _ = load_chat_page_history(db, 1, None, lambda x: x, archived=True)
        self.assertEqual(visible, [])
        self.assertEqual(db.calls, [])

    def test_failed_or_invalid_classification_preserves_sidebar(self):
        for result in (RuntimeError("synthetic missing migration"), None, [{"conversation_id": "1"}]):
            visible, _ = load_chat_page_history(Database(result), 1, None, lambda x: x)
            self.assertEqual([x["id"] for x in visible], [1, 2])

    def test_migration_and_fresh_setup_share_locking_and_protection(self):
        root = Path(__file__).resolve().parents[1]
        migration = (root / "migrations/20261211000100_abandoned_empty_conversations.sql").read_text()
        setup = (root / "database_setup.sql").read_text()
        self.assertIn(migration.split("BEGIN;", 1)[1].rsplit("COMMIT;", 1)[0], setup)
        for contract in ("48 hours", "c.new_chat_request_id IS NULL", "NOT c.empty_chat_intentional",
                         "public.messages", "public.tarvx_project_chats", "public.tarvx_memories",
                         "public.tarvx_file_grants", "public.tarvx_assistant_task_reviews",
                         "public.tarvx_regenerations", "public.tarvx_project_delete_ops",
                         "pg_try_advisory_xact_lock", "tarvx-regeneration:chat:", "tarvx-workspace:",
                         "FOR UPDATE NOWAIT", "read committed", "c.user_id=candidate.user_id",
                         "REVOKE ALL ON FUNCTION public.tarvx_cleanup_abandoned_empty_chats()"):
            self.assertIn(contract, migration)
