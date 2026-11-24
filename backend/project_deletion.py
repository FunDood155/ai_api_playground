"""Inactive-by-default, owner-scoped orchestration; never deletes Storage metadata."""
from uuid import uuid4
from flask import jsonify, request, session
from backend.workspace_service import WorkspaceError, opaque, BUCKET


def require_project_delete(service):
    service.require_ready()
    if not service.project_delete_enabled:
        raise WorkspaceError('Project Delete is not activated. Database activation and verification require separate approval.', 503)
    try:
        status = service.client.rpc('tarvx_project_delete_status', {}).execute().data
    except Exception:
        raise WorkspaceError('Project Delete readiness could not be verified. No new deletion was started.', 503) from None
    if status != {'version': 1, 'ready': True}:
        raise WorkspaceError('Project Delete is not activated or its security checks failed.', 503)


def deletion_rpc(service, uid, action, **data):
    try:
        result = service.client.rpc('tarvx_project_delete', {
            'p_user': uid, 'p_action': action, 'p_data': data}).execute().data
        if not isinstance(result, dict):
            raise WorkspaceError()
        if result.get('error'):
            raise WorkspaceError(result['error'], result.get('status', 409))
        if result.get('state') not in {'prepared', 'cleaning', 'complete'}:
            raise WorkspaceError('Deletion state could not be confirmed. Check this same operation before continuing.', 503)
        oid = opaque(result.get('operation_id'))
        opaque(result.get('project_id'))
        if action != 'preview' and oid != data.get('operation_id'):
            raise WorkspaceError()
        if 'file' in result:
            if action != 'file_begin' or result['state'] != 'cleaning' or not isinstance(result['file'], dict):
                raise WorkspaceError()
        else:
            ids = result.get('conversation_ids')
            counts = [result.get('file_count'), result.get('files_remaining')]
            if (not isinstance(result.get('project_name'), str) or not isinstance(ids, list)
                or any(not isinstance(cid, str) or not cid.isascii() or not cid.isdecimal()
                       or not 1 <= int(cid) <= 9223372036854775807 for cid in ids)
                or any(type(n) is not int or not 0 <= n <= 500 for n in counts)
                or counts[1] > counts[0]
                or (result['state'] == 'complete' and counts[1] != 0)
                or (result['state'] != 'prepared' and type(result.get('delete_conversations')) is not bool)):
                raise WorkspaceError('Deletion result was incomplete. Check the same operation.', 503)
        return result
    except WorkspaceError:
        raise
    except Exception:
        raise WorkspaceError('Deletion outcome is unconfirmed. Check the same operation; do not start another deletion.', 503) from None


def public_operation(result):
    # Never return object keys, private Storage paths or arbitrary RPC fields.
    return {k: result[k] for k in (
        'operation_id', 'project_id', 'project_name', 'state',
        'delete_conversations', 'conversation_ids', 'file_count', 'files_remaining')
        if k in result}


def deletion_step(service, uid, operation_id):
    result = deletion_rpc(service, uid, 'file_begin', operation_id=operation_id)
    row = result.get('file')
    if row is None:
        return public_operation(result)
    fid = opaque(row.get('id'))
    pid = opaque(result.get('project_id'))
    expected = f'{uid}/{pid}/{fid}'
    if row.get('object_key') != expected:
        raise WorkspaceError('Tracked private file ownership could not be verified. Operator review is required.', 409)
    try:
        # Removing the SAME immutable, frozen path again is safe after an
        # interrupted acknowledgement. No list/prefix deletion or upload retry.
        service.client.storage.from_(BUCKET).remove([expected])
    except Exception:
        raise WorkspaceError('Private byte deletion is unconfirmed. This operation is retained. Check its status and explicitly resume after inspection.', 503) from None
    # SQL verifies Storage catalog absence before acknowledging this exact file.
    return public_operation(deletion_rpc(service, uid, 'file_finish',
        operation_id=operation_id, file_id=fid))


def install_project_deletion(app, service, protected):
    @app.post('/workspace/project-delete')
    @protected
    def workspace_project_delete():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise WorkspaceError('Invalid project deletion request.', 400)
        action = data.get('action')
        if action not in {'preview', 'status', 'begin', 'step', 'finish'}:
            raise WorkspaceError('Unsupported project deletion action.', 400)
        allowed = {'action', 'project_id'} if action == 'preview' else {'action', 'operation_id'}
        if action == 'begin':
            allowed.add('delete_conversations')
            if type(data.get('delete_conversations')) is not bool:
                raise WorkspaceError('Choose whether to delete conversations explicitly.', 400)
        if set(data) - allowed:
            raise WorkspaceError('Unexpected project deletion fields.', 400)
        # Existing global CSRF validation and protected session/ready boundary
        # run before this endpoint. Ownership is rechecked inside EVERY RPC.
        uid = session['user_id']
        require_project_delete(service())
        if action == 'preview':
            result = deletion_rpc(service(), uid, action,
                project_id=opaque(data.get('project_id')), operation_id=str(uuid4()))
        else:
            oid = opaque(data.get('operation_id'))
            if action == 'step':
                return jsonify(deletion_step(service(), uid, oid))
            fields = {'operation_id': oid}
            if action == 'begin':
                fields['delete_conversations'] = data['delete_conversations']
            result = deletion_rpc(service(), uid, action, **fields)
        return jsonify(public_operation(result))
