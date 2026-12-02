"""Offline Activity display checks; no live clients, migrations or data writes."""
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
import unittest
from unittest.mock import patch

from backend.dashboard_activity import activity_months
from backend.dashboard_metrics import build_dashboard, window_from_args
from test_themes import Database, load_test_app


NOW = datetime(2026, 10, 23, 12, tzinfo=timezone.utc)


def days_between(start, end):
    return [
        {"date": (start + timedelta(days=i)).isoformat(), "count": i % 13,
         "conversations": i % 5}
        for i in range((end - start).days + 1)
    ]


class CalendarTests(unittest.TestCase):
    def test_full_windows_preserve_all_dates_and_metrics(self):
        # Leap day, year rollover, and the same named month in two years.
        for end in (date(2024, 3, 15), date(2025, 1, 1), date(2026, 10, 23)):
            with self.subTest(end=end):
                days = days_between(end - timedelta(days=364), end)
                original = deepcopy(days)
                months = activity_months(days)
                cells = [cell for month in months for cell in month["days"]]
                self.assertEqual([cell["day"] for cell in cells], original)
                self.assertEqual(len({cell["day"]["date"] for cell in cells}), 365)
                self.assertEqual(days, original)
                for month in months:
                    first = date.fromisoformat(month["days"][0]["day"]["date"])
                    monday = first - timedelta(days=first.weekday())
                    positions = set()
                    for cell in month["days"]:
                        current = date.fromisoformat(cell["day"]["date"])
                        self.assertEqual(cell["row"], current.isoweekday())
                        self.assertEqual(cell["column"], (current - monday).days // 7 + 1)
                        self.assertEqual(current.strftime("%Y-%m"), month["key"])
                        self.assertNotIn((cell["row"], cell["column"]), positions)
                        positions.add((cell["row"], cell["column"]))

    def test_partial_months_and_leap_day(self):
        months = activity_months(days_between(date(2024, 1, 31), date(2024, 3, 1)))
        self.assertEqual([len(m["days"]) for m in months], [1, 29, 1])
        self.assertEqual([m["weeks"] for m in months], [1, 5, 1])
        self.assertEqual(months[0]["days"][0]["row"], 3)  # Wednesday
        self.assertEqual(months[1]["days"][-1]["row"], 4)  # Leap Thursday
        self.assertEqual(months[2]["days"][0]["row"], 5)  # Friday
        self.assertEqual(months[1]["days"][-1]["label"], "Thursday, 29 February 2024 · UTC")

    def test_four_and_six_week_months(self):
        for start, end, weeks in ((date(2021, 2, 1), date(2021, 2, 28), 4),
                                  (date(2021, 5, 1), date(2021, 5, 31), 6)):
            with self.subTest(start=start):
                month = activity_months(days_between(start, end))[0]
                self.assertEqual(month["weeks"], weeks)
                self.assertEqual(month["days"][-1]["column"], weeks)

    def test_repeated_month_names_keep_years_separate(self):
        months = activity_months(days_between(date(2025, 10, 24), date(2026, 10, 23)))
        self.assertEqual(len(months), 13)
        self.assertEqual((months[0]["name"], months[-1]["name"]), ("October 2025", "October 2026"))

    def test_missing_entries_are_not_fabricated(self):
        days = days_between(date(2024, 2, 1), date(2024, 2, 29))[::7]
        month = activity_months(days)[0]
        self.assertEqual([cell["day"] for cell in month["days"]], days)
        self.assertEqual([cell["column"] for cell in month["days"]], [1, 2, 3, 4, 5])

    def test_empty_input_has_no_activity_cells(self):
        self.assertEqual(activity_months([]), [])


class Elements(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.tags = []
        self.text = []
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def handle_data(self, data):
        self.text.append(data.strip())

    def with_class(self, name):
        return [attrs for _, attrs in self.tags if name in attrs.get("class", "").split()]


class ActivityPageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = Database()
        self.module.supabase = self.db
        self.client = self.module.app.test_client()
        with self.client.session_transaction() as session:
            session.update(user_id=1, username="Account 1")
        self.db.records["conversations"] = [
            {"id": i, "user_id": 1, "title": f"Chat {i}",
             "created_at": f"2026-10-{i:02}T01:00:00Z", "model_id": "primary"}
            for i in range(1, 16)
        ] + [{"id": 99, "user_id": 2, "title": "PRIVATE OTHER ACCOUNT",
              "created_at": "2026-10-23T01:00:00Z"}]
        self.db.records["messages"] = [
            {"id": 1, "conversation_id": 1, "role": "user", "status": "completed",
             "created_at": "2026-10-22T01:00:00Z"},
            {"id": 2, "conversation_id": 2, "role": "ai", "status": "completed",
             "created_at": "2026-10-22T02:00:00Z"},
            {"id": 3, "conversation_id": 99, "role": "user", "status": "completed",
             "created_at": "2026-10-23T02:00:00Z"},
        ]

    def stats(self):
        return build_dashboard(self.db.records["conversations"][:-1],
                               self.db.records["messages"][:2],
                               window_from_args({}, NOW), {}, NOW)

    def render(self, stats):
        with patch.object(self.module, "build_dashboard", return_value=stats):
            response = self.client.get("/dashboard?tab=activity")
        self.assertEqual(response.status_code, 200)
        return response.get_data(as_text=True)

    def test_generation_values_and_native_attempt_table(self):
        usage = dict(requests=11, saved=9, known_attempts=17, known_tokens=83, without_token_totals=3)
        with patch.object(self.module, "regeneration_usage", side_effect=[usage, None]):
            html = self.client.get("/dashboard?tab=overview").get_data(as_text=True)
        for label, value in [("Requests", 11), ("Saved versions", 9), ("Recorded model attempts", 17), ("Known tokens", 83)]:
            self.assertIn(f"<dt>{label}</dt><dd>{value}</dd>", html)
            self.assertIn(f"<dt>{label}</dt><dd>Unavailable</dd>", html)
        self.assertIn("Requests without reported token totals: 3", html)
        stats = self.stats()
        stats["attempt_rows"] = [dict(date_utc=None, model=str(i), outcome="ok",
                                      status_code=None, elapsed_ms=None) for i in range(50)]
        with patch.object(self.module, "build_dashboard", return_value=stats):
            html = self.client.get("/dashboard?tab=analytics").get_data(as_text=True)
        self.assertEqual(html.count("<tr data-attempt>"), 50)
        self.assertIn("Showing 50 of 50 recent attempts", html)

    def test_rendered_dates_levels_and_accessible_native_details(self):
        stats = self.stats()
        counts = (0, 1, 2, 4, 5, 9, 10, 30)
        for day, count in zip(stats["heatmap"], counts):
            day["count"] = count
        elements = Elements(self.render(stats))
        cells = [attrs for _, attrs in elements.tags if "data-date" in attrs]
        self.assertEqual([cell["data-date"] for cell in cells], [d["date"] for d in stats["heatmap"]])
        self.assertEqual([cell["class"] for cell in cells[:8]],
                         [f"day level-{level}" for level in (0, 1, 2, 2, 3, 3, 4, 4)])
        cell = next(c for c in cells if c["data-date"] == "2026-10-22")
        self.assertIn("1 prompt · 2 active conversations", cell["aria-label"])
        self.assertEqual(cell["title"], cell["aria-label"])
        self.assertIn("Thursday, 22 October 2026 · UTC", cell["title"])
        self.assertTrue(all(c["tabindex"] == "0" for c in cells))

    def test_all_seven_records_and_existing_recent_entries_are_preserved(self):
        stats = self.stats()
        stats["records"]["all_time_most_used"] = "gemini-" + "long-model-" * 20
        stats["recent"][0]["title"] = '<script>alert("title")</script> ' + "Long title " * 30
        original = deepcopy(stats)
        html = self.render(stats)
        elements = Elements(html)
        self.assertEqual(len(elements.with_class("record")), 7)
        self.assertEqual(len(elements.with_class("activity-highlights")), 1)
        self.assertEqual(len(elements.with_class("activity-usage")), 1)
        links = elements.with_class("activity-conversation")
        self.assertEqual([link["href"] for link in links],
                         [f'/conversation/{c["id"]}' for c in stats["recent"]])
        self.assertEqual(len(links), 12)  # Preserve the current backend limit.
        self.assertIn(stats["recent"][0]["title"].strip(), elements.text)
        self.assertNotIn('<script>alert("title")</script>', html)
        self.assertIn(stats["records"]["all_time_most_used"], elements.text)
        self.assertIn("Thu, 22 Oct 2026", elements.text)
        self.assertIn("19–25 Oct 2026", elements.text)
        self.assertEqual(stats, original)

    def test_empty_historic_state_in_all_six_themes(self):
        stats = build_dashboard([], [], window_from_args({}, NOW), {}, NOW)
        for theme in ("graphite", "porcelain", "dark", "espresso", "forest", "plum"):
            with self.subTest(theme=theme):
                self.db.records["users"][0]["appearance"] = theme
                html = self.render(stats)
                self.assertIn(f'data-theme="{theme}"', html)
                self.assertIn("No conversations to display yet.", html)
                self.assertIn("Unavailable (historic account)", html)
                self.assertIn("No token metadata", html)
                self.assertEqual(len(Elements(html).with_class("record")), 7)

    def test_route_authentication_and_owned_conversation_links(self):
        # Exercise real history scoping, not the patched display-only fixture.
        response = self.client.get("/dashboard?tab=activity")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn(b"PRIVATE OTHER ACCOUNT", response.data)
        self.assertNotIn(b'href="/conversation/99"', response.data)
        self.assertEqual(self.client.get("/conversation/99").status_code, 404)
        own = self.client.get("/conversation/1")
        self.assertEqual(own.status_code, 302)
        self.assertTrue(own.location.endswith("/?conversation_id=1"))
        with self.client.session_transaction() as session:
            session.clear()
        response = self.client.get("/dashboard?tab=activity")
        self.assertEqual(response.status_code, 302)
        self.assertTrue(response.location.endswith("/login"))



class ActivityDateDisplayTests(unittest.TestCase):
    def test_utc_days_and_iso_week_boundaries(self):
        from backend.dashboard_metrics import activity_date
        for raw, label in [
            ("2026-10-15", "Thu, 15 Oct 2026"),
            ("2026-W42", "12–18 Oct 2026"),
            ("2020-W53", "28 Dec 2020–03 Jan 2021"),
            ("2025-W01", "30 Dec 2024–05 Jan 2025"),
            ("2026-W14", "30 Mar–05 Apr 2026"),
            ("2021-W53", "Unavailable"),
            (None, "Unavailable"),
        ]:
            with self.subTest(raw=raw):
                self.assertEqual(activity_date(raw), label)


if __name__ == "__main__":
    unittest.main()
