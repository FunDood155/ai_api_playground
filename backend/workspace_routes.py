"""Authenticated Flask workspace routes; no direct browser Storage access."""
from functools import wraps
from io import BytesIO
import json
from uuid import NAMESPACE_URL, uuid4, uuid5
from postgrest.exceptions import APIError
from flask import current_app, g,request,session,jsonify,send_file,redirect
from backend.model_fallback import MODEL_CATALOG, resolve_model_attempts
from backend.response_regeneration import effective_query
from backend.read_aloud import owned_response
from backend.dashboard_profile import get_account, safe_preferences
from backend.workspace_service import WorkspaceError, opaque, text_field, digest, MAX_MEMORY_ENTRY
from backend.workspace_extract import MAX_FILE, inspect_file, validate_name


def positive_id(value):
    if isinstance(value,str) and value.isascii() and value.isdecimal() and len(value)<=19:value=int(value)
    if type(value) is not int or not 1<=value<=9223372036854775807:raise WorkspaceError('Invalid owned resource identifier.',400)
    return value


def install_workspaces(app,service,database,exporter):
    def owner(cid):
        cid=positive_id(cid)
        rows=database().table('conversations').select('*').eq('id',cid).eq('user_id',session['user_id']).execute().data
        if not rows:raise WorkspaceError('Conversation not found.',404)
        return rows[0]

    def scope(data):
        if data.get('cid') is not None:
            data['cid']=positive_id(data['cid']);owner(data['cid'])
        if data.get('project_id'):data['project_id']=opaque(data['project_id'])
        return data

    def protected(fn):
        @wraps(fn)
        def wrapped(*args,**kwargs):
            if 'user_id' not in session:return jsonify(error='Please log in again.'),401
            try:
                service().require_ready()
                if request.content_length and request.content_length>MAX_FILE+65536:raise WorkspaceError('Workspace request exceeds the upload limit.',413)
                return fn(*args,**kwargs)
            except WorkspaceError as e:return jsonify(error=str(e)),e.status
            except ValueError as e:return jsonify(error=str(e)),400
            except Exception:return jsonify(error='Workspace outcome could not be confirmed. Inspect existing items before trying again.'),503
        return wrapped

    from backend.project_deletion import install_project_deletion
    install_project_deletion(app, service, protected)

    @app.cli.command("workspace-status")
    def workspace_activation_status():
        # User-run only after separate activation approval; never echo a key or error payload.
        import click
        role='unverified'
        try:
            if service().enabled and service().client is not None:
                reported=service().client.rpc('tarvx_workspace_status',{}).execute().data.get('role')
                if reported in {'service_role','anon','authenticated','unverified'}:role=reported
        except Exception:pass
        click.echo(json.dumps({'workspace_role':role,'ready':service().ready()}))

    @app.after_request
    def workspace_private(response):
        if request.path.startswith('/workspace/'):
            response.headers['Cache-Control']='private, no-store'
            response.headers['X-Content-Type-Options']='nosniff'
        return response

    @app.get('/workspace/status')
    def workspace_status():
        if 'user_id' not in session:return jsonify(error='Please log in again.'),401
        return jsonify(available=service().ready(),notice='Memory & Projects requires separately approved activation. Dropbox files are never automatically supplied to AI.')

    @app.post('/workspace/action')
    @protected
    def workspace_action():
        data=request.get_json(silent=True)
        if not isinstance(data,dict):raise WorkspaceError('Invalid workspace request.',400)
        action=data.get('action');allowed={'overview','project_create','project_rename','project_delete','move','memories','memory_save','memory_delete','files','file_rename','grant_revoke'}
        if action in {'assistant_memory_index_list','assistant_memory_index_retry','assistant_memory_index_revoke'}:
            if not current_app.config.get('TARVX_ASSISTANT_ENABLED'):raise WorkspaceError('Memory indexing is not activated.',404)
            from backend.assistant import AssistantError, revision
            from backend.assistant_knowledge import index_memory
            assistant=current_app.extensions['tarvx_assistant'];uid=session['user_id']
            try:
                if action=='assistant_memory_index_list':return jsonify(assistant.memory_index(uid,'list'))
                mid=opaque(data.get('id'))
                if action=='assistant_memory_index_revoke':return jsonify(assistant.memory_index(uid,'revoke',memory_id=mid))
                return jsonify(state=index_memory(assistant,uid,mid,revision(data.get('version'))))
            except AssistantError as error:raise WorkspaceError(str(error),error.status) from None
        if action in {'assistant_knowledge_list','assistant_knowledge_index','assistant_knowledge_retry','assistant_knowledge_revoke'}:
            if not current_app.config.get('TARVX_ASSISTANT_ENABLED'):
                raise WorkspaceError('Assistant knowledge is not activated.',404)
            from backend.assistant import AssistantError, revision
            from backend.assistant_knowledge import index_file
            assistant=current_app.extensions['tarvx_assistant']
            uid=session['user_id']
            try:
                if action=='assistant_knowledge_list':return jsonify(assistant.knowledge(uid,'list'))
                fid=opaque(data.get('file_id'))
                if action=='assistant_knowledge_revoke':return jsonify(assistant.knowledge(uid,'revoke',file_id=fid))
                if action=='assistant_knowledge_index' and data.get('consent') is not True:
                    raise WorkspaceError('Explicit persistent processing consent is required.',400)
                return jsonify(index_file(assistant,service(),uid,fid,revision(data.get('version')),authorise=action=='assistant_knowledge_index'))
            except AssistantError as error:raise WorkspaceError(str(error),error.status) from None
        if action in {'assistant_memory_list','assistant_memory_save','assistant_memory_delete','assistant_memory_history'}:
            if not current_app.config.get('TARVX_ASSISTANT_ENABLED'):
                raise WorkspaceError('Assistant memories are not activated.',404)
            from backend.assistant import AssistantError, revision
            fields={}
            if data.get('project_id'):fields['project_id']=opaque(data['project_id'])
            if data.get('id'):fields['id']=opaque(data['id'])
            operation=action.removeprefix('assistant_memory_')
            if operation in {'save','delete'}:
                fields['operation_id']=opaque(data.get('nonce'))
                if fields.get('id'):fields['version']=revision(data.get('version'))
            if operation=='save':
                fields['title']=text_field(data.get('title'),120,'Memory title')
                fields['content']=text_field(data.get('content'),MAX_MEMORY_ENTRY,'Memory')
                fields['category']=data.get('category')
            try:
                assistant=current_app.extensions['tarvx_assistant']
                result=assistant.memory(session['user_id'],operation,**fields)
                if operation=='save' and result.get('entry'):
                    from backend.assistant_knowledge import maybe_index_memory
                    result['index_state']=maybe_index_memory(assistant,session['user_id'],result['entry'])
                return jsonify(result)
            except AssistantError as error:raise WorkspaceError(str(error),error.status) from None
        if action=='project_delete':
            raise WorkspaceError('Use the reviewed Project Delete dialog. Destructive deletion requires separate activation.',409)
        if action not in allowed:raise WorkspaceError('Unsupported workspace action.',400)
        # Never forward arbitrary RPC action names or client-controlled ownership.
        fields={key:data[key] for key in ('cid','project_id','id','name','title','content','version','nonce') if key in data}
        scope(fields)
        if fields.get('id'):fields['id']=opaque(fields['id'])
        if action=='project_create':fields.update(id=str(uuid4()),nonce=opaque(fields.get('nonce')))
        if action.startswith('project_') and action!='project_delete':fields['name']=text_field(fields.get('name'),80,'Project name')
        if action=='memory_save':
            fields['title']=text_field(fields.get('title'),120,'Memory title')
            fields['content']=text_field(fields.get('content'),MAX_MEMORY_ENTRY,'Memory')
            if not fields.get('id'):fields['nonce']=opaque(fields.get('nonce'))
        if action=='file_rename':
            validate_name(fields.get('name'))
            row=service().file(session['user_id'],fields.get('id'))
            if row['name'].rsplit('.',1)[-1].lower()!=fields['name'].rsplit('.',1)[-1].lower():raise WorkspaceError('Renaming cannot change the file format.',400)
        if action in {'project_rename','file_rename'} or (action=='memory_save' and fields.get('id')):
            if type(fields.get('version')) is not int or fields['version']<1:raise WorkspaceError('Refresh the current item version first.',409)
        return jsonify(service().rpc(session['user_id'],action,**fields))

    @app.post('/workspace/start-chat')
    @protected
    def workspace_start_chat():
        data=request.get_json(silent=True) or {};pid=opaque(data['project_id']) if data.get('project_id') else None
        uid=session['user_id']
        receipt=None
        conversations=database().table
        if 'attachment_request_id' in data:
            if pid:
                raise WorkspaceError('Attachment chat receipts are for Common Dropbox only.',400)
            from backend.new_chat_recovery import receipt_id
            # Separate these identities from ordinary first-send UUIDs.
            receipt=str(uuid5(NAMESPACE_URL,'tarvx:composer-attachment:'+receipt_id(data['attachment_request_id'])))
            def existing_attachment_chat():
                rows=conversations('conversations').select('id').eq('user_id',uid).eq('new_chat_request_id',receipt).limit(1).execute().data
                return rows[0]['id'] if rows else None
            existing=existing_attachment_chat()
            if existing:
                return jsonify(conversation_id=str(existing))
        if pid:
            projects=service().rpc(session['user_id'],'overview')['projects']
            if pid not in {p['id'] for p in projects}:raise WorkspaceError('Project not found.',404)
        # Existing conversations remain independent; this explicitly creates an empty chat.
        from backend.global_routing import RoutingError
        from backend.user_api_keys import KeySettingsError
        try:
            route, _, order = current_app.extensions['global_routing'].current(uid)
            preferences = dict(model=order[0], mode=route['mode'], backups=route['backups'])
        except (RoutingError, KeySettingsError) as error:
            if not receipt:
                if isinstance(error, RoutingError):
                    raise WorkspaceError(str(error), error.status) from None
                raise
            # An attachment receipt creates only an owned empty row. Send still
            # requires the normal verified settings, recipients and file grant.
            account = get_account(database(), uid)
            if not account:
                raise WorkspaceError('Account could not be verified. The file remains in Common Dropbox.', 409)
            preferences = safe_preferences(account)
        values=dict(user_id=uid,title='New chat',model_id=preferences['model'],fallback_mode=preferences['mode'],fallback_models=preferences['backups'])
        if receipt:
            values['new_chat_request_id']=receipt
        try:
            try:
                created=conversations('conversations').insert(dict(values,workspace_title_state='pending')).execute()
            except APIError as error:
                # A missing cached column is rejected before the insert runs.
                if error.code!='PGRST204' or 'workspace_title_state' not in error.message:
                    raise
                created=conversations('conversations').insert(values).execute()
            cid=created.data[0]['id']
        except APIError as error:
            if not receipt or error.code!='23505':
                raise
            cid=existing_attachment_chat()
            if not cid:
                raise
        try:
            if pid:service().rpc(session['user_id'],'move',cid=cid,project_id=pid)
        except Exception:return jsonify(error='Chat was created but project assignment is unconfirmed. Inspect this chat before trying again.',conversation_id=str(cid)),503
        return jsonify(conversation_id=str(cid))

    @app.post('/workspace/upload')
    @protected
    def workspace_upload_legacy():
        raise WorkspaceError('Use the signed direct-to-Storage upload flow.',410)

    @app.post('/workspace/upload-url')
    @protected
    def workspace_upload_url():
        data=request.get_json(silent=True)
        if not isinstance(data,dict):raise WorkspaceError('Invalid upload request.',400)
        pid=opaque(data['project_id']) if data.get('project_id') else None
        name=data.get('name');validate_name(name)
        if not current_app.config.get('SUPABASE_PUBLISHABLE_KEY'):raise WorkspaceError('Direct Storage uploads are not configured.',503)
        if pid:
            projects=service().rpc(session['user_id'],'overview')['projects']
            if pid not in {p['id'] for p in projects}:raise WorkspaceError('Project not found.',404)
        result=service().create_upload(session['user_id'],name,pid)
        result['upload_url']=current_app.config['SUPABASE_URL'].rstrip('/')+'/storage/v1/object/upload/sign/tarvx-workspaces/'+result['path']+'?token='+result['token']
        result['publishable_key']=current_app.config['SUPABASE_PUBLISHABLE_KEY']
        return jsonify(result)

    @app.post('/workspace/upload-complete')
    @protected
    def workspace_upload_complete():
        data=request.get_json(silent=True)
        if not isinstance(data,dict):raise WorkspaceError('Invalid upload completion.',400)
        pid=opaque(data['project_id']) if data.get('project_id') else None
        return jsonify(service().complete_upload(session['user_id'],data.get('id'),data.get('name'),pid,data.get('nonce')))
    @app.post('/workspace/upload-abort')
    @protected
    def workspace_upload_abort():
        data=request.get_json(silent=True)
        if not isinstance(data,dict):raise WorkspaceError('Invalid upload cancellation.',400)
        service().discard_upload(session['user_id'],data.get('id'))
        return jsonify(discarded=True)

    @app.get('/workspace/file/<uuid:file_id>')
    @protected
    def workspace_file(file_id):
        row=service().file(session['user_id'],str(file_id))
        if request.args.get('preview')=='1':
            raw=service().bytes(session['user_id'],row)
            data=inspect_file(raw,row['name'],row['mime'])
            return jsonify(name=row['name'],**data)
        target=service().signed_download_url(session['user_id'],row)
        if not target.startswith('https://'):target=current_app.config['SUPABASE_URL'].rstrip('/')+'/storage/v1'+(target if target.startswith('/') else '/'+target)
        return redirect(target,code=302)

    @app.post('/workspace/file/<uuid:file_id>/delete')
    @protected
    def workspace_delete_file(file_id):return jsonify(service().delete_file(session['user_id'],str(file_id)))

    def selected_response(cid,mid):
        owner(cid)
        content=owned_response(database(),session['user_id'],cid,mid)
        if content is None:raise WorkspaceError('The selected completed response is unavailable. Refresh this chat.',409)
        row=effective_query(database(),lambda t:t.select('*').eq('conversation_id',cid).eq('id',mid)).data[0]
        source={'conversation_id':str(cid),'message_id':str(mid),'content_sha256':digest(content),'created_at':str(row.get('created_at',''))[:50],
                'model':MODEL_CATALOG.get(row.get('ai_model_id'),{}).get('label','Unknown historical model')}
        return content,source

    @app.post('/workspace/response')
    @protected
    def workspace_response():
        data=request.get_json(silent=True) or {};cid=positive_id(data.get('cid'));mid=positive_id(data.get('message_id'))
        if type(mid) is not int or mid<1:raise WorkspaceError('Invalid response identifier.',400)
        content,source=selected_response(cid,mid)
        if data.get('preview') is True:
            project=service().rpc(session['user_id'],'overview',cid=cid).get('project_id')
            return jsonify(content=content,source=source,fingerprint=digest(content),project_id=project)
        if data.get('fingerprint')!=digest(content):raise WorkspaceError('Selected response changed. Review it again before saving.',409)
        destination=data.get('destination');nonce=opaque(data.get('nonce'))
        context=service().rpc(session['user_id'],'overview',cid=cid);pid=context.get('project_id')
        if destination in {'project_memory','project_dropbox'} and data.get('expected_project_id')!=pid:raise WorkspaceError('Project changed. Review this response and its destination again.',409)
        if destination in {'project_memory','project_dropbox'} and not pid:raise WorkspaceError('This chat is not in an owned project.',409)
        if destination in {'chat_memory','project_memory'}:
            text_field(content,MAX_MEMORY_ENTRY,'Full response memory; shorten/edit it or save the complete response in Dropbox instead')
            return jsonify(service().rpc(session['user_id'],'memory_save',cid=cid if destination=='chat_memory' else None,
                project_id=pid if destination=='project_memory' else None,title=text_field(data.get('title'),120,'Title'),content=content,nonce=nonce,source=source))
        if destination not in {'project_dropbox','common_dropbox'}:raise WorkspaceError('Choose a supported destination.',400)
        name=f'response-{mid}.md'
        return jsonify(service().save_file(session['user_id'],content.encode('utf-8'),name,pid if destination=='project_dropbox' else None,nonce,source))

    @app.post('/workspace/grant')
    @protected
    def workspace_grant():
        data=request.get_json(silent=True) or {};cid=positive_id(data.get('cid'));conversation=owner(cid)
        if data.get('consent') is not True:raise WorkspaceError('Explicit one-send consent is required.',400)
        prompt=text_field(data.get('prompt'),32000,'Prompt').strip()
        keys=current_app.extensions.get('user_keys')
        snapshot=keys.current() if keys else None
        if snapshot and (snapshot.installed or 'credential_revision' in data) and data.get('credential_revision')!=snapshot.revision:
            raise WorkspaceError('Key settings changed. Review one-time recipients again.',409)
        from backend.global_routing import RoutingError
        global_service=current_app.extensions['global_routing']
        try:route, route_keys, order=global_service.current(session['user_id'])
        except RoutingError as error:raise WorkspaceError(str(error),error.status) from None
        if data.get('credential_revision')!=route_keys.revision:
            raise WorkspaceError('Key settings changed. Review one-time recipients again.',409)
        if type(data.get('routing_revision')) is not int or data['routing_revision']!=route['revision']:
            raise WorkspaceError('Global model settings changed. Review one-time recipients again.',409)
        from backend.user_api_keys import consent_prompt
        prompt=consent_prompt(prompt,[route_keys.revision,route['revision']])
        if data.get('order')!=order:raise WorkspaceError('The recipient chain changed. Review the exact model order again.',409)
        project=service().rpc(session['user_id'],'overview',cid=cid).get('project_id')
        if data.get('expected_project_id')!=project:raise WorkspaceError('Conversation project changed. Review file consent again.',409)
        row=service().file(session['user_id'],data.get('file_id'),cid=cid)
        if 'expected_file_version' in data:
            expected_version = data['expected_file_version']
            if type(expected_version) is not int or expected_version != row['version']:
                return jsonify(error='The file changed. Attach it again before sending.', error_code='file_changed'), 409
        parsed=inspect_file(service().bytes(session['user_id'],row),row['name'],row['mime'])
        if not parsed['extractable']:raise WorkspaceError(parsed['reason'],400)
        try:global_service.verify(session['user_id'],route,route_keys.revision)
        except RoutingError as error:raise WorkspaceError(str(error),error.status) from None
        token=str(uuid4())
        service().rpc(session['user_id'],'grant_create',id=token,cid=cid,file_id=row['id'],file_version=row['version'],file_sha=row['sha256'],expected_project_id=project,order=order,prompt_sha=digest(prompt))
        return jsonify(grant=token,name=row['name'],expires_in=300,order=order,revision=route_keys.revision,routing_revision=route['revision'])

    @app.post('/workspace/export/<int:conversation_id>')
    @protected
    def workspace_export(conversation_id):
        owner(conversation_id)
        destination=request.form.get('destination')
        context=service().rpc(session['user_id'],'overview',cid=conversation_id);pid=context.get('project_id')
        if destination=='project_dropbox' and not pid:raise WorkspaceError('This chat is not in a project.',409)
        if destination not in {'project_dropbox','common_dropbox'}:raise WorkspaceError('Choose Project or Common Dropbox.',400)
        response=exporter(conversation_id)
        # Reuse the actual export endpoint under the same authenticated request.
        # Its POST selection handling applies only when selection=selected.
        if not hasattr(response,'status_code') or response.status_code!=200:return response
        response.direct_passthrough=False
        raw=response.get_data()
        name=response.headers.get('Content-Disposition','').split('filename=',1)[-1].strip('"')
        return jsonify(service().save_file(session['user_id'],raw,name,pid if destination=='project_dropbox' else None,
                       request.form.get('nonce'),{'conversation_id':conversation_id,'kind':'conversation_export'}))
