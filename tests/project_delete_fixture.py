"""Offline deletion contract only; does NOT execute PostgreSQL triggers or SQL."""
from copy import deepcopy
import json
from types import SimpleNamespace
from workspace_fixture import WorkspaceFixture


class ProjectDeleteFixture(WorkspaceFixture):
    def __init__(self, db):
        super().__init__(db)
        self.delete_active = False
        self.operations = {}
        self.remove_then_raise = False

    def fingerprint(self, pid):
        return json.dumps([self.projects.get(pid),
            sorted((str(cid), p) for cid, p in self.members.items() if p == pid),
            sorted((k, v) for k, v in self.files.items() if v.get('project_id') == pid),
            sorted((k, v) for k, v in self.memories.items() if v.get('project_id') == pid)],
            sort_keys=True)

    def remove(self, keys):
        result = super().remove(keys)
        if self.remove_then_raise:
            self.remove_then_raise = False
            raise RuntimeError('synthetic lost Storage acknowledgement')
        return result

    def rpc(self, name, params):
        if name not in {'tarvx_project_delete_status', 'tarvx_project_delete'}:
            return super().rpc(name, params)
        def execute():
            with self.lock:
                if name == 'tarvx_project_delete_status':
                    return SimpleNamespace(data={'version': 1, 'ready': self.delete_active})
                return SimpleNamespace(data=self.delete(params['p_user'], params['p_action'], params['p_data']))
        return SimpleNamespace(execute=execute)

    def delete(self, uid, action, data):
        def error(message='Not found.', status=404):
            return {'error': message, 'status': status}
        if not self.delete_active:
            return error('Inactive.', 503)
        if action == 'preview':
            pid = data['project_id']
            if not self.projects.get(pid) or self.projects[pid]['user_id'] != uid:
                return error()
            active = next((o for o in self.operations.values()
                if o['project_id'] == pid and o['state'] == 'cleaning'), None)
            if active:
                op = active
            else:
                op = dict(operation_id=data['operation_id'], project_id=pid,
                    project_name=self.projects[pid]['name'], user_id=uid,
                    state='prepared', delete_conversations=None,
                    conversation_ids=[str(c) for c, p in self.members.items() if p == pid],
                    snapshot=self.fingerprint(pid), files={}, expired=False)
                self.operations[op['operation_id']] = op
        else:
            op = self.operations.get(data['operation_id'])
            if not op or op['user_id'] != uid:
                return error()
        pid = op['project_id']
        if action == 'begin':
            if type(data.get('delete_conversations')) is not bool:
                return error('Invalid choice.', 400)
            if op['state'] != 'prepared':
                if op['delete_conversations'] != data['delete_conversations']:
                    return error('Choice fixed.', 409)
            else:
                if op['expired'] or op['snapshot'] != self.fingerprint(pid):
                    return error('Changed/expired.', 409)
                if any(f['state'] != 'ready' for f in self.files.values() if f.get('project_id') == pid):
                    return error('Resolve pending uploads.', 409)
                ids = set(op['conversation_ids'])
                if any(str(c['id']) in ids and c['user_id'] != uid for c in self.db.records['conversations']):
                    return error('Owner mismatch.', 409)
                if any(str(m['conversation_id']) in ids and m.get('status') == 'pending'
                       for m in self.db.records['messages']):
                    return error('Request pending.', 409)
                op['files'] = {f['id']: dict(key=f['object_key'], done=False)
                    for f in self.files.values() if f.get('project_id') == pid}
                for g in self.grants.values():
                    if g['user_id'] == uid and (g.get('project_id') == pid or str(g.get('cid')) in ids):
                        g['used'] = True
                op.update(state='cleaning', delete_conversations=data['delete_conversations'])
        elif action == 'file_begin' and op['state'] == 'cleaning':
            entry = next(((fid, f) for fid, f in op['files'].items() if not f['done']), None)
            if entry:
                fid, f = entry
                self.files[fid]['state'] = 'deleting'
                return dict(operation_id=op['operation_id'], project_id=pid,
                    state='cleaning', file={'id': fid, 'object_key': f['key']})
        elif action == 'file_finish':
            entry = op['files'].get(data['file_id'])
            if entry is None:
                return error()
            if entry['key'] in self.objects:
                return error('Storage still present.', 409)
            entry['done'] = True
        elif action == 'finish' and op['state'] == 'cleaning':
            if any(not f['done'] or f['key'] in self.objects for f in op['files'].values()):
                return error('Incomplete cleanup.', 409)
            ids = set(op['conversation_ids'])
            if op['delete_conversations']:
                self.db.records['conversations'][:] = [c for c in self.db.records['conversations'] if str(c['id']) not in ids]
                self.db.records['messages'][:] = [m for m in self.db.records['messages'] if str(m['conversation_id']) not in ids]
            self.memories = {k: m for k, m in self.memories.items() if m.get('project_id') != pid
                and not (op['delete_conversations'] and str(m.get('conversation_id')) in ids)}
            self.files = {k: f for k, f in self.files.items() if f.get('project_id') != pid}
            self.members = {c: p for c, p in self.members.items() if p != pid}
            del self.projects[pid]
            op['state'] = 'complete'
        return deepcopy({**{k: v for k, v in op.items()
            if k not in {'files', 'snapshot', 'expired', 'user_id'}},
            'file_count': len(op['files']) if op['state'] != 'prepared' else
                sum(f.get('project_id') == pid for f in self.files.values()),
            'files_remaining': sum(not f['done'] for f in op['files'].values())})
