"""Offline theme routes with real Flask sessions and an in-memory account store.

No credentials are loaded; SDK clients are replaced before importing app.py.
"""
from types import SimpleNamespace
import unittest

from backend.dashboard_profile import APPEARANCES, safe_preferences, validate_appearance

from support import load_test_app


def check_regeneration_relation(db, name):
    if name in {"tarvx_effective_messages", "tarvx_regenerations"} and name not in db.records:
        from postgrest.exceptions import APIError
        raise APIError({"code": "PGRST205", "message": "Missing synthetic relation"})


class Query:
    def __init__(self, db, table):
        check_regeneration_relation(db, table)
        self.db, self.name = db, table
        self.rows = list(db.records[table])
        self.updates = None

    def select(self, *args):
        return self

    def eq(self, key, value):
        self.rows = [row for row in self.rows if row.get(key) == value]
        return self

    def in_(self, key, values):
        self.rows = [row for row in self.rows if row.get(key) in values]
        return self

    def limit(self, count):
        self.rows = self.rows[:count]
        return self

    def order(self, key, desc=False):
        self.rows.sort(key=lambda row: row[key], reverse=desc)
        return self

    def range(self, start, end):
        self.rows = self.rows[start:end + 1]
        return self

    def update(self, updates):
        self.updates = updates
        return self

    def execute(self):
        if self.updates is not None:
            if self.db.fail_save:
                raise RuntimeError("private database error details")
            for row in self.rows:
                row.update(self.updates)
        return SimpleNamespace(data=self.rows)


class Database:
    def __init__(self):
        self.fail_save = False
        self.records = {"users": [], "conversations": [], "messages": []}
        for uid, theme in [(1, "espresso"), (2, "aqua")]:
            self.records["users"].append({
                "id": uid, "username": "Account " + str(uid),
                "appearance": theme, "display_name": None, "avatar_preset": "initial",
                "avatar_image": None, "created_at": None,
                "default_fallback_max_attempts":3,"model_routing_revision":1,
                "default_model_id": "gemini-3.6-flash", "default_fallback_mode": "off",
                "default_fallback_models": [], "password_hash": "unused",
            })

    def table(self, name):
        return Query(self, name)


class ThemeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = Database()
        self.module.supabase = self.db
        self.client = self.module.app.test_client()
        self.sign_in(1)

    def sign_in(self, uid):
        with self.client.session_transaction() as session:
            session.clear()
            session.update(user_id=uid, username="Account " + str(uid), dashboard_csrf="test-csrf")

    def save(self, theme, **extra):
        return self.client.post("/dashboard/profile", data={
            "action": "appearance", "appearance": theme, "csrf_token": "test-csrf", **extra,
        }, follow_redirects=True)

    def test_settings_json_save_is_scoped_and_confirmed(self):
        endpoint = "/dashboard/appearance"
        headers = {"X-CSRF-Token": "test-csrf"}
        original_other = dict(self.db.records["users"][1])
        self.assertEqual(self.client.post(endpoint, json={"appearance": "light"}).status_code, 403)
        for invalid in ({"appearance": "invalid"}, {"appearance": "light", "user_id": 2}):
            self.assertEqual(self.client.post(endpoint, headers=headers, json=invalid).status_code, 400)
        result = self.client.post(endpoint, headers=headers, json={"appearance": "forest"})
        self.assertEqual(result.json, {"saved": {"appearance": "forest"}})
        self.assertEqual(self.db.records["users"][1], original_other)
        self.assertIn(b'data-theme="forest"', self.client.get("/dashboard?tab=profile").data)
        self.db.fail_save = True
        self.assertEqual(self.client.post(endpoint, headers=headers, json={"appearance": "porcelain"}).status_code, 503)
        self.assertEqual(self.db.records["users"][0]["appearance"], "forest")

    def test_all_six_themes_save_and_render_on_both_pages(self):
        self.assertEqual(APPEARANCES, ("graphite", "porcelain", "dark", "espresso", "forest", "plum"))
        for theme in APPEARANCES:
            with self.subTest(theme=theme):
                self.assertEqual(validate_appearance(theme), {"appearance": theme})
                response = self.save(theme)
                self.assertEqual(response.status_code, 200)
                self.assertIn(b"Theme saved successfully", response.data)
                self.assertIn(f'<html lang="en" data-theme="{theme}">'.encode(), response.data)
                chat = self.client.get("/")
                self.assertEqual(chat.status_code, 200)
                self.assertIn(f'data-theme="{theme}"'.encode(), chat.data)
                self.assertEqual(chat.headers["Cache-Control"], "private, no-store")

    def test_missing_invalid_and_legacy_values(self):
        for value in (None, "", "unknown", '<script>', [], {}):
            with self.subTest(value=value):
                self.assertEqual(safe_preferences({"appearance": value})["appearance"], "graphite")
                with self.assertRaises(ValueError):
                    validate_appearance(value)
        self.assertEqual(safe_preferences(None)["appearance"], "graphite")
        for legacy, canonical in (("tarvx", "graphite"), ("light", "porcelain"), ("aqua", "porcelain")):
            with self.subTest(legacy=legacy):
                self.db.records["users"][0]["appearance"] = legacy
                for path in ("/", "/new-chat", "/dashboard?tab=profile", "/support"):
                    response = self.client.get(path, follow_redirects=True)
                    self.assertEqual(response.status_code, 200)
                    self.assertIn(f'data-theme="{canonical}"'.encode(), response.data)
                self.assertEqual(self.db.records["users"][0]["appearance"], legacy)
                with self.assertRaises(ValueError):
                    validate_appearance(legacy)

    def test_invalid_save_rejected_without_changes(self):
        before = dict(self.db.records["users"][0])
        for value in ("", "neon", 'dark" onclick="alert(1)', "DARK", "tarvx", "light", "aqua"):
            response = self.save(value)
            self.assertIn(b"Choose one of the six supported themes", response.data)
            self.assertEqual(self.db.records["users"][0], before)

    def test_accounts_and_ai_preferences_are_isolated(self):
        before = [dict(row) for row in self.db.records["users"]]
        self.save("forest", user_id="2", default_model_id="manipulated", default_fallback_mode="auto")
        self.assertEqual(self.db.records["users"][0], {**before[0], "appearance": "forest"})
        self.assertEqual(self.db.records["users"][1], before[1])
        self.sign_in(2)
        self.assertIn(b'data-theme="porcelain"', self.client.get("/").data)
        self.save("plum")
        self.client.post("/logout", data={"csrf_token": "test-csrf"})
        self.sign_in(1)
        self.assertIn(b'data-theme="forest"', self.client.get("/").data)
        self.assertEqual(self.db.records["users"][1]["appearance"], "plum")

    def test_ai_preference_save_does_not_reset_theme(self):
        response = self.client.post("/dashboard/profile", data={
            "action": "preferences", "csrf_token": "test-csrf",
            "default_model_id": "gemini-3.6-flash", "default_fallback_mode": "auto",
            "appearance": "light",
        })
        self.assertEqual(response.status_code, 302)
        self.assertEqual(self.db.records["users"][0]["appearance"], "espresso")
        self.assertEqual(self.db.records["users"][0]["default_fallback_mode"], "off")  # Legacy Profile writes are disabled.

    def test_authentication_and_csrf_are_required(self):
        for token in ("", "wrong"):
            response = self.client.post("/dashboard/profile", data={
                "action": "appearance", "appearance": "plum", "csrf_token": token,
            })
            self.assertEqual(response.status_code, 403)
        with self.client.session_transaction() as session:
            session.clear()
        response = self.client.post("/dashboard/profile", data={"action": "appearance", "appearance": "plum"})
        self.assertEqual(response.status_code, 302)
        self.assertTrue(response.location.endswith("/login"))
        self.assertEqual(self.db.records["users"][0]["appearance"], "espresso")

    def test_database_failure_has_safe_feedback(self):
        self.db.fail_save = True
        response = self.save("plum")
        self.assertIn(b"Theme save could not be confirmed", response.data)
        self.assertNotIn(b"private database error", response.data)
        self.assertEqual(self.db.records["users"][0]["appearance"], "espresso")

    def test_missing_appearance_column_does_not_attempt_migration(self):
        del self.db.records["users"][0]["appearance"]
        self.assertIn(b'data-theme="graphite"', self.client.get("/").data)
        self.save("plum")
        self.assertNotIn("appearance", self.db.records["users"][0])

    def test_all_dashboard_tabs_use_saved_theme(self):
        for tab in ("overview", "analytics", "activity", "profile"):
            response = self.client.get("/dashboard?tab=" + tab)
            self.assertEqual(response.status_code, 200)
            self.assertIn(b'<html lang="en" data-theme="espresso">', response.data)

    def test_auth_pages_do_not_load_themes(self):
        for path in ("/login", "/register"):
            response = self.module.app.test_client().get(path)
            self.assertEqual(response.status_code, 200)
            self.assertNotIn(b"themes.css", response.data)
            self.assertNotIn(b"theme.js", response.data)
            self.assertNotIn(b"data-theme", response.data)


if __name__ == "__main__":
    unittest.main()
