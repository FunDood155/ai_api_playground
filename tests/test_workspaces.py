"""Offline workspace boundaries. Storage and RPCs are synthetic, never live."""
import io
import json
import zipfile
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock,patch
from uuid import uuid4

from support import load_test_app, routing_fields
from test_authorization import IsolationDatabase
from backend.workspace_service import WorkspaceService,WorkspaceError,digest
from backend.workspace_extract import inspect_file,MAX_FILE
from workspace_fixture import WorkspaceFixture
from backend.model_fallback import DEFAULT_GEMINI_MODEL,GROQ_MODEL,OPENROUTER_API_MODELS
from backend.groq_provider import GroqProvider
from backend.openrouter_provider import OpenRouterProvider

G=DEFAULT_GEMINI_MODEL;Q=GROQ_MODEL;O=next(iter(OPENROUTER_API_MODELS))

class WorkspaceTests(TestCase):
    @classmethod
    def setUpClass(cls):cls.module=load_test_app()
    def setUp(self):
        self.module.app.config.update(SUPABASE_PUBLISHABLE_KEY='sb_publishable_test',SUPABASE_URL='https://offline.invalid')
        self.db=self.module.supabase=IsolationDatabase();self.db.role='anon'
        self.db.records['conversations']=[dict(id=i,user_id=i,title='Chat',created_at='2026-11-15T00:00:00Z',model_id=G,fallback_mode='off',fallback_models=[]) for i in (1,2)]
        self.db.records['messages']=[dict(id=1,conversation_id=1,role='user',status='completed',content='Past'),dict(id=2,conversation_id=1,role='ai',status=None,reply_to_message_id=1,content='# Exact ✓\n\n```py\nx=1\n```\n\n|a|b|\n|-|-|\n|1|2|',created_at='2026-11-15T00:00:00Z')]
        self.ws=WorkspaceFixture(self.db);self.service=self.module.workspace_service=WorkspaceService(True,self.ws)
        self.user=self.module.app.test_client()
        with self.user.session_transaction() as s:s.update(user_id=1,username='User',dashboard_csrf='token')
        self.module.client=Mock();self.module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Reply',model_version='fake',usage_metadata=None)
        self.module.groq_client=GroqProvider('offline');self.module.openrouter_client=OpenRouterProvider('offline')
    def post(self,path,data):return self.user.post(path,json={**(routing_fields(self.module) if path=='/workspace/grant' or path.endswith('/regeneration') else {}),**data},headers={'X-CSRF-Token':'token'})
    def action(self,action,**data):return self.post('/workspace/action',dict(action=action,**data))
    def project(self,uid=1):
        pid=str(uuid4());self.ws.apply(uid,'project_create',dict(id=pid,name='Project',nonce=str(uuid4())));return pid
    def memory(self,content='Memory',**scope):
        return self.action('memory_save',title='Entry',content=content,nonce=str(uuid4()),**scope)
    def file(self,raw=b'PRIVATE FILE',name='file.md',pid=None,uid=1,nonce=None):
        return self.service.save_file(uid,raw,name,pid,nonce or str(uuid4()))['id']
    def upload_via_signed_url(self,raw,name='file.md',pid=None,nonce=None):
        plan=self.post('/workspace/upload-url',dict(name=name,project_id=pid))
        if plan.status_code!=200:return plan
        self.ws.accept_signed_upload(plan.json['token'],raw)
        return self.post('/workspace/upload-complete',dict(id=plan.json['id'],name=name,project_id=pid,nonce=nonce or str(uuid4())))
    def download_bytes(self,fid):
        response=self.user.get('/workspace/file/'+fid)
        self.assertEqual(response.status_code,302,response.get_data(as_text=True))
        self.assertIn('no-store',response.headers.get('Cache-Control',''))
        self.assertTrue(response.headers['Location'].startswith('https://storage.invalid/'))
        return self.ws.read_signed_download(response.headers['Location'])
    def send(self,prompt='Question',**more):return self.user.post('/',data=dict(routing_fields(self.module),conversation_id='1',model_id=G,prompt=prompt,**more),headers={'X-CSRF-Token':'token'})
    def grant(self,fid,**more):return self.post('/workspace/grant',{'cid':1,'file_id':fid,'expected_project_id':self.ws.members.get(1),'prompt':'Question','order':[G],'consent':True,**more})

    def test_upload_signing_failure_does_not_store_or_reserve_a_file(self):
        for signing, diagnostic in (
            ({'side_effect': RuntimeError('PRIVATE UPSTREAM')}, 'signing request failed'),
            ({'return_value': {}}, 'signing response missing token'),
        ):
            with self.subTest(diagnostic=diagnostic), patch.object(
                self.ws, 'create_signed_upload_url', **signing
            ), self.assertLogs('backend.workspace_service', 'WARNING') as logs:
                response=self.post('/workspace/upload-url', {'name':'private-name.txt'})
                self.assertEqual(response.status_code,503)
                self.assertEqual(response.json,{'error':'A secure upload could not be prepared. No file was stored.'})
                self.assertEqual(self.ws.objects,{})
                self.assertEqual(self.ws.files,{})
                self.assertFalse(any(call[1]=='file_prepare' for call in self.ws.calls))
                self.assertIn(diagnostic, logs.output[0])
                self.assertNotIn('PRIVATE UPSTREAM', logs.output[0])
                self.assertNotIn('private-name.txt', logs.output[0])
        self.assertEqual(self.upload_via_signed_url(b'Private text').status_code,200)
        self.assertEqual(len(self.ws.files),1)

    def test_sidebar_organization_reuses_owner_scoped_project_and_move_routes(self):
        owned=self.project();foreign=self.project(uid=2)
        before=deepcopy(self.ws.projects)
        for action,data in [('project_rename',dict(id=foreign,name='No access',version=1)),
                            ('move',dict(cid=1,project_id=foreign)),
                            ('move',dict(cid=2,project_id=owned))]:
            response=self.action(action,**data)
            self.assertEqual(response.status_code,404)
        self.assertEqual(self.ws.projects,before);self.assertEqual(self.ws.members,{})
        self.assertEqual(self.action('move',cid=1,project_id=owned).status_code,200)
        self.assertEqual(self.action('project_delete',id=owned).status_code,409)
        self.assertEqual(self.action('move',cid=1,project_id=None).status_code,200)
        # Legacy empty-only route is deliberately retired even before activation.
        self.assertEqual(self.action('project_delete',id=owned).status_code,409)
        self.assertIn(owned,self.ws.projects)
        self.assertEqual([c['id'] for c in self.db.records['conversations']],[1,2])

    def test_off_missing_key_schema_role_or_public_bucket_leave_routes_inactive_and_chat_works(self):
        factory=Mock()
        for env in ({},{'TARVX_WORKSPACES_ENABLED':'1','SUPABASE_KEY':'never-use'},{'TARVX_WORKSPACES_ENABLED':'1','SUPABASE_KEY':'sb_publishable_fake'}):
            service=WorkspaceService.configured(env,factory);self.assertFalse(service.ready())
        factory.assert_not_called()
        for attr,value in [('schema',False),('role','anon'),('private',False)]:
            previous=getattr(self.ws,attr);setattr(self.ws,attr,value)
            self.assertEqual(self.user.get('/workspace/status').json['available'],False)
            self.assertEqual(self.action('overview').status_code,503)
            self.assertEqual(self.send().status_code,200)
            setattr(self.ws,attr,previous)
        self.assertEqual(self.db.role,'anon');self.assertTrue(self.service.ready())

    def test_dedicated_client_does_not_replace_existing_client_or_send_key_to_browser(self):
        old=self.module.supabase;factory=Mock(return_value=self.ws)
        separate=WorkspaceService.configured({'TARVX_WORKSPACES_ENABLED':'1','SUPABASE_KEY':'sb_secret_synthetic','SUPABASE_URL':'https://offline.invalid'},factory)
        self.assertTrue(separate.ready());self.assertEqual(factory.call_args.args,('https://offline.invalid','sb_secret_synthetic'));self.assertIs(factory.call_args.kwargs['options'].httpx_client.follow_redirects,False);self.assertIs(self.module.supabase,old)
        options=factory.call_args.kwargs['options'];self.assertFalse(options.auto_refresh_token);self.assertFalse(options.persist_session)
        self.assertEqual(options.httpx_client.timeout.connect,20.0)
        self.assertNotIn('sb_secret',self.user.get('/').get_data(as_text=True))

    def test_existing_secret_configuration_is_optional_isolated_and_fails_closed(self):
        class ExistingOnly(dict):
            def get(self,key,default=None):
                if key=='TARVX_WORKSPACE_SUPABASE_KEY':raise AssertionError('Removed credential must never be consulted')
                return super().get(key,default)
        valid=ExistingOnly(TARVX_WORKSPACES_ENABLED='1',SUPABASE_KEY='sb_secret_synthetic',SUPABASE_URL='https://offline.invalid')
        for key in (None,'','sb_secret_','sb_secret_bad key','sb_secret_bad\nkey','sb_secret_é','sb_publishable_fake','a.b.c',123):
            factory=Mock();service=WorkspaceService.configured(ExistingOnly(valid,SUPABASE_KEY=key),factory)
            self.assertFalse(service.ready());factory.assert_not_called()
        for url in (None,'','http://offline.invalid','https://user@offline.invalid','https://offline.invalid/?x=1','https://[bad','https://offline.invalid:bad'):
            factory=Mock();self.assertFalse(WorkspaceService.configured(ExistingOnly(valid,SUPABASE_URL=url),factory).ready());factory.assert_not_called()
        factory=Mock();self.assertFalse(WorkspaceService.configured(ExistingOnly(valid,TARVX_WORKSPACES_ENABLED='0'),factory).ready());factory.assert_not_called()
        self.assertFalse(WorkspaceService.configured(valid,Mock(side_effect=RuntimeError('synthetic failure'))).ready())
        for role in ('anon','authenticated','unverified'):
            self.ws.role=role;separate=WorkspaceService.configured(valid,Mock(return_value=self.ws));self.assertFalse(separate.ready())
            separate.client=None
        self.ws.role='service_role'
        self.assertTrue(WorkspaceService.configured(valid,Mock(return_value=self.ws)).ready())

    def test_missing_or_misconfigured_bucket_fails_closed_and_ordinary_chat_works(self):
        original=self.ws.get_bucket
        for replacement in (Mock(side_effect=RuntimeError('synthetic missing bucket')),
                            Mock(return_value={'public':True,'file_size_limit':MAX_FILE}),
                            Mock(return_value={'public':False,'file_size_limit':MAX_FILE+1})):
            self.ws.get_bucket=replacement;self.service.activated=False
            self.assertFalse(self.service.ready());self.assertEqual(self.action('overview').status_code,503)
            self.assertEqual(self.send().status_code,200)
        self.ws.get_bucket=original

    def test_auth_csrf_and_foreign_scope_ids_are_rejected_before_storage(self):
        pid=self.project(2);fid=self.file(uid=2)
        anonymous=self.module.app.test_client()
        for path in ['/workspace/action','/workspace/upload','/workspace/response','/workspace/grant','/workspace/start-chat','/workspace/file/'+fid+'/delete','/workspace/export/1']:
            self.assertEqual(anonymous.post(path,json={}).status_code,401)
            self.assertEqual(self.user.post(path,json={}).status_code,403)
        before=len(self.ws.storage_calls)
        for action,data in [('overview',{'cid':2}),('move',{'cid':1,'project_id':pid}),('memories',{'project_id':pid}),('files',{'project_id':pid}),('file_rename',{'id':fid,'name':'other.md','version':1})]:
            self.assertEqual(self.action(action,**data).status_code,404)
        self.assertEqual(self.user.get('/workspace/file/'+fid).status_code,404)
        self.assertEqual(self.post('/workspace/file/'+fid+'/delete',{}).status_code,404)
        self.assertEqual(self.grant(fid).status_code,404)
        self.assertEqual(self.post('/workspace/response',{'cid':2,'message_id':2,'preview':True}).status_code,404)
        self.assertEqual(self.post('/workspace/export/2',{}).status_code,404)
        self.assertEqual(len(self.ws.storage_calls),before)

    def test_memory_scopes_moves_crud_and_protected_project_deletion(self):
        p1=self.project();p2=self.project();foreign=self.project(2)
        self.memory('CHAT ONE',cid=1);self.ws.apply(2,'memory_save',dict(cid=2,title='Other',content='FOREIGN CHAT',nonce=str(uuid4())))
        self.memory('PROJECT ONE',project_id=p1);self.memory('PROJECT TWO',project_id=p2)
        self.assertNotIn('PROJECT ONE',str(self.service.memory(1,1)))
        self.action('move',cid=1,project_id=p1);snapshot=self.service.memory(1,1)
        self.assertIn('CHAT ONE',str(snapshot));self.assertIn('PROJECT ONE',str(snapshot));self.assertNotIn('PROJECT TWO',str(snapshot));self.assertNotIn('FOREIGN',str(snapshot))
        self.assertEqual(self.action('project_delete',id=p1).status_code,409)
        self.action('move',cid=1,project_id=p2);self.assertNotIn('PROJECT ONE',str(self.service.memory(1,1)))
        row=next(m for m in self.ws.memories.values() if m['content']=='CHAT ONE')
        self.assertEqual(self.action('memory_save',cid=1,id=row['id'],version=row['version'],title='Edited',content='Changed').status_code,200)
        self.assertEqual(self.action('memory_save',cid=1,id=row['id'],version=1,title='Stale',content='No').status_code,409)
        self.assertEqual(self.action('memory_delete',cid=1,id=row['id']).status_code,200)

    def test_memory_bounds_fail_before_pending_and_snapshot_is_same_across_provider_attempts(self):
        for i in range(5):self.memory('X'*4000,cid=1)
        before=deepcopy(self.db.records['messages']);self.assertEqual(self.send().status_code,400);self.assertEqual(self.db.records['messages'],before)
        self.ws.memories.clear();self.memory('Scoped memory',cid=1)
        self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=[Q,O])
        class Rejection(Exception):code=429
        self.module.client.chats.create.return_value.send_message.side_effect=Rejection()
        with patch.object(self.module.groq_client,'generate',side_effect=Rejection()) as q,patch.object(self.module.openrouter_client,'generate',return_value=SimpleNamespace(text='Saved',usage_metadata=None,model_version='fake')) as o:
            result=self.send(confirmed_models=[G,Q,O]);self.assertEqual(result.status_code,200,result.json)
            gemini=self.module.client.chats.create.call_args.kwargs['history'][-1].parts[0].text
            self.assertEqual(gemini,q.call_args.args[0][-1]['content']);self.assertEqual(gemini,o.call_args.args[0][-1]['content']);self.assertIn('Scoped memory',gemini)
        self.assertEqual(self.db.records['messages'][-2]['content'],'Question')

    def test_dropbox_is_never_automatic_and_grant_is_one_send_not_persisted(self):
        fid=self.file();self.send()
        self.assertNotIn('PRIVATE FILE',str(self.module.client.chats.create.call_args))
        token=self.grant(fid).json['grant'];result=self.send(workspace_grant=token)
        self.assertEqual(result.status_code,200,result.json);self.assertIn('PRIVATE FILE',str(self.module.client.chats.create.call_args))
        self.assertFalse(any('PRIVATE FILE' in m['content'] for m in self.db.records['messages']))
        self.assertEqual(self.send(workspace_grant=token).status_code,409)
        self.send();self.assertNotIn('PRIVATE FILE',str(self.module.client.chats.create.call_args))

    def test_grants_expiry_replay_rejection_scope_chain_changes_and_unknown_outcome(self):
        fid=self.file();token=self.grant(fid).json['grant']
        self.assertEqual(self.send(prompt='',workspace_grant=token).status_code,400)
        self.assertTrue(self.ws.grants[token]['used']);self.assertEqual(self.send(workspace_grant=token).status_code,409)
        for change in ['expiry','prompt','chain','move','rename','automation','unknown']:
            self.ws.expired=False;self.db.records['users'][0].update(default_fallback_mode='off',fallback_models=[]);self.ws.members.clear()
            token=self.grant(fid).json['grant'];data={'workspace_grant':token}
            if change=='expiry':self.ws.expired=True
            if change=='prompt':data['prompt']='Changed'
            if change=='chain':self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=[Q]);data['confirmed_models']=[G,Q]
            if change=='move':self.ws.members[1]=self.project()
            if change=='rename':self.ws.files[fid]['version']+=1
            if change=='automation':data['send_source']='auto'
            if change=='unknown':self.module.client.chats.create.return_value.send_message.side_effect=TimeoutError('PRIVATE')
            result=self.send(**data)
            self.assertNotEqual(result.status_code,200,change);self.assertTrue(self.ws.grants[token]['used'])
            self.assertEqual(self.send(workspace_grant=token).status_code,409)
            self.module.client.chats.create.return_value.send_message.side_effect=None

    def test_grant_requires_complete_recipient_chain_and_current_project_file(self):
        pid=self.project();fid=self.file(pid=pid)
        self.assertEqual(self.grant(fid).status_code,404)
        self.ws.members[1]=pid;self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=[Q,O])
        self.assertEqual(self.grant(fid).status_code,409)
        self.assertEqual(self.grant(fid,order=[G,Q,O],consent=False).status_code,400)
        self.assertEqual(self.grant(fid,order=[G,Q,O]).status_code,200)

    def test_automatic_grant_requires_the_selected_file_version(self):
        fid = self.file()
        self.assertEqual(self.action('file_rename', id=fid, version=1, name='changed.md').status_code, 200)
        for version in (1, True, '2'):
            with self.subTest(version=version):
                response = self.grant(fid, expected_file_version=version)
                self.assertEqual(response.status_code, 409)
                self.assertEqual(response.json['error_code'], 'file_changed')
                self.assertFalse(self.ws.grants)
        token = self.grant(fid, expected_file_version=2).json['grant']
        self.assertEqual(self.action('file_rename', id=fid, version=2, name='changed-again.md').status_code, 200)
        self.assertEqual(self.send(workspace_grant=token).status_code, 409)
        self.assertTrue(self.ws.grants[token]['used'])

    def test_grant_atomic_consumption_and_quota_reservation(self):
        fid=self.file();token=self.grant(fid).json['grant']
        def consume(_):
            try:self.service.rpc(1,'grant_consume',id=token);return True
            except WorkspaceError:return False
        with ThreadPoolExecutor(max_workers=8) as pool:self.assertEqual(sum(pool.map(consume,range(8))),1)

        template=deepcopy(self.ws.files[fid]);self.ws.files.clear()
        for _ in range(10):
            rid=str(uuid4());self.ws.files[rid]={**template,'id':rid,'nonce':str(uuid4()),'object_key':'1/common/'+rid,'size':MAX_FILE,'state':'uploading'}
        with self.assertRaises(WorkspaceError):self.file()

    def test_upload_download_rename_delete_and_uncertain_storage_no_duplicate_upload(self):
        raw='Exact ✓\n```py\nx=1\n```'.encode();nonce=str(uuid4());fid=self.file(raw=raw,nonce=nonce)
        download=self.user.get('/workspace/file/'+fid)
        self.assertEqual(download.status_code,302);self.assertIn('no-store',download.headers['Cache-Control'])
        self.assertEqual(self.ws.read_signed_download(download.headers['Location']),raw)
        signed_call=next(call for call in self.ws.storage_calls if call[0]=='signed_download_url')
        self.assertEqual(signed_call[2],60);self.assertEqual(signed_call[3],{'download':'file.md'})
        with self.assertRaises(WorkspaceError):self.file(raw=raw,nonce=nonce)
        self.assertEqual(sum(x[0]=='upload' for x in self.ws.storage_calls),1)
        self.assertEqual(self.action('file_rename',id=fid,name='renamed.py',version=1).status_code,400)
        self.assertEqual(self.action('file_rename',id=fid,name='renamed.md',version=1).status_code,200)
        self.ws.delete_failure=True;self.assertEqual(self.post('/workspace/file/'+fid+'/delete',{}).status_code,503)
        self.assertEqual(self.user.get('/workspace/file/'+fid).status_code,409)
        self.ws.delete_failure=False;self.assertEqual(self.post('/workspace/file/'+fid+'/delete',{}).status_code,200)
        self.ws.upload_failure=True
        with self.assertRaises(WorkspaceError):self.file(raw=raw)
        self.assertTrue(any(f['state']=='uploading' for f in self.ws.files.values()))

    def test_complete_selected_response_saved_exact_and_memory_rejects_oversize(self):
        preview=self.post('/workspace/response',{'cid':1,'message_id':2,'preview':True}).json
        body=dict(cid=1,message_id=2,fingerprint=preview['fingerprint'],destination='common_dropbox',nonce=str(uuid4()),title='Response')
        response=self.post('/workspace/response',body);self.assertEqual(response.status_code,200,response.json)
        self.assertEqual(self.download_bytes(response.json['id']),preview['content'].encode())
        self.db.records['messages'][1]['content']='A'*4001
        body.update(destination='chat_memory',fingerprint=digest('A'*4001),nonce=str(uuid4()))
        result=self.post('/workspace/response',body);self.assertEqual(result.status_code,400);self.assertIn('Dropbox',result.json['error'])
        self.assertEqual(len(self.ws.memories),0)

    def test_reuses_all_export_modes_formats_and_selected_date_filters(self):
        pid=self.project();self.ws.members[1]=pid
        for mode in ('clean','complete','successful'):
            for fmt in ('txt','md','pdf','json'):
                response=self.user.post(f'/workspace/export/1?format={fmt}&mode={mode}',data={'destination':'common_dropbox','nonce':str(uuid4())},headers={'X-CSRF-Token':'token'})
                self.assertEqual(response.status_code,200,(mode,fmt,response.get_data(as_text=True)))
                project_result=self.user.post(f'/workspace/export/1?format={fmt}&mode={mode}',data={'destination':'project_dropbox','nonce':str(uuid4())},headers={'X-CSRF-Token':'token'})
                self.assertEqual(project_result.status_code,200,project_result.json)
                self.assertEqual(self.ws.files[project_result.json['id']]['project_id'],pid)
                ordinary=self.user.get(f'/export-conversation/1?format={fmt}&mode={mode}')
                saved=self.download_bytes(response.json['id'])
                # PDF creation timestamps/IDs may differ; all content comes from
                # the same existing builder, asserted by its PDF signature.
                if fmt=='pdf':self.assertTrue(saved.startswith(b'%PDF-'))
                else:self.assertEqual(saved,ordinary.data)
        self.assertEqual(self.user.post('/workspace/export/1?format=md',data={'destination':'common_dropbox','selection':'selected','group_ids':['1'],'nonce':str(uuid4())},headers={'X-CSRF-Token':'token'}).status_code,200)

    def test_active_workspace_loss_never_silently_discards_previously_loaded_memory(self):
        self.memory('Important',cid=1);self.assertTrue(self.service.ready());self.ws.schema=False
        before=deepcopy(self.db.records['messages']);result=self.send(workspace_expected='1')
        self.assertEqual(result.status_code,503);self.assertEqual(self.db.records['messages'],before)
        self.module.client.chats.create.assert_not_called()

    def test_upload_scope_content_signature_and_size_bounds_use_signed_storage_flow(self):
        foreign=self.project(2)
        denied=self.upload_via_signed_url(b'owned bytes','own.txt',pid=foreign)
        self.assertEqual(denied.status_code,404);self.assertEqual(self.ws.files,{})
        spoofed=self.upload_via_signed_url(b'text that is not a PDF','fake.pdf')
        self.assertEqual(spoofed.status_code,400);self.assertEqual(self.ws.files,{})
        oversized=self.upload_via_signed_url(b'X'*(MAX_FILE+1),'large.txt')
        self.assertEqual(oversized.status_code,413);self.assertEqual(self.ws.files,{})
        # The retired multipart route must stay closed; the new flow is JSON + signed Storage.
        legacy=self.user.post('/workspace/upload',data=b'legacy multipart is disabled',headers={'X-CSRF-Token':'token','Content-Type':'application/octet-stream'})
        self.assertEqual(legacy.status_code,410)
        self.assertEqual(self.post('/workspace/start-chat',{'project_id':foreign}).status_code,404)
        self.assertEqual(len(self.db.records['conversations']),2)

    def test_pdf_upload_checks_later_pages_before_reserving_or_storing(self):
        from test_workspace_security_checks import pdf_document
        for unsafe in ('page','annotation'):
            before=len([call for call in self.ws.calls if call[1]=='file_prepare'])
            response=self.upload_via_signed_url(pdf_document('X'*12001,unsafe),'unsafe.pdf')
            self.assertEqual(response.status_code,400);self.assertEqual(self.ws.files,{})
            self.assertEqual(len([call for call in self.ws.calls if call[1]=='file_prepare']),before)
            self.assertFalse(any('/common/' in key for key in self.ws.objects))
        response=self.upload_via_signed_url(pdf_document('X'*12001),'large.pdf')
        self.assertEqual(response.status_code,200,response.json)
        row=self.ws.files[response.json['id']];self.assertFalse(row['extractable'])
        self.assertIn('12,000',row['reason']);self.assertEqual(self.user.get('/workspace/file/'+row['id']).status_code,302)

    def test_unverified_policy_contract_blocks_readiness_without_breaking_chat(self):
        from test_workspace_security_checks import StoragePolicyContractTests
        contract=StoragePolicyContractTests();contract.setUpClass()
        original=self.ws.rpc
        for changes in ({},{'polpermissive':True},{'polroles':[11]},{'polqual':'true'},{'polwithcheck':'true'},{'polcmd':'r'}):
            denied=contract.evaluate(**changes)
            def rpc(name,params):
                if name=='tarvx_workspace_status':return SimpleNamespace(execute=lambda:SimpleNamespace(data={'version':1,'role':'service_role','browser_denied':denied}))
                return original(name,params)
            self.ws.rpc=rpc;self.service.activated=False
            self.assertEqual(self.service.ready(),not bool(changes))
            if changes:
                self.assertEqual(self.action('overview').status_code,503)
                self.assertEqual(self.send().status_code,200)
        self.ws.rpc=original

    def test_foreign_memory_edit_delete_and_project_rename_are_denied(self):
        pid=self.project(2);self.ws.apply(2,'memory_save',dict(cid=2,title='Private',content='Other user',nonce=str(uuid4())))
        mid=next(iter(self.ws.memories))
        for action,data in [('memory_save',dict(cid=1,id=mid,version=1,title='No',content='No')),
                            ('memory_delete',dict(cid=1,id=mid)),('project_rename',dict(id=pid,name='No',version=1))]:
            self.assertIn(self.action(action,**data).status_code,(404,409))
        self.assertEqual(self.ws.memories[mid]['content'],'Other user')

    def test_six_recipient_file_consent_and_routing_revision_binding(self):
        from backend.model_fallback import AUTO_BACKUP_ORDER
        order=[G]+[m for m in AUTO_BACKUP_ORDER if m!=G][:5]
        self.db.records['users'][0].update(default_model_id=G,default_fallback_mode='custom',default_fallback_models=order[1:],default_fallback_max_attempts=6)
        fid=self.file();token=self.grant(fid,order=order).json['grant'];calls=[]; before=len(self.db.records['messages'])
        class Reject(Exception):code=429
        def invoke(model):
            calls.append(model)
            if model!=order[-1]:raise Reject()
            return SimpleNamespace(text='Sixth reply',model_version='mock',usage_metadata=None)
        self.module.client.chats.create.return_value.send_message.side_effect=lambda prompt:invoke(G)
        with patch.object(self.module.groq_client,'generate',side_effect=lambda *a,model_id,**kw:invoke(model_id)), patch.object(self.module.openrouter_client,'generate',side_effect=lambda *a,model_id,**kw:invoke(model_id)):
            result=self.send(workspace_grant=token,confirmed_models=order)
        self.assertEqual(result.status_code,200,result.json);self.assertEqual(calls,order)
        self.assertEqual(len(self.db.records['messages']),before+2)
        self.assertTrue(self.ws.grants[token]['used'])
        # Same recipients but a newer global revision cannot reuse old consent.
        token=self.grant(fid,order=order).json['grant']
        self.db.records['users'][0]['model_routing_revision']+=1
        with patch.object(self.module,'create_conversation_chat') as outgoing:
            result=self.send(workspace_grant=token,confirmed_models=order)
            self.assertEqual(result.status_code,409);outgoing.assert_not_called()
        self.assertTrue(self.ws.grants[token]['used'])

    def test_direct_primary_change_requires_fresh_file_consent(self):
        self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=[Q,O])
        fid=self.file()
        original=self.grant(fid,order=[G,Q,O]).json['grant']
        state=self.user.get('/models/settings').json
        headers={'X-CSRF-Token':'token'}
        change=self.user.post('/models/settings',json=dict(primary=Q,revision=state['revision'],
            key_revision=state['key_revision']),headers=headers)
        self.assertEqual(change.status_code,200,change.json)
        new_order=[Q,O]
        self.assertEqual(change.json['order'],new_order)
        payload=dict(routing_fields(self.module),conversation_id='1',model_id=Q,
            prompt='Question',confirmed_models=new_order)
        reply=SimpleNamespace(text='Freshly approved',model_version='synthetic',usage_metadata=None)
        before=len(self.db.records['messages'])
        with patch.object(self.module.groq_client,'generate',return_value=reply) as outgoing:
            result=self.user.post('/',data=dict(payload,workspace_grant=original),headers=headers)
            self.assertEqual(result.status_code,409,result.json)
            outgoing.assert_not_called()
            self.assertEqual(len(self.db.records['messages']),before)
            fresh=self.grant(fid,order=new_order)
            self.assertEqual(fresh.status_code,200,fresh.json)
            result=self.user.post('/',data=dict(payload,workspace_grant=fresh.json['grant']),headers=headers)
            self.assertEqual(result.status_code,200,result.json)
            outgoing.assert_called_once()
        self.assertEqual(result.json['model_used'],Q)

    def test_saving_a_smaller_recipient_limit_invalidates_earlier_file_consent(self):
        self.db.records['users'][0].update(default_model_id=G, default_fallback_mode='auto',
            default_fallback_models=[], default_fallback_max_attempts=6)
        fid=self.file()
        settings=self.user.get('/models/settings').json
        earlier=self.grant(fid, order=settings['order'])
        self.assertEqual(earlier.status_code, 200, earlier.json)
        self.assertEqual(len(settings['order']), 6)
        narrow=settings['automatic_orders']['3']
        save=self.post('/models/settings', dict(primary=G, mode='auto', backups=[], max_attempts=3,
            revision=settings['revision'], key_revision=settings['key_revision'], confirmed_models=narrow))
        self.assertEqual(save.status_code, 200, save.json)
        self.assertEqual(save.json['order'], narrow)
        self.assertEqual(len(narrow), 3)
        with patch.object(self.module, 'create_conversation_chat') as outgoing:
            denied=self.send(workspace_grant=earlier.json['grant'], confirmed_models=narrow)
            self.assertEqual(denied.status_code, 409, denied.json)
            outgoing.assert_not_called()
        self.assertEqual(self.grant(fid, order=settings['order']).status_code, 409)
        self.assertEqual(self.grant(fid, order=narrow).status_code, 200)

    def test_automatic_six_file_recipients_include_the_selected_primary(self):
        from backend.model_fallback import AUTO_BACKUP_ORDER
        order=[G,*AUTO_BACKUP_ORDER[:5]]
        self.db.records['users'][0].update(default_model_id=G,default_fallback_mode='auto',default_fallback_models=[],default_fallback_max_attempts=6)
        fid=self.file()
        self.assertEqual(self.grant(fid,order=list(AUTO_BACKUP_ORDER[:6])).status_code,409)
        approved=self.grant(fid,order=order)
        self.assertEqual(approved.status_code,200,approved.json)
        self.assertEqual(approved.json['order'],order)
        token=approved.json['grant'];calls=[]
        class Reject(Exception):code=429
        def invoke(model):
            calls.append(model)
            if model!=order[-1]:raise Reject()
            return SimpleNamespace(text='Last allowed reply',model_version='synthetic',usage_metadata=None)
        self.module.client.chats.create.return_value.send_message.side_effect=lambda *a,**kw:invoke(G)
        with patch.object(self.module.groq_client,'generate',side_effect=lambda *a,model_id,**kw:invoke(model_id)),patch.object(self.module.openrouter_client,'generate',side_effect=lambda *a,model_id,**kw:invoke(model_id)):
            result=self.user.post('/',data={**routing_fields(self.module),'conversation_id':'1','model_id':order[0],'prompt':'Question','workspace_grant':token,'confirmed_models':order},headers={'X-CSRF-Token':'token'})
        self.assertEqual(result.status_code,200,result.json)
        self.assertEqual(calls,order)
        self.assertEqual(result.json['preferred_model'],order[0])
        self.assertEqual(self.module.client.chats.create.call_count,1)
        self.assertTrue(self.ws.grants[token]['used'])

    def test_one_file_snapshot_reaches_exact_approved_fallback_chain_only(self):
        fid=self.file();self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=[Q,O])
        token=self.grant(fid,order=[G,Q,O]).json['grant']
        class Rejection(Exception):code=429
        self.module.client.chats.create.return_value.send_message.side_effect=Rejection()
        with patch.object(self.module.groq_client,'generate',side_effect=Rejection()) as q,patch.object(self.module.openrouter_client,'generate',return_value=SimpleNamespace(text='Final',model_version='fake',usage_metadata=None)) as o:
            result=self.send(workspace_grant=token,confirmed_models=[G,Q,O]);self.assertEqual(result.status_code,200,result.json)
            gamma=self.module.client.chats.create.call_args.kwargs['history'][-1].parts[0].text
            self.assertIn('PRIVATE FILE',gamma);self.assertEqual(gamma,q.call_args.args[0][-1]['content']);self.assertEqual(gamma,o.call_args.args[0][-1]['content'])
        self.assertEqual(sum(m['content']=='Question' for m in self.db.records['messages']),1)

    def test_project_response_saves_and_export_filters_preserve_scope(self):
        pid=self.project();self.ws.members[1]=pid
        preview=self.post('/workspace/response',{'cid':1,'message_id':2,'preview':True}).json
        body=dict(cid=1,message_id=2,fingerprint=preview['fingerprint'],title='Exact',expected_project_id=pid)
        for destination in ('chat_memory','project_memory','project_dropbox'):
            result=self.post('/workspace/response',{**body,'destination':destination,'nonce':str(uuid4())});self.assertEqual(result.status_code,200,result.json)
        self.assertEqual(len(self.ws.memories),2);self.assertTrue(all(m['content']==preview['content'] for m in self.ws.memories.values()))
        self.ws.members[1]=self.project();result=self.post('/workspace/response',{**body,'destination':'project_memory','nonce':str(uuid4())});self.assertEqual(result.status_code,409)
        response=self.user.post('/workspace/export/1?format=json&mode=clean&start_utc=2027-01-01T00:00:00Z&end_utc=2028-01-01T00:00:00Z',data={'destination':'project_dropbox','nonce':str(uuid4())},headers={'X-CSRF-Token':'token'})
        self.assertEqual(response.status_code,200,response.json)
        filtered=json.loads(self.download_bytes(response.json['id']))
        self.assertEqual(filtered['messages'],[])


    def test_non_secret_activation_command_and_low_privilege_rejection(self):
        output=self.module.app.test_cli_runner().invoke(args=['workspace-status'])
        self.assertEqual(output.exit_code,0);self.assertIn('service_role',output.output);self.assertNotIn('sb_secret',output.output)
        self.ws.role='anon';self.assertFalse(self.service.ready())

    def test_project_membership_and_file_deletion_revalidated_between_attempts(self):
        pid=self.project();self.ws.members[1]=pid;self.memory('Project context',project_id=pid)
        self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=[Q,O])
        class Rejection(Exception):code=429
        def changed_scope(prompt):
            self.ws.members.pop(1,None)
            raise Rejection()
        self.module.client.chats.create.return_value.send_message.side_effect=changed_scope
        with patch.object(self.module.groq_client,'generate') as q,patch.object(self.module.openrouter_client,'generate') as o:
            result=self.send(confirmed_models=[G,Q,O]);self.assertEqual(result.json['outcome'],'unknown')
            q.assert_not_called();o.assert_not_called()


    def test_uncertain_upload_cannot_be_deleted_while_remote_upload_may_still_commit(self):
        self.ws.upload_failure=True
        with self.assertRaises(WorkspaceError):self.file()
        row=next(iter(self.ws.files.values()));before=len(self.ws.storage_calls)
        result=self.post('/workspace/file/'+row['id']+'/delete',{})
        self.assertEqual(result.status_code,409);self.assertIn(row['id'],self.ws.files)
        self.assertEqual(len(self.ws.storage_calls),before)

    def test_selected_regenerated_version_and_stale_save_fingerprint(self):
        from exchange_fixture import ExchangeDatabase
        db=ExchangeDatabase();self.db=self.module.supabase=db;self.ws.db=db
        db.records['conversations']=[dict(id=1,user_id=1,title='Chat',created_at='2026-11-15T00:00:00Z',model_id=G,fallback_mode='off',fallback_models=[])]
        self.module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Original',model_version='fake',usage_metadata=None)
        first=self.send();self.assertEqual(first.status_code,200,first.json)
        mid=next(m['id'] for m in db.records['messages'] if m['role']=='ai')
        previous=self.post('/workspace/response',{'cid':1,'message_id':mid,'preview':True}).json
        self.module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Selected revision ✓',model_version='fake',usage_metadata=None)
        revised=self.post('/conversation/1/regeneration',{'answer_id':mid,'request_id':str(uuid4())});self.assertEqual(revised.status_code,200,revised.json)
        self.assertEqual(self.post('/workspace/response',dict(cid=1,message_id=mid,fingerprint=previous['fingerprint'],destination='common_dropbox',nonce=str(uuid4()))).status_code,409)
        current=self.post('/workspace/response',{'cid':1,'message_id':mid,'preview':True}).json
        self.assertEqual(current['content'],'Selected revision ✓')
        saved=self.post('/workspace/response',dict(cid=1,message_id=mid,fingerprint=current['fingerprint'],destination='common_dropbox',nonce=str(uuid4())))
        self.assertEqual(saved.status_code,200,saved.json);self.assertEqual(self.download_bytes(saved.json['id']),'Selected revision ✓'.encode())


    def test_bigint_resource_identifiers_are_not_rounded_by_workspace_protocol(self):
        large=9007199254740993
        self.db.records['conversations'].append(dict(id=large,user_id=1,title='Big ID',model_id=G,fallback_mode='off',fallback_models=[]))
        result=self.action('overview',cid=str(large));self.assertEqual(result.status_code,200)
        self.assertIn(str(large),[c['id'] for c in result.json['chats']])
        self.assertEqual(self.memory('Large identifier memory',cid=str(large)).status_code,200)
        self.assertEqual(self.service.memory(1,large)['entries'][0]['content'],'Large identifier memory')

    def test_workspace_chat_creation_preserves_saved_model_and_fallback_defaults(self):
        self.db.records['users'][0].update(default_model_id=Q,default_fallback_mode='custom',default_fallback_models=[G,O])
        pid=self.project();result=self.post('/workspace/start-chat',{'project_id':pid});self.assertEqual(result.status_code,200,result.json)
        row=self.db.records['conversations'][-1]
        self.assertEqual(row['workspace_title_state'],'pending')
        self.assertEqual(row['model_id'],Q);self.assertEqual(row['fallback_models'],[G,O]);self.assertEqual(self.ws.members[row['id']],pid)

    def test_workspace_chat_can_still_start_before_title_migration(self):
        from postgrest.exceptions import APIError

        def reject_unknown_column(query):
            if query.name=='conversations' and query.inserts and 'workspace_title_state' in query.inserts:
                raise APIError({'code':'PGRST204','message':"Column workspace_title_state is absent from schema cache"})
        self.db.before_execute=reject_unknown_column
        project=self.project()
        response=self.post('/workspace/start-chat',{'project_id':project})
        self.assertEqual(response.status_code,200,response.json)
        conversation=self.db.records['conversations'][-1]
        self.assertEqual(len(self.db.records['conversations']),3)
        self.assertNotIn('workspace_title_state',conversation)
        self.assertEqual(self.ws.members[conversation['id']],project)

    def test_attachment_chat_receipt_is_idempotent_and_owner_bound(self):
        from uuid import uuid4
        fields={'project_id':None,'attachment_request_id':str(uuid4())}
        initial=len(self.db.records['conversations'])
        first=self.post('/workspace/start-chat',fields)
        self.assertEqual(first.status_code,200,first.json)
        replay=self.post('/workspace/start-chat',fields)
        self.assertEqual(replay.json,first.json)
        self.assertEqual(len(self.db.records['conversations']),initial+1)
        self.assertEqual(self.db.records['conversations'][-1]['workspace_title_state'],'pending')
        self.assertNotEqual(self.db.records['conversations'][-1]['new_chat_request_id'],fields['attachment_request_id'])
        self.assertEqual(self.post('/workspace/start-chat',{**fields,'project_id':self.project()}).status_code,400)
        self.assertEqual(self.post('/workspace/start-chat',{'attachment_request_id':'bad'}).status_code,400)
        self.assertEqual(len(self.db.records['conversations']),initial+1)
        other=self.module.app.test_client()
        with other.session_transaction() as session:
            session.update(user_id=2,dashboard_csrf='other-token')
        separate=other.post('/workspace/start-chat',json=fields,headers={'X-CSRF-Token':'other-token'})
        self.assertEqual(separate.status_code,200,separate.json)
        self.assertNotEqual(separate.json,first.json)
        self.module.client.chats.create.assert_not_called()

    def test_attachment_chat_can_open_without_verified_recipients(self):
        from backend.global_routing import RoutingError
        from backend.user_api_keys import KeySettingsError

        routing = self.module.app.extensions['global_routing']
        self.db.records['users'][0].update(default_model_id=Q, default_fallback_mode='off')
        project = self.project()
        for error in (RoutingError(), KeySettingsError('Key settings unavailable')):
            with self.subTest(error=error), patch.object(routing, 'current', side_effect=error):
                fields = {'project_id':None, 'attachment_request_id':str(uuid4())}
                result = self.post('/workspace/start-chat', fields)
                self.assertEqual(result.status_code, 200, result.json)
                self.assertEqual(self.post('/workspace/start-chat', fields).json, result.json)
                row = self.db.records['conversations'][-1]
                self.assertEqual((row['id'], row['user_id'], row['model_id']), (int(result.json['conversation_id']), 1, Q))
                self.assertEqual(row['workspace_title_state'], 'pending')
                self.assertNotIn(row['id'], self.ws.members)
        with patch.object(routing, 'current', side_effect=RoutingError()):
            self.assertEqual(self.post('/workspace/start-chat', {'project_id':project}).status_code, 503)
        self.module.client.chats.create.assert_not_called()

    def test_markdown_alias_returns_finalized_safe_metadata(self):
        result=self.upload_via_signed_url(b'## Synthetic Markdown','notes.MARKDOWN')
        self.assertEqual(result.status_code,200,result.json)
        file=result.json['file']
        self.assertEqual((file['state'],file['extractable'],file['name']),('ready',True,'notes.MARKDOWN'))
        row=self.ws.files[file['id']]
        self.assertEqual(row['mime'],'text/markdown')
        self.assertIsNone(row['project_id'])
        self.assertFalse({'object_key','nonce','sha256'} & file.keys())

    def test_project_chat_records_effective_auto_primary_without_changing_manual_preference(self):
        self.db.records['users'][0].update(default_model_id=G,default_fallback_mode='auto',default_fallback_models=[])
        pid=self.project();result=self.post('/workspace/start-chat',{'project_id':pid})
        self.assertEqual(result.status_code,200,result.json)
        row=self.db.records['conversations'][-1]
        self.assertEqual(row['model_id'],G)
        self.assertEqual(self.ws.members[row['id']],pid)
        self.assertEqual(self.db.records['users'][0]['default_model_id'],G)



class ExtractionTests(TestCase):
    def test_text_types_unicode_invalid_formats_signatures_limits_and_no_truncation(self):
        for name,raw in [('a.txt','text ✓'.encode()),('a.md',b'# Heading'),('a.csv',b'a,b\n1,2'),('a.json',b'{"a":1}'),('a.py',b'print(1)'),('a.js',b'let a=1;'),('a.java',b'class A {}')]:self.assertTrue(inspect_file(raw,name)['extractable'])
        for name,raw in [('a.exe',b'MZ'),('a.html',b'<html>'),('a.svg',b'<svg>'),('a.txt',b'MZbinary'),('a.txt',b'<html>bad'),('a.txt',b'\0'),('a.pdf',b'notpdf'),('a.docx',b'notzip'),('a.json',b'notjson'),('../x.md',b'path'),('big.txt',b'x'*(MAX_FILE+1))]:
            with self.subTest(name=name):
                with self.assertRaises(ValueError):inspect_file(raw,name)
        self.assertFalse(inspect_file(b'x'*12001,'large.txt')['extractable'])
    def test_docx_decompression_external_entities_and_valid_text(self):
        def document(xml,extras={}):
            b=io.BytesIO()
            with zipfile.ZipFile(b,'w') as z:
                z.writestr('[Content_Types].xml','<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');z.writestr('word/document.xml',xml)
                for k,v in extras.items():z.writestr(k,v)
            return b.getvalue()
        valid='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Exact Unicode ✓</w:t></w:r></w:p></w:body></w:document>'
        self.assertEqual(inspect_file(document(valid),'a.docx')['text'],'Exact Unicode ✓')
        for raw in [document('<!DOCTYPE a><a/>'),document(valid,{'word/vbaProject.bin':'bad'}),document(valid,{'word/_rels/document.xml.rels':'<Relationships><Relationship TargetMode="External"/></Relationships>'})]:
            with self.assertRaises(ValueError):inspect_file(raw,'bad.docx')


    # More complex provider/version/SQL checks are below in their own class.
