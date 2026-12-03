"""Offline HTTP/orchestration tests. SQL/concurrency/real Storage NOT established."""
from copy import deepcopy
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from support import load_test_app
from test_authorization import IsolationDatabase
from project_delete_fixture import ProjectDeleteFixture
from backend.workspace_service import WorkspaceService


class ProjectDeletionTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_test_app()

    def setUp(self):
        self.db = self.module.supabase = IsolationDatabase()
        self.db.records['conversations'] = [
            dict(id=i, user_id=1 if i < 4 else 2, title='Chat',
                 is_pinned=i == 2, is_archived=i == 3) for i in range(1, 5)]
        self.db.records['messages'] = [dict(id=i, conversation_id=i, role='user',
            status='completed', content='History') for i in range(1, 5)]
        self.ws = ProjectDeleteFixture(self.db)
        self.service = self.module.workspace_service = WorkspaceService(True, self.ws)
        self.user = self.module.app.test_client()
        with self.user.session_transaction() as s:
            s.update(user_id=1, username='User', dashboard_csrf='token')
        self.pid = str(uuid4())
        self.ws.apply(1, 'project_create', dict(id=self.pid, name='Project', nonce=str(uuid4())))
        self.ws.members.update({1: self.pid, 2: self.pid, 3: self.pid})
        self.ws.memories['project'] = dict(user_id=1, project_id=self.pid, content='Project memory')
        self.ws.memories['chat'] = dict(user_id=1, conversation_id=1, content='Chat memory')
        self.ws.memories['other'] = dict(user_id=2, conversation_id=4, content='Foreign memory')

    def post(self, action, **data):
        return self.user.post('/workspace/project-delete', json=dict(action=action, **data),
            headers={'X-CSRF-Token': 'token'})

    def activate_offline(self):
        self.service.project_delete_enabled = True
        self.ws.delete_active = True

    def prepare(self):
        self.activate_offline()
        response = self.post('preview', project_id=self.pid)
        self.assertEqual(response.status_code, 200)
        return response.json['operation_id']

    def begin(self, choice=False):
        oid = self.prepare()
        response = self.post('begin', operation_id=oid, delete_conversations=choice)
        self.assertEqual(response.status_code, 200)
        return oid

    def test_default_off_and_both_activation_gates_required(self):
        before = deepcopy(self.ws.projects)
        self.assertEqual(self.post('preview', project_id=self.pid).status_code, 503)
        self.service.project_delete_enabled = True
        self.assertEqual(self.post('preview', project_id=self.pid).status_code, 503)
        self.assertEqual(self.ws.projects, before)
        self.assertEqual(self.ws.operations, {})

    def test_session_csrf_and_exact_boolean_no_client_owner_or_paths(self):
        self.activate_offline()
        anonymous = self.module.app.test_client()
        self.assertEqual(anonymous.post('/workspace/project-delete', json={'action': 'preview'}).status_code, 401)
        self.assertEqual(self.user.post('/workspace/project-delete', json={'action': 'preview'}).status_code, 403)
        oid = self.prepare()
        for value in (None, 0, 1, 'false', 'true', []):
            self.assertEqual(self.post('begin', operation_id=oid, delete_conversations=value).status_code, 400)
        for extra in ({'user_id': 2}, {'file_id': str(uuid4())}, {'object_key': 'other/object'}):
            self.assertEqual(self.post('begin', operation_id=oid, delete_conversations=False, **extra).status_code, 400)
        self.assertEqual(self.ws.operations[oid]['state'], 'prepared')

    def test_foreign_project_and_operation_never_remove_bytes(self):
        self.activate_offline()
        foreign = str(uuid4())
        self.ws.apply(2, 'project_create', dict(id=foreign, name='Foreign', nonce=str(uuid4())))
        self.assertEqual(self.post('preview', project_id=foreign).status_code, 404)
        oid = self.ws.delete(2, 'preview', dict(project_id=foreign, operation_id=str(uuid4())))['operation_id']
        for action in ('status', 'step', 'finish'):
            self.assertEqual(self.post(action, operation_id=oid).status_code, 404)
        self.assertEqual(self.ws.storage_calls, [])

    def test_default_retains_messages_chat_memory_pin_archive_and_common_dropbox(self):
        fid = self.service.save_file(1, b'Project bytes', 'project.txt', self.pid, str(uuid4()))['id']
        common = self.service.save_file(1, b'Common bytes', 'common.txt', None, str(uuid4()))['id']
        conversations = deepcopy(self.db.records['conversations'])
        messages = deepcopy(self.db.records['messages'])
        self.ws.grants['selected'] = dict(user_id=1, cid=1, file_id=common, project_id=self.pid, used=False)
        self.ws.grants['foreign'] = dict(user_id=2, cid=4, file_id='other', project_id=None, used=False)
        oid = self.begin(False)
        self.assertTrue(self.ws.grants['selected']['used'])
        self.assertFalse(self.ws.grants['foreign']['used'])
        self.assertEqual(self.post('finish', operation_id=oid).status_code, 409)
        result = self.post('step', operation_id=oid)
        self.assertEqual(result.status_code, 200)
        self.assertNotIn('object_key', str(result.json))
        self.assertIn(fid, self.ws.files)  # Metadata survives until finalization.
        self.assertEqual(self.post('finish', operation_id=oid).json['state'], 'complete')
        self.assertEqual(self.db.records['conversations'], conversations)
        self.assertEqual(self.db.records['messages'], messages)
        self.assertIn('chat', self.ws.memories); self.assertIn('other', self.ws.memories)
        self.assertNotIn('project', self.ws.memories)
        self.assertIn(common, self.ws.files); self.assertNotIn(fid, self.ws.files)
        self.assertIn(self.ws.files[common]['object_key'], self.ws.objects)
        self.assertFalse(self.ws.members)

    def test_explicit_chats_mode_replay_cannot_expand_scope_or_change_choice(self):
        oid = self.begin(True)
        self.assertEqual(self.post('finish', operation_id=oid).json['state'], 'complete')
        self.assertEqual([c['id'] for c in self.db.records['conversations']], [4])
        self.assertEqual([m['conversation_id'] for m in self.db.records['messages']], [4])
        self.assertNotIn('chat', self.ws.memories)
        self.db.records['conversations'].append(dict(id=99, user_id=1, title='New'))
        self.assertEqual(self.post('finish', operation_id=oid).json['state'], 'complete')
        self.assertIn(99, [c['id'] for c in self.db.records['conversations']])
        self.assertEqual(self.post('begin', operation_id=oid, delete_conversations=False).status_code, 409)

    def test_unknown_storage_outcome_keeps_same_operation_for_explicit_resume_after_restart(self):
        fid = self.service.save_file(1, b'Bytes', 'file.txt', self.pid, str(uuid4()))['id']
        key = self.ws.files[fid]['object_key']
        oid = self.begin(False)
        self.ws.remove_then_raise = True
        self.assertEqual(self.post('step', operation_id=oid).status_code, 503)
        self.assertIn(fid, self.ws.files); self.assertNotIn(key, self.ws.objects)
        self.assertEqual(self.post('finish', operation_id=oid).status_code, 409)
        # A fresh Flask-side object still resumes the durable fixture operation.
        self.module.workspace_service = WorkspaceService(True, self.ws, True)
        reopened = self.post('preview', project_id=self.pid).json
        self.assertEqual(reopened['operation_id'], oid)
        self.assertEqual(self.post('step', operation_id=oid).status_code, 200)
        self.assertEqual(self.post('finish', operation_id=oid).json['state'], 'complete')
        self.assertEqual([keys for verb, keys in self.ws.storage_calls if verb == 'remove'], [[key], [key]])

    def test_pending_upload_stale_snapshot_expiry_and_pending_send_fail_before_cleanup(self):
        for problem in ('upload', 'changed', 'expired', 'send'):
            with self.subTest(problem=problem):
                self.setUp()
                oid = self.prepare()
                if problem == 'upload':
                    self.ws.files[str(uuid4())] = dict(user_id=1, project_id=self.pid, state='uploading')
                elif problem == 'changed':
                    self.ws.projects[self.pid]['version'] += 1
                elif problem == 'expired':
                    self.ws.operations[oid]['expired'] = True
                else:
                    self.db.records['messages'][0]['status'] = 'pending'
                self.assertEqual(self.post('begin', operation_id=oid, delete_conversations=False).status_code, 409)
                self.assertEqual(self.ws.operations[oid]['state'], 'prepared')
                self.assertFalse(any(verb == 'remove' for verb, _ in self.ws.storage_calls))

    def test_malformed_private_path_cannot_reach_storage(self):
        oid = self.begin(False)
        original = self.ws.delete
        def malicious(uid, action, data):
            if action == 'file_begin':
                return dict(operation_id=oid, project_id=self.pid, state='cleaning',
                    file={'id': str(uuid4()), 'object_key': '2/foreign/file'})
            return original(uid, action, data)
        with patch.object(self.ws, 'delete', side_effect=malicious):
            self.assertEqual(self.post('step', operation_id=oid).status_code, 409)
        self.assertEqual(self.ws.storage_calls, [])


class ProjectDeletionMigrationReviewTests(TestCase):
    def test_forward_migration_is_gated_and_covers_writers_without_storage_sql_deletion(self):
        sql = (Path(__file__).resolve().parents[1] /
            'tests/fixtures/historical_schema/20261117060000_safe_project_deletion.sql').read_text()
        self.assertIn('VALUES(true,false)', sql)
        for table in ('tarvx_projects', 'tarvx_project_chats', 'tarvx_memories', 'tarvx_files',
                      'tarvx_file_grants', 'conversations', 'messages', 'tarvx_regenerations'):
            self.assertIn("'"+table+"'", sql)
        self.assertIn('pg_try_advisory_xact_lock', sql)
        self.assertIn('contract_digest=', sql)
        self.assertIn("state<>'ready'", sql)
        self.assertIn('IF op.delete_conversations THEN', sql)
        self.assertIn('file_finish', sql)
        self.assertIn('FROM storage.objects', sql)
        self.assertNotIn('DELETE FROM storage.', sql)
        self.assertNotIn('SECURITY DEFINER', '\n'.join(line.split('--', 1)[0] for line in sql.splitlines()))

    def test_bug05_forward_patch_changes_only_finalize_alias_and_refreshes_exact_contract(self):
        root = Path(__file__).resolve().parents[1]
        original = (root / 'tests/fixtures/historical_schema/20261117060000_safe_project_deletion.sql').read_text()
        patch = (root / 'tests/fixtures/historical_schema/20261117080000_fix_project_delete_finalize_alias.sql').read_text()

        def function(sql, declaration):
            start = sql.index(declaration)
            end = sql.index('END $$;', start) + len('END $$;')
            return sql[start:end]

        declaration = 'CREATE FUNCTION public.tarvx_project_delete(p_user bigint,p_action text,p_data jsonb)'
        before = function(original, declaration)
        after = function(patch, declaration.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
        conflict = """OR EXISTS(SELECT 1 FROM public.tarvx_files f WHERE f.project_id=op.project_id AND NOT EXISTS(
     SELECT 1 FROM public.tarvx_project_delete_files l WHERE l.operation_id=op.id AND l.file_id=f.id AND l.object_key=f.object_key AND l.done AND f.state='deleting'))"""
        corrected = """OR EXISTS(SELECT 1 FROM public.tarvx_files file_row WHERE file_row.project_id=op.project_id AND NOT EXISTS(
     SELECT 1 FROM public.tarvx_project_delete_files l WHERE l.operation_id=op.id AND l.file_id=file_row.id AND l.object_key=file_row.object_key AND l.done AND file_row.state='deleting'))"""
        self.assertEqual(before.count(conflict), 1)
        self.assertIn(corrected, after)
        self.assertNotIn(conflict, after)
        self.assertEqual(after, before.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1).replace(conflict, corrected, 1))
        # Entire function comparison preserves every guard and the separate local
        # f record/file_begin logic, including legitimate runtime DELETE statements.
        prefix = 'UPDATE public.tarvx_project_delete_config SET contract_digest='
        fingerprint = next(line for line in original.splitlines() if line.startswith(prefix))
        self.assertEqual([line for line in patch.splitlines() if line.startswith(prefix)], [fingerprint])
        self.assertIn('SECURITY INVOKER SET search_path=\'\'', after)
        self.assertEqual(patch.count('CREATE OR REPLACE FUNCTION '), 1)
        # Only replacement + exact digest update may change installed state.
        outside = patch.replace(after, '').replace(fingerprint, '')
        statements = '\n'.join(line.split('--', 1)[0] for line in outside.splitlines())
        self.assertIn('BEGIN;', statements)
        self.assertTrue(statements.rstrip().endswith('COMMIT;'))
        for forbidden in ('DELETE ', 'TRUNCATE ', 'DROP ', 'INSERT ', 'UPDATE ',
                          'ALTER ', 'GRANT ', 'REVOKE ', 'CREATE TRIGGER', 'SET enabled',
                          'tarvx_project_delete_status()'):
            self.assertNotIn(forbidden, statements)
