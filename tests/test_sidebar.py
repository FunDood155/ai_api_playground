"""Offline rendered sidebar semantics; interactive coverage uses browser fixtures."""
from html.parser import HTMLParser
import unittest

from test_themes import Database, load_test_app


class SidebarParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links, self.buttons = [], []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'a' and attrs.get('href', '').startswith('/conversation/'):
            self.links.append(attrs)
        if tag == 'button' and attrs.get('class') in ('rename-button', 'delete-button'):
            self.buttons.append(attrs)


class SidebarTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = Database()
        self.module.supabase = self.db
        self.title = '<img src=x onerror=alert(1)> ' + 'Long title ' * 100
        self.db.records['conversations'] = [dict(
            id=i, user_id=1, title=self.title if i == 1 else 'Other chat',
            model_id='gemini-3.6-flash', fallback_mode='off', fallback_models=[],
            created_at='2026-10-26T10:00:00Z',
        ) for i in (1, 2)]
        self.client = self.module.app.test_client()
        with self.client.session_transaction() as session:
            session.update(user_id=1, username='Offline user')

    def parse(self, path):
        response = self.client.get(path)
        self.assertEqual(response.status_code, 200)
        parsed = SidebarParser()
        parsed.feed(response.get_data(as_text=True))
        return parsed, response

    def test_selection_and_named_buttons_in_all_themes(self):
        for theme in ('dark', 'light', 'espresso', 'aqua', 'forest', 'plum'):
            self.db.records['users'][0]['appearance'] = theme
            parsed, _ = self.parse('/?conversation_id=2')
            self.assertEqual([a['href'] for a in parsed.links if a.get('aria-current') == 'page'], ['/conversation/2'])
            self.assertEqual([(b['type'], b['aria-label']) for b in parsed.buttons],
                             [('button', 'Rename conversation'), ('submit', 'Delete conversation')] * 2)
            self.assertTrue(all('tabindex' not in b and 'hidden' not in b for b in parsed.buttons))

    def test_new_chat_has_no_false_current_link(self):
        parsed, _ = self.parse('/')
        self.assertFalse(any(a.get('aria-current') for a in parsed.links))

    def test_full_title_is_escaped_without_truncating_accessible_text(self):
        _, response = self.parse('/?conversation_id=1')
        html = response.get_data(as_text=True)
        self.assertNotIn('<img src=x onerror=alert(1)>', html)
        self.assertIn('&lt;img src=x onerror=alert(1)&gt;', html)
        self.assertIn('Long title ' * 100, html)


    def test_delete_requires_confirmation_script(self):
        parsed, response = self.parse('/?conversation_id=1')
        delete_buttons = [b for b in parsed.buttons if b.get("aria-label") == "Delete conversation"]
        self.assertTrue(delete_buttons)
        self.assertTrue(all("disabled" in button for button in delete_buttons))
        html = response.get_data(as_text=True)
        self.assertIn("data-confirm-delete", html)
        self.assertNotIn("onsubmit=", html)


if __name__ == '__main__':
    unittest.main()
