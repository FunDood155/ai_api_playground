"""Synthetic owner-scoped encrypted-key DB with optimistic transaction semantics.

This exercises callers; it does not prove the review-only SQL ran in PostgreSQL.
"""
from copy import deepcopy
from threading import RLock
from types import SimpleNamespace
from postgrest.exceptions import APIError


class KeyDatabase:
    def __init__(self):
        self.rows = {}
        self.lock = RLock()
        self.installed = True
        self.failure = False
        self.before_write = None
        self.calls = []

    def table(self, name):
        assert name == 'tarvx_provider_keys'
        if not self.installed:
            raise APIError({'code':'PGRST205','message':'Synthetic table absent'})
        if self.failure:
            raise RuntimeError('PRIVATE database detail')
        database = self
        class Query:
            def select(self, fields):return self
            def eq(self, field, value):
                assert field == 'user_id';self.uid=value;return self
            def execute(self):
                with database.lock:
                    return SimpleNamespace(data=deepcopy([r for (uid,p),r in database.rows.items() if uid==self.uid]))
        return Query()

    def rpc(self, name, params):
        assert name == 'tarvx_change_provider_key'
        database = self
        class RPC:
            def execute(self):
                if database.before_write:database.before_write()
                with database.lock:
                    uid=params['p_user_id'];p=params['p_provider']
                    versions={q:database.rows.get((uid,q),{}).get('version',0) for q in ('gemini','groq','openrouter')}
                    if versions!=params['p_versions']:
                        raise RuntimeError('Synthetic CAS rejection')
                    database.calls.append((name,uid,p))
                    database.rows[uid,p]=dict(user_id=uid,provider=p,mode=params['p_mode'],
                        ciphertext=params['p_ciphertext'],version=versions[p]+1)
                    return SimpleNamespace(data=True)
        return RPC()


def authorization_client(provider, key):
    """Synthetic complete confirmation; never reads real credentials or network."""
    from unittest.mock import Mock
    from backend.model_fallback import GROQ_API_MODELS, OPENROUTER_API_MODELS
    from backend.personal_key_authorization import CONFIRMATION
    client=Mock(configured=True)
    def response(model):
        return SimpleNamespace(text=CONFIRMATION, model_version=GROQ_API_MODELS.get(model,OPENROUTER_API_MODELS.get(model,model)),
            finish_reason='stop',authorization_final=True,
            candidates=[SimpleNamespace(finish_reason='STOP',safety_ratings=[],
                content=SimpleNamespace(role='model',parts=[SimpleNamespace(text=CONFIRMATION)]))])
    client.generate.side_effect=lambda *a,**kw:response(kw['model_id'])
    client.models.generate_content.side_effect=lambda **kw:response(kw['model'])
    return client
