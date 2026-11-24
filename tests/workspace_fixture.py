"""Synthetic transactional RPC and private object store. Never a live database."""
from copy import deepcopy
from datetime import datetime,timezone
from threading import RLock
from types import SimpleNamespace
from uuid import uuid4
from backend.workspace_extract import MAX_FILE


class WorkspaceFixture:
    def __init__(self,db):
        self.db=db;self.role='service_role';self.private=True;self.schema=True
        self.projects={};self.members={};self.memories={};self.files={};self.grants={};self.objects={};self.lock=RLock();self.calls=[];self.storage_calls=[]
        self.upload_failure=False;self.delete_failure=False;self.storage=self;self.expired=False;self.upload_tokens={};self.signed_downloads={}
    def get_bucket(self,name):return {'public':not self.private,'file_size_limit':MAX_FILE}
    def from_(self,name):return self
    def create_signed_upload_url(self,key):
        self.storage_calls.append(('signed_upload_url',key))
        token=str(uuid4());self.upload_tokens[token]=key
        return {'token':token}
    def accept_signed_upload(self,token,raw):
        key=self.upload_tokens[token]
        self.storage_calls.append(('signed_upload',key))
        self.objects[key]=raw
    def create_signed_url(self,key,expires,options):
        self.storage_calls.append(('signed_download_url',key,expires,deepcopy(options)))
        url='https://storage.invalid/object/sign/tarvx-workspaces/'+key+'?token='+str(uuid4())
        self.signed_downloads[url]=key
        return {'signedURL':url}
    def read_signed_download(self,url):
        key=self.signed_downloads[url]
        return self.objects[key]
    def upload(self,key,raw,options):
        self.storage_calls.append(('upload',key));assert options['upsert']=='false';assert key not in self.objects
        self.objects[key]=raw
        if self.upload_failure:raise RuntimeError('PRIVATE UPSTREAM')
    def download(self,key):self.storage_calls.append(('download',key));return self.objects[key]
    def remove(self,keys):
        self.storage_calls.append(('remove',keys))
        if self.delete_failure:raise RuntimeError('PRIVATE UPSTREAM')
        for key in keys:self.objects.pop(key,None)
        return keys
    def rpc(self,name,params):
        def execute():
            with self.lock:
                if not self.schema:raise RuntimeError('PRIVATE MISSING SCHEMA')
                if name=='tarvx_workspace_status':return SimpleNamespace(data={'version':1,'role':self.role,'browser_denied':True})
                uid=params['p_user'];action=params['p_action'];data=params['p_data'];self.calls.append((uid,action,deepcopy(data)))
                return SimpleNamespace(data=self.apply(uid,action,data))
        return SimpleNamespace(execute=execute)
    def apply(self,uid,action,d):
        error=lambda message='Not found.',status=404:{'error':message,'status':status}
        cid=d.get('cid');pid=d.get('project_id');item=d.get('id');member=self.members.get(cid)
        def owned(row):return row and row['user_id']==uid
        if cid is not None and not any(c['id']==cid and c['user_id']==uid for c in self.db.records['conversations']):return error('Conversation not found.')
        if pid and not owned(self.projects.get(pid)):return error('Project not found.')
        if action=='overview':return {'projects':[deepcopy(p) for p in self.projects.values() if owned(p)],'project_id':member,'chats':[dict(id=str(c['id']),title=c['title'],project_id=self.members.get(c['id'])) for c in self.db.records['conversations'] if c['user_id']==uid]}
        if action=='project_create':
            self.projects[item]=dict(id=item,user_id=uid,name=d['name'],version=1,nonce=d['nonce'])
        elif action in {'project_rename','project_delete'}:
            row=self.projects.get(item)
            if not owned(row):return error()
            if action=='project_rename':
                if row['version']!=d['version']:return error('Project changed.',409)
                row.update(name=d['name'],version=row['version']+1)
            else:
                if item in self.members.values() or any(m.get('project_id')==item for m in [*self.memories.values(),*self.files.values()]):return error('Move/unassign chats and remove memories/files before deleting.',409)
                del self.projects[item]
        elif action=='move':
            if not cid:return error('Choose a conversation.',400)
            if pid:self.members[cid]=pid
            else:self.members.pop(cid,None)
        elif action in {'memories','snapshot'}:
            project=member if action=='snapshot' else pid
            return {'entries':[deepcopy(m) for m in self.memories.values() if owned(m) and ((cid is not None and m.get('conversation_id')==cid) or (project is not None and m.get('project_id')==project))],'project_id':member}
        elif action=='memory_save':
            if bool(cid)==bool(pid):return error('Choose one scope.',400)
            if item:
                row=self.memories.get(item)
                if not owned(row) or row.get('conversation_id')!=cid or row.get('project_id')!=pid:return error()
                if row['version']!=d['version']:return error('Memory changed.',409)
                row.update(title=d['title'],content=d['content'],version=row['version']+1)
            else:
                if len([m for m in self.memories.values() if owned(m) and m.get('conversation_id')==cid and m.get('project_id')==pid])>=12:return error('Memory scope limit.',400)
                if any(m['nonce']==d['nonce'] for m in self.memories.values() if owned(m)):return error('Save already exists.',409)
                item=str(uuid4());self.memories[item]=dict(id=item,user_id=uid,conversation_id=cid,project_id=pid,title=d['title'],content=d['content'],version=1,nonce=d['nonce'],source=d.get('source',{}))
        elif action=='memory_delete':
            row=self.memories.get(item)
            if not owned(row) or row.get('conversation_id')!=cid or row.get('project_id')!=pid:return error()
            del self.memories[item]
        elif action=='files':return {'files':[{k:v for k,v in f.items() if k!='object_key'} for f in self.files.values() if owned(f) and f.get('project_id')==pid]}
        elif action=='file_prepare':
            for f in self.files.values():
                if owned(f) and f['nonce']==d['nonce']:return {'replayed':True,'id':f['id']}
            if sum(f['size'] for f in self.files.values() if owned(f))+d['size']>50*1024*1024:return error('Account Dropbox quota exceeded.',413)
            self.files[item]=dict(**d,user_id=uid,state='uploading',version=1)
        elif action in {'file_get','file_finish','file_rename','file_delete_begin','file_delete_finish'}:
            f=self.files.get(item)
            if not owned(f):return error('File not found.')
            if cid and f.get('project_id') not in (None,member):return error('Outside current project.')
            if action=='file_get':
                if f['state']!='ready':return error('File not ready.',409)
                return {'file':deepcopy(f)}
            if action=='file_finish':f['state']='ready'
            if action=='file_rename':
                if f['state']!='ready' or f['version']!=d['version']:return error('File changed.',409)
                f.update(name=d['name'],version=f['version']+1)
            if action=='file_delete_begin':
                if f['state']=='uploading':return error('Pending upload needs operator reconciliation.',409)
                f['state']='deleting';f['version']+=1;return {'file':deepcopy(f)}
            if action=='file_delete_finish':del self.files[item]
        elif action=='grant_create':
            f=self.files.get(d['file_id'])
            if not owned(f) or f['state']!='ready' or f.get('project_id') not in (None,member):return error('File unavailable.')
            if f['version']!=d['file_version'] or f['sha256']!=d['file_sha'] or member!=d.get('expected_project_id'):return error('File/project changed.',409)
            self.grants[item]=dict(user_id=uid,cid=cid,file_id=f['id'],file_version=f['version'],file_sha=f['sha256'],project_id=member,order=d['order'],prompt_sha=d['prompt_sha'],used=False)
        elif action=='grant_consume':
            grant=self.grants.get(item)
            if not owned(grant) or grant['used']:return error('Consent used or unavailable.',409)
            grant['used']=True
            if self.expired or self.members.get(grant['cid'])!=grant['project_id']:return error('Consent expired or project changed.',409)
            return deepcopy(grant)
        elif action=='grant_revoke':
            if owned(self.grants.get(item)):self.grants[item]['used']=True
        elif action=='context_check':
            if member!=pid:return error('Project changed.',409)
            if d.get('file_id'):
                f=self.files.get(d['file_id'])
                if not owned(f) or f['state']!='ready' or f['version']!=d['file_version']:return error('File changed.',409)
        else:return error('Unsupported action.',400)
        return {'ok':True,'id':item}
