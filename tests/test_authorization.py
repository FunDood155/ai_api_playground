"""Two-account authorization regressions; providers/database are offline fakes."""
from copy import deepcopy
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from conversation_titles import issue_title_ticket, TitleAttempts
import test_security as security_fixture
from test_security import SecurityDatabase, SecurityQuery
from dashboard_metrics import load_user_history

class SearchQuery(SecurityQuery):
    def ilike(self, key, pattern):
        self.filters.append(lambda row: pattern.strip('%').lower() in row.get(key, '').lower())
        return self

class IsolationDatabase(SecurityDatabase):
    def table(self, name):
        return SearchQuery(self, name)

class AuthorizationTests(unittest.TestCase):
    setUpClass = classmethod(security_fixture.SecurityRouteTests.setUpClass.__func__)
    post = security_fixture.SecurityRouteTests.post

    def setUp(self):
        security_fixture.SecurityRouteTests.setUp(self)
        records = self.db.records
        self.db = IsolationDatabase(); self.db.records = records
        self.module.supabase = self.db
        self.module.title_attempts = TitleAttempts()
        self.db.records['messages'] = [dict(id=cid*10+i, conversation_id=cid, role=role, content=f'needle {label}', status='completed' if role=='user' else None, created_at=f'2026-10-24T10:00:0{i}Z') for cid,label in [(1,'OWNER A'),(2,'SECRET B')] for i,role in [(1,'user'),(2,'ai')]]
        self.provider = Mock()
        self.provider.send_message.return_value = SimpleNamespace(text='safe reply', model_version=None, usage_metadata=None)

    def test_foreign_missing_chat_and_switch_before_sensitive_work(self):
        for cid in [2,999]:
            for url in [f'/?conversation_id={cid}',f'/conversation/{cid}']:
                self.assertEqual(self.client.get(url).status_code,404)
            with patch.object(self.module,'create_conversation_chat') as provider:
                before=deepcopy(self.db.records)
                self.assertEqual(self.post('/',dict(conversation_id=cid,prompt='attack')).status_code,404)
                provider.assert_not_called(); self.assertEqual(self.db.records,before)
        self.assertFalse(any(q.name=='messages' for q in self.db.queries))
        self.assertEqual(self.db.rpc_calls,[])

    def test_owned_load_send_and_new_chat_ignore_forged_owner(self):
        response=self.client.get('/?conversation_id=1&user_id=2')
        self.assertEqual(response.status_code,200); self.assertIn(b'OWNER A',response.data); self.assertNotIn(b'SECRET B',response.data)
        before=deepcopy([m for m in self.db.records['messages'] if m['conversation_id']==2])
        with patch.object(self.module,'create_conversation_chat',return_value=self.provider):
            self.assertEqual(self.post('/',dict(conversation_id=1,user_id=2,prompt='valid')).status_code,200)
            self.assertEqual(self.post('/',dict(user_id=2,prompt='new chat')).status_code,200)
        self.assertEqual(self.db.records['conversations'][-1]['user_id'],1)
        self.assertEqual([m for m in self.db.records['messages'] if m['conversation_id']==2],before)
        self.assertEqual(self.db.rpc_calls[0][1]['p_conversation_id'],1)

    def test_chat_helper_checks_owner_before_history_and_provider(self):
        with patch.object(self.module,'client') as provider:
            with self.assertRaises(PermissionError): self.module.create_conversation_chat(2,1,'gemini-3.6-flash')
            provider.chats.create.assert_not_called()
            self.assertFalse(any(q.name=='messages' for q in self.db.queries))
            self.module.create_conversation_chat(1,1,'gemini-3.6-flash')
            self.assertIn('OWNER A',str(provider.chats.create.call_args)); self.assertNotIn('SECRET B',str(provider.chats.create.call_args))

    def test_foreign_missing_rename_delete_model_fallback_unchanged(self):
        before=deepcopy(self.db.records)
        for cid in [2,999]:
            for action,data,status in [('rename-conversation',dict(title='attack'),302),('delete-conversation',{},302)]:
                self.assertEqual(self.post(f'/{action}/{cid}',dict(user_id=2,**data)).status_code,status)
            self.assertEqual(self.post(f'/conversation/{cid}/model',dict(model_id='gemini-3.6-flash')).status_code,404)
            self.assertEqual(self.post(f'/conversation/{cid}/fallback',dict(fallback_mode='off')).status_code,404)
        self.assertEqual(self.db.records,before)

    def test_pin_archive_mutations_are_owner_scoped_and_csrf_protected(self):
        for row in self.db.records['conversations']:
            row.update(is_pinned=False, is_archived=False)
        before = deepcopy(self.db.records)
        for cid in (2, 999):
            for action in ('pin', 'unpin', 'archive', 'unarchive'):
                self.assertEqual(self.post(f'/conversation/{cid}/state', {'action': action}).status_code, 404)
        self.assertEqual(self.post('/conversation/1/state', {'action': 'unsupported'}).status_code, 400)
        self.assertEqual(self.client.post('/conversation/1/state', data={'action': 'pin'}).status_code, 403)
        self.assertEqual(self.client.get('/conversation/1/state').status_code, 405)
        self.assertEqual(self.module.app.test_client().post('/conversation/1/state', data={'action': 'pin'}).location, '/login')
        self.assertEqual(self.db.records, before)

    def test_pin_archive_transitions_and_stale_pin(self):
        row = self.db.records['conversations'][0]
        row.update(is_pinned=False, is_archived=False)
        messages = deepcopy(self.db.records['messages'])
        def change(action, view=''):
            return self.post('/conversation/1/state', {
                'action': action, 'return_conversation_id': '1', 'view': view,
            })
        self.assertEqual(change('pin').location, '/?conversation_id=1')
        self.assertTrue(row['is_pinned'])
        self.assertEqual(change('unpin').status_code, 302)
        self.assertFalse(row['is_pinned'])
        self.assertEqual(change('pin').status_code, 302)
        self.assertEqual(change('archive').location, '/')
        self.assertTrue(row['is_archived'])
        self.assertFalse(row['is_pinned'])
        self.assertEqual(change('pin').status_code, 404)
        self.assertEqual(self.client.get('/conversation/1').location, '/?conversation_id=1&view=archived')
        self.assertEqual(self.client.get('/?conversation_id=1').location, '/?conversation_id=1&view=archived')
        self.assertIn(b'OWNER A', self.client.get('/?conversation_id=1&view=archived').data)
        self.assertEqual(change('unarchive', 'archived').location, '/?conversation_id=1')
        self.assertFalse(row['is_archived'])
        self.assertFalse(row['is_pinned'])
        self.assertEqual(self.db.records['messages'], messages)

        def archive_before_update(query):
            if query.updates == {'is_pinned': True}:
                row.update(is_archived=True, is_pinned=False)
        self.db.before_execute = archive_before_update
        self.assertEqual(change('pin').status_code, 404)
        self.assertFalse(row['is_pinned'])

    def test_archived_search_sender_filter_and_direct_links_stay_owner_scoped(self):
        for row in self.db.records['conversations']:
            row.update(is_archived=True, is_pinned=False)
        self.assertEqual(self.client.get('/search-messages?q=needle').json['conversation_ids'], [])
        self.assertEqual(self.client.get('/search-messages?q=needle&view=invalid').json['conversation_ids'], [])
        archived = self.client.get('/search-messages?q=needle&view=archived&role=user').json
        self.assertEqual(archived['conversation_ids'], [1])
        self.assertEqual([m['message_id'] for m in archived['matches']], [11])
        self.assertNotIn('SECRET B', str(archived))
        self.assertEqual(self.client.get('/?conversation_id=2&view=archived').status_code, 404)
        old = self.client.get('/?conversation_id=1&jump_message_id=11&jump_query=needle&_external=1')
        self.assertEqual(old.location, '/?conversation_id=1&view=archived')
        with patch.object(self.module, 'create_conversation_chat', return_value=self.provider):
            self.assertEqual(self.post('/', {'conversation_id': 1, 'prompt': 'archived reply'}).status_code, 200)
        self.assertTrue(self.db.records['conversations'][0]['is_archived'])
        self.assertEqual(self.client.get('/export-conversation/1?format=txt').status_code, 200)

    def test_exports_all_formats_modes_and_selection(self):
        for fmt in ['txt','md','pdf','json']:
            for mode in ['clean','complete','successful']:
                for cid in [2,999]:
                    self.db.queries.clear(); url=f'/export-conversation/{cid}?format={fmt}&mode={mode}'
                    self.assertEqual(self.client.get(url).status_code,404)
                    self.assertEqual(self.post(url,dict(selection='selected',group_ids='21')).status_code,404)
                    self.assertFalse(any(q.name=='messages' for q in self.db.queries))
                url=f'/export-conversation/1?format={fmt}&mode={mode}'
                response=self.client.get(url); self.assertEqual(response.status_code,200); self.assertNotIn(b'SECRET B',response.data)
                self.assertEqual(self.post(url,dict(selection='selected',group_ids='21')).status_code,400)
                self.assertEqual(self.post(url,dict(selection='selected',group_ids='11')).status_code,200)

    def test_previews_search_and_empty_history(self):
        for cid in [2,999]: self.assertEqual(self.client.get(f'/export-conversation/{cid}/messages').status_code,404)
        self.assertFalse(any(q.name=='messages' for q in self.db.queries))
        response=self.client.get('/export-conversation/1/messages'); self.assertEqual(response.status_code,200); self.assertNotIn(b'SECRET B',response.data)
        for role in ['all','user','ai']:
            response=self.client.get('/search-messages?q=needle&user_id=2&role='+role)
            self.assertEqual(response.status_code,200); self.assertNotIn(b'SECRET B',response.data)
            self.assertEqual(response.json['conversation_ids'],[1])
        self.db.records['conversations']=[r for r in self.db.records['conversations'] if r['user_id']!=1]
        self.db.queries.clear(); self.assertEqual(load_user_history(self.db,1),([],[]))
        self.assertEqual(self.client.get('/search-messages?q=needle').json['conversation_ids'],[])
        self.assertFalse(any(q.name=='messages' for q in self.db.queries))

    def test_dashboard_profile_exports_use_session_owner(self):
        for tab in ['overview','analytics','activity','profile']:
            response=self.client.get('/dashboard?range=all&user_id=2&tab='+tab)
            self.assertEqual(response.status_code,200); self.assertNotIn(b'SECRET B',response.data)
            if tab=='profile': self.assertIn(b'Account 1',response.data)
        # ADMIN_01: no configured admin identity in this ordinary-account fixture.
        self.assertEqual(self.client.get('/dashboard?tab=admin&user_id=2').status_code,403)
        for fmt in ['csv','json']:
            response=self.client.get('/dashboard/export?range=all&user_id=2&format='+fmt)
            self.assertEqual(response.status_code,200)
            if fmt=='json': self.assertEqual({r['conversation_id'] for r in response.json['requests']},{1})
        other=deepcopy(self.db.records['users'][1])
        for action,fields in [('display_name',dict(display_name='Own name')),('appearance',dict(appearance='plum')),('avatar',dict(avatar_action='preset',avatar_preset='robot')),('preferences',dict(default_model_id='gemini-3.6-flash',default_fallback_mode='off'))]:
            self.assertEqual(self.post('/dashboard/profile',dict(action=action,user_id=2,**fields)).status_code,302)
            self.assertEqual(self.db.records['users'][1],other)
        conversations,messages=load_user_history(self.db,2)
        self.assertEqual([r['id'] for r in conversations],[2]); self.assertEqual({m['id'] for m in messages},{21,22})

    def test_title_ticket_does_not_grant_ownership(self):
        for owner,cid in [(2,2),(1,2),(1,999)]:
            ticket=issue_title_ticket(self.app.secret_key,self.token,owner,cid,21,'Other chat')
            with patch.object(self.module,'generate_title') as provider:
                response=self.client.post(f'/conversation/{cid}/title',json={'ticket':ticket},headers={'X-CSRF-Token':self.token})
                self.assertEqual(response.status_code,403 if owner==2 else 404); provider.assert_not_called()
        self.assertFalse(any(q.name=='messages' for q in self.db.queries))

    def test_anonymous_all_private_endpoints_no_sensitive_work(self):
        client=self.app.test_client()
        gets=['/','/conversation/1','/new-chat','/search-messages?q=needle','/export-conversation/1/messages','/export-conversation/1','/dashboard','/dashboard/export','/models/availability']
        posts=['/','/conversation/1/title','/conversation/1/model','/conversation/1/fallback','/rename-conversation/1','/delete-conversation/1','/export-conversation/1','/dashboard/profile']
        with patch.object(self.module,'client') as provider:
            for url in gets: self.assertIn(client.get(url).status_code,[302,401])
            for url in posts: self.assertIn(client.post(url).status_code,[302,401])
            self.assertEqual(self.db.queries,[]); self.assertEqual(self.db.rpc_calls,[]); self.assertEqual(provider.mock_calls,[])

    def test_invalid_ids_and_deleted_conversation(self):
        for cid in ['bad','-1','0','1.5']:
            self.assertEqual(self.client.get('/?conversation_id='+cid).status_code,404)
            self.assertEqual(self.post('/',dict(conversation_id=cid,prompt='invalid')).status_code,400)
        self.db.records['conversations']=[]
        self.assertEqual(self.post('/',dict(conversation_id=1,prompt='deleted')).status_code,404)
        self.assertFalse(any(q.name=='messages' for q in self.db.queries))

    def test_owner_lost_or_deleted_during_generation_no_rpc_or_cleanup(self):
        for delete in [False,True]:
            self.setUp()
            def lose_owner(*args):
                if delete: self.db.records['conversations']=[r for r in self.db.records['conversations'] if r['id']!=1]
                else: self.db.records['conversations'][0]['user_id']=2
                return SimpleNamespace(text='must not persist',model_version=None,usage_metadata=None)
            self.provider.send_message.side_effect=lose_owner
            with patch.object(self.module,'create_conversation_chat',return_value=self.provider):
                response=self.post('/',dict(conversation_id=1,prompt='slow request'))
            self.assertEqual(response.status_code,404); self.assertNotIn(b'must not persist',response.data)
            self.assertEqual(self.db.rpc_calls,[])
            self.assertFalse(any(q.updates for q in self.db.queries if q.name=='messages'))

    def test_cleanup_scopes_message_conversation_role_and_status(self):
        before=deepcopy(self.db.records['messages'])
        self.module.fail_owned_prompt(21,1,1); self.module.fail_owned_prompt(21,2,1)
        self.module.fail_owned_prompt(12,1,1); self.module.fail_owned_prompt(11,1,1)
        self.assertEqual(self.db.records['messages'],before)
        self.db.before_execute=Mock(side_effect=RuntimeError('private text'))
        self.module.fail_owned_prompt(11,1,1)
        self.assertEqual(self.db.records['messages'],before)

    def test_unknown_chat_failure_preserves_prompt_and_no_raw_logging(self):
        before=deepcopy(self.db.records['messages'])
        self.provider.send_message.side_effect=RuntimeError('PRIVATE provider body')
        with patch.object(self.module,'create_conversation_chat',return_value=self.provider),patch('builtins.print') as output:
            response=self.post('/',dict(conversation_id=1,prompt='retry later'))
            self.assertEqual(response.status_code,503); self.assertNotIn(b'PRIVATE',response.data); output.assert_not_called()
        self.assertEqual(self.db.records['messages'][:4],before)
        self.assertEqual(self.db.records['messages'][-1]['status'],'pending')
        self.assertEqual(response.json['outcome'],'unknown')

    def test_settings_race_stops_before_prompt_insert(self):
        def lose_owner(query):
            if query.name == 'conversations' and query.updates:
                self.db.records['conversations'][0]['user_id'] = 2
        self.db.before_execute = lose_owner
        other_model = next(mid for mid in self.module.MODEL_LABELS if mid != 'gemini-3.6-flash')
        with patch.object(self.module, 'create_conversation_chat') as provider:
            response = self.post('/', dict(conversation_id=1, prompt='stale', model_id=other_model))
            self.assertEqual(response.status_code, 404)
            provider.assert_not_called()
        self.assertFalse(any(q.name == 'messages' for q in self.db.queries))

    def test_new_conversation_returned_id_is_rechecked(self):
        original = SearchQuery.execute
        def wrong_return(query):
            result = original(query)
            if query.name == 'conversations' and query.inserts:
                result.data[0]['id'] = 2
            return result
        with patch.object(SearchQuery, 'execute', wrong_return), patch.object(self.module, 'create_conversation_chat') as provider:
            self.assertEqual(self.post('/', dict(prompt='new chat')).status_code, 404)
            provider.assert_not_called()
        self.assertFalse(any(q.name == 'messages' for q in self.db.queries))

    def test_private_responses_no_store(self):
        for url in ['/export-conversation/1?format=txt','/export-conversation/1?format=json','/export-conversation/1/messages','/search-messages?q=needle','/dashboard','/?conversation_id=2']:
            self.assertIn('no-store',self.client.get(url).headers.get('Cache-Control',''))
