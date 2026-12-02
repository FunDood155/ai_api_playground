"""Offline dashboard tests: no Supabase, Gemini, or file-system writes."""
import base64
from datetime import datetime, timezone
from io import BytesIO
import unittest

from backend.dashboard_metrics import (
    build_dashboard, window_from_args, load_user_history, utc_datetime,
)
from backend.dashboard_profile import safe_preferences, validate_preferences, process_avatar, avatar_updates, profile_save_message


NOW = datetime(2026, 10, 20, 12, tzinfo=timezone.utc)


def conversation(cid, date="2026-10-20T01:00:00Z", title="My chat"):
    return {"id": cid, "title": title, "created_at": date, "model_id": "model-primary"}


def message(mid, cid, role, stamp="2026-10-20T10:00:00Z", **extra):
    return {"id": mid, "conversation_id": cid, "role": role,
            "created_at": stamp, "status": extra.pop("status", None), **extra}


class Form(dict):
    def getlist(self, key):
        return self.get(key, [])


class FakeQuery:
    def __init__(self, rows):
        self.rows = list(rows)
    def select(self, *a, **k):
        return self
    def eq(self, key, value):
        self.rows = [r for r in self.rows if r.get(key) == value]
        return self
    def in_(self, key, values):
        self.rows = [r for r in self.rows if r.get(key) in values]
        return self
    def order(self, key):
        self.rows.sort(key=lambda r: r[key])
        return self
    def range(self, start, stop):
        self.rows = self.rows[start:stop + 1]
        return self
    def execute(self):
        return type("Response", (), {"data": self.rows})()


class FakeDB:
    def __init__(self, records):
        self.records = records
    def table(self, name):
        return FakeQuery(self.records[name])


class DashboardMetricsTests(unittest.TestCase):
    def setUp(self):
        self.conversations = [conversation(1)]
        self.messages = [
            message(1, 1, "user", status="completed"),
            message(2, 1, "ai", ai_model_id="backup", ai_preferred_model_id="primary",
                    ai_model_attempts=[
                        {"model_id": "primary", "result": "error", "status_code": 503, "elapsed_ms": 100},
                        {"model_id": "backup", "result": "success", "status_code": None, "elapsed_ms": 200},
                    ], ai_model_usage={
                        "prompt_token_count": 20, "candidates_token_count": 30,
                        "total_token_count": 50,
                    }),
            message(3, 1, "user", status="failed", ai_preferred_model_id="primary",
                    ai_model_attempts=[
                        {"model_id": "primary", "result": "error", "status_code": 429, "elapsed_ms": 75}
                    ]),
            message(4, 1, "user", stamp="2026-10-19T01:00:00Z", status="completed"),
            message(5, 1, "ai", stamp="2026-10-19T01:00:03Z"),  # historic untracked
        ]

    def dashboard(self, period="30"):
        return build_dashboard(
            self.conversations, self.messages, window_from_args({"range": period}, NOW),
            {"primary": "Primary", "backup": "Backup"}, NOW
        )

    def test_request_counts_and_fallback_attribution(self):
        data = self.dashboard()
        self.assertEqual(data["summary"]["conversations"], 1)
        self.assertEqual(data["summary"]["messages"], 5)
        self.assertEqual(data["summary"]["requests"], 3)
        self.assertEqual(data["summary"]["responses"], 2)
        self.assertEqual(data["summary"]["failed_requests"], 1)
        self.assertEqual(data["fallback"]["rescued"], 1)
        self.assertEqual(data["fallback"]["failed_attempts"], 2)
        self.assertEqual(data["fallback"]["multi_attempt_requests"], 1)
        self.assertEqual(data["fallback"]["events"], 1)
        self.assertEqual([(model["id"], model["count"]) for model in data["fallback"]["backups"]],
                         [("backup", 1)])
        self.assertEqual(data["fallback"]["success_rate"], 100.0)

    def test_failed_backup_attempts_are_counted_without_success(self):
        # Two switches on a fully failed request; neither is a new AI reply.
        self.messages.append(message(
            6, 1, "user", status="failed", ai_preferred_model_id="primary",
            ai_model_attempts=[
                {"model_id": "primary", "result": "error", "status_code": 429, "elapsed_ms": 10},
                {"model_id": "backup", "result": "error", "status_code": 503, "elapsed_ms": 20},
                {"model_id": "third", "result": "error", "status_code": 503, "elapsed_ms": 30},
            ],
        ))
        data = self.dashboard()
        self.assertEqual(data["fallback"]["events"], 3)
        self.assertEqual(data["fallback"]["multi_attempt_requests"], 2)
        self.assertEqual(data["fallback"]["rescued"], 1)
        self.assertEqual(data["fallback"]["failed_attempts"], 5)
        self.assertEqual(data["summary"]["responses"], 2)
        self.assertEqual({model["id"]: model["count"] for model in data["fallback"]["backups"]},
                         {"backup": 2, "third": 1})

    def test_tokens_and_attempt_duration(self):
        data = self.dashboard()
        self.assertEqual(data["summary"]["tokens"], 50)
        self.assertEqual(data["summary"]["input_tokens"], 20)
        self.assertEqual(data["summary"]["output_tokens"], 30)
        self.assertEqual(data["summary"]["avg_ms"], 300)
        self.assertEqual(data["coverage"]["tokens"], 1)
        self.assertEqual(data["coverage"]["latency"], 1)
        self.assertEqual(data["models"][0]["avg_ms"], 200)

    def test_untracked_history_not_counted_as_zero(self):
        data = self.dashboard()
        self.assertEqual(data["models"][1]["label"], "Unknown / historic")
        self.assertIsNone(data["models"][1]["tokens"])
        day = next(d for d in data["chart"] if d["date"] == "2026-10-19")
        self.assertIsNone(day["tokens"])
        self.assertIsNone(day["avg_ms"])

    def test_one_day_filter_and_custom_range(self):
        custom = window_from_args(
            {"range": "custom", "from": "2026-10-20", "to": "2026-10-20"}, NOW
        )
        data = build_dashboard(self.conversations, self.messages, custom, {}, NOW)
        self.assertEqual(data["summary"]["requests"], 2)
        self.assertEqual(data["summary"]["responses"], 1)
        self.assertEqual(data["summary"]["tokens"], 50)
        self.assertEqual(len(data["report_rows"]), 2)

    def test_invalid_period_rejected(self):
        for bad in [
            {"range": "400"}, {"range": "custom", "from": "2026-10-21", "to": "2026-10-20"},
            {"range": "custom", "from": "nonsense", "to": "2026-10-20"}
        ]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                window_from_args(bad, NOW)

    def test_timezone_conversion(self):
        self.assertEqual(utc_datetime("2026-10-20T05:30:00+05:30").hour, 0)

    def test_report_metadata_never_contains_prompt_text(self):
        data = self.dashboard()
        for row in data["report_rows"]:
            self.assertFalse("content" in row)
            self.assertFalse("title" in row)
            self.assertIn("outcome", row)

    def test_user_scoped_queries(self):
        db = FakeDB({
            "conversations": [
                {**conversation(1), "user_id": 7},
                {**conversation(2), "user_id": 99},
            ],
            "messages": [
                message(1, 1, "user"),
                message(2, 2, "user"),
            ],
        })
        conversations, messages = load_user_history(db, 7)
        self.assertEqual([c["id"] for c in conversations], [1])
        self.assertEqual([m["id"] for m in messages], [1])

    def test_heatmap_and_weekly_trend(self):
        data = self.dashboard()
        self.assertEqual(len(data["heatmap"]), 365)
        self.assertTrue(data["weekly_chart"])
        self.assertGreater(sum(d["count"] for d in data["heatmap"]), 0)
        self.assertEqual(data["records"]["active_days"], 2)

    def test_heatmap_distinct_conversations_and_active_days(self):
        # Existing chats count as active when used, regardless of creation date.
        self.conversations = [
            conversation(1, date="2025-10-01T01:00:00Z"),
            conversation(2, date="2025-10-01T01:00:00Z"),
        ]
        self.messages = [
            message(10, 1, "user", stamp="2026-10-20T09:00:00Z"),
            message(11, 1, "ai", stamp="2026-10-20T09:01:00Z"),
            message(12, 1, "user", stamp="2026-10-20T09:02:00Z"),
            message(13, 2, "user", stamp="2026-10-20T09:03:00Z"),
            message(14, 1, "user", stamp="2026-10-19T09:00:00Z"),
            message(15, 2, "ai", stamp="2026-10-18T09:00:00Z"),
            message(16, 1, "user", stamp="2025-10-01T09:00:00Z"),
        ]
        data = self.dashboard()
        daily = {day["date"]: day for day in data["heatmap"]}
        self.assertEqual(daily["2026-10-20"]["count"], 3)
        self.assertEqual(daily["2026-10-20"]["conversations"], 2)
        self.assertEqual(daily["2026-10-19"]["conversations"], 1)
        self.assertEqual(daily["2026-10-18"]["count"], 0)
        self.assertEqual(daily["2026-10-18"]["conversations"], 1)
        self.assertEqual(data["records"]["active_days"], 2)
        self.assertEqual(len(data["heatmap"]), 365)


class DashboardProfileTests(unittest.TestCase):
    def test_defaults_before_migration(self):
        pref = safe_preferences({"username": "demo"})
        self.assertEqual(pref["mode"], "auto")
        self.assertEqual(pref["appearance"], "graphite")

    def test_custom_backup_validation(self):
        valid = Form({
            "default_model_id": "gemini-3.6-flash",
            "default_fallback_mode": "custom", "appearance": "light",
            "backup_models": ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
        })
        self.assertEqual(len(validate_preferences(valid)["default_fallback_models"]), 2)
        invalid = Form(dict(valid, backup_models=["gemini-3.6-flash"]))
        with self.assertRaises(ValueError):
            validate_preferences(invalid)

    def test_avatar_resized_to_safe_jpeg(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow not installed")
        raw = BytesIO()
        Image.new("RGB", (512, 512), "navy").save(raw, format="PNG")
        uri = process_avatar(BytesIO(raw.getvalue()))
        self.assertTrue(uri.startswith("data:image/jpeg;base64,"))
        jpg = base64.b64decode(uri.split(",", 1)[1])
        with Image.open(BytesIO(jpg)) as image:
            self.assertLessEqual(max(image.size), 256)


    def test_avatar_changes_require_explicit_operation(self):
        with self.assertRaisesRegex(ValueError, "Select an avatar"):
            avatar_updates(None, preset="cat")
        with self.assertRaisesRegex(ValueError, "Choose a photo"):
            avatar_updates("upload", preset="cat", upload=None)
        with self.assertRaisesRegex(ValueError, "Choose a photo"):
            avatar_updates("upload", preset="cat", upload=type("File", (), {"filename": ""})())

    def test_avatar_presets_and_remove_are_explicit(self):
        self.assertEqual(
            avatar_updates("preset", preset="cat"),
            {"avatar_preset": "cat", "avatar_image": None},
        )
        self.assertEqual(
            avatar_updates("remove"),
            {"avatar_preset": "initial", "avatar_image": None},
        )
        with self.assertRaisesRegex(ValueError, "valid preset"):
            avatar_updates("preset", preset="invalid")

    def test_avatar_upload_does_not_override_saved_preset(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow not installed")
        data = BytesIO()
        Image.new("RGB", (40, 40), "blue").save(data, format="PNG")
        image_upload = BytesIO(data.getvalue())
        image_upload.filename = "avatar.png"
        changes = avatar_updates("upload", preset="cat", upload=image_upload)
        self.assertEqual(set(changes), {"avatar_image"})
        self.assertTrue(changes["avatar_image"].startswith("data:image/jpeg;base64,"))

    def test_profile_success_notifications_are_action_specific(self):
        self.assertEqual(profile_save_message("display_name"), "Display name updated successfully.")
        self.assertEqual(profile_save_message("password"), "Password changed successfully.")
        self.assertEqual(profile_save_message("appearance"), "Theme saved successfully.")
        self.assertEqual(profile_save_message("preferences"), "Playground preferences saved successfully.")
        self.assertEqual(profile_save_message("avatar", "upload"), "Profile photo updated successfully.")
        self.assertEqual(profile_save_message("avatar", "preset"), "Avatar preset updated successfully.")
        self.assertEqual(profile_save_message("avatar", "remove"), "Avatar removed successfully.")
        with self.assertRaisesRegex(ValueError, "Unsupported avatar operation"):
            profile_save_message("avatar", None)
        with self.assertRaisesRegex(ValueError, "Unsupported profile action"):
            profile_save_message("unknown")


if __name__ == "__main__":
    unittest.main()
