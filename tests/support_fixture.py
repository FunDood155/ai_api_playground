"""Disposable support RPC model for routes/browser checks; not SQL execution."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from threading import Lock
from types import SimpleNamespace
from uuid import uuid4
from postgrest.exceptions import APIError


def attach_support_store(db):
    original = db.rpc
    db.support_rows = []
    db.support_error = None
    db.support_migrated = True
    db.support_lock = Lock()
    db.support_calls = []

    def rpc(name, params):
        if name != 'tarvx_submit_support':
            return original(name, params)
        db.support_calls.append(deepcopy(params))

        def execute():
            with db.support_lock:
                if not db.support_migrated:
                    raise APIError({'code':'PGRST202','message':'Missing synthetic Support function'})
                if db.support_error:
                    raise db.support_error
                uid = params['p_user_id']
                if not any(r['id']==uid for r in db.records['users']):
                    raise APIError({'code':'P0001','message':'tarvx_support_user_unavailable'})
                for row in db.support_rows:
                    if row['user_id']==uid and row['request_nonce']==params['p_nonce']:
                        if any(row[k]!=params['p_'+k] for k in ('kind','title','details','feature','rating','diagnostics')):
                            raise APIError({'code':'P0001','message':'tarvx_support_nonce_reused'})
                        return SimpleNamespace(data={'id':row['id']})
                diagnostics = params['p_diagnostics']
                if diagnostics and diagnostics.get('conversation_id') and not any(
                        str(r['id'])==diagnostics['conversation_id'] and r['user_id']==uid for r in db.records['conversations']):
                    raise APIError({'code':'P0001','message':'tarvx_support_conversation_unavailable'})
                now=datetime.now(timezone.utc)
                if sum(r['user_id']==uid and r['created_at']>now-timedelta(hours=1) for r in db.support_rows)>=5:
                    raise APIError({'code':'P0001','message':'tarvx_support_rate_limited'})
                row={k:deepcopy(params['p_'+k]) for k in ('kind','title','details','feature','rating','diagnostics')}
                row.update(id=str(uuid4()),user_id=uid,request_nonce=params['p_nonce'],created_at=now,status='submitted')
                db.support_rows.append(row)
                return SimpleNamespace(data={'id':row['id']})
        return SimpleNamespace(execute=execute)
    db.rpc=rpc
    return db
