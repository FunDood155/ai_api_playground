"""Offline rendered sidebar semantics; interactive coverage uses browser fixtures."""
from html.parser import HTMLParser
import unittest

from test_themes import Database, load_test_app


class SidebarParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links, self.buttons = [], []
        self.in_template = False

    def handle_starttag(self, tag, attrs):
        if tag == 'template':
            self.in_template = True
        if self.in_template:
            return
        attrs = dict(attrs)
        if tag == 'a' and attrs.get('href', '').startswith('/conversation/'):
            self.links.append(attrs)
        if tag == 'button' and attrs.get('class') == 'conversation-actions':
            self.buttons.append(attrs)

    def handle_endtag(self, tag):
        if tag == "template":
            self.in_template = False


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
        for theme in ('tarvx', 'dark', 'light', 'espresso', 'aqua', 'forest', 'plum'):
            self.db.records['users'][0]['appearance'] = theme
            parsed, _ = self.parse('/?conversation_id=2')
            self.assertEqual([a['href'] for a in parsed.links if a.get('aria-current') == 'page'], ['/conversation/2'])
            self.assertEqual(len(parsed.buttons), 2)
            self.assertTrue(all(b["aria-label"].startswith("Actions for ") for b in parsed.buttons))
            self.assertTrue(all(b["aria-expanded"] == "false" for b in parsed.buttons))

    def test_new_chat_has_no_false_current_link(self):
        parsed, _ = self.parse('/')
        self.assertFalse(any(a.get('aria-current') for a in parsed.links))

    def test_full_title_is_escaped_without_truncating_accessible_text(self):
        _, response = self.parse('/?conversation_id=1')
        html = response.get_data(as_text=True)
        self.assertNotIn('<img src=x onerror=alert(1)>', html)
        self.assertIn('&lt;img src=x onerror=alert(1)&gt;', html)
        self.assertIn('Long title ' * 100, html)


    def test_groups_keep_creation_order_and_exclude_other_view(self):
        def row(cid, day, pinned=False, archived=False):
            return dict(id=cid, user_id=1, title=f"Conversation {cid}", created_at=f"2026-10-{day}T00:00:00Z",
                        is_pinned=pinned, is_archived=archived)
        self.db.records['conversations'] += [
            row(3, 24, pinned=True), row(4, 28, pinned=True),
            row(5, 27, archived=True), row(6, 29, archived=True),
        ]
        normal, response = self.parse('/?view=invalid')
        self.assertEqual([a['href'] for a in normal.links], ['/conversation/4', '/conversation/3', '/conversation/1', '/conversation/2'])
        self.assertIn(b'id="pinned-heading"', response.data)
        archived, response = self.parse('/?view=archived')
        self.assertEqual([a['href'] for a in archived.links], ['/conversation/6', '/conversation/5'])
        self.assertNotIn(b'id="pinned-heading"', response.data)
        self.assertIn(b'Back to conversations', response.data)

    def test_group_controls_and_unique_account_launcher_without_standalone_workspace(self):
        _, response = self.parse('/')
        html=response.get_data(as_text=True)
        for name in ('pinned','projects','recent'):
            self.assertIn(f'data-sidebar-toggle="{name}" aria-expanded="true" aria-controls="sidebar-{name}-content"',html)
        self.assertEqual(html.count('id="workspace-launch"'),1)
        self.assertNotIn('id="workspace-sidebar"',html)
        self.assertIn('data-workspace-launch-label>Memory &amp; Projects',html)
        _, response=self.parse('/?view=archived')
        self.assertNotIn('data-sidebar-toggle=',response.get_data(as_text=True))

    def test_delete_requires_confirmation_script(self):
        _, response = self.parse('/?conversation_id=1')
        html = response.get_data(as_text=True)
        self.assertNotIn('class="delete-button"', html)
        self.assertIn("data-confirm-delete", html)
        self.assertNotIn("onsubmit=", html)


if __name__ == '__main__':
    unittest.main()
