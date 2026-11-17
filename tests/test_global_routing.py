"""MODEL_01 contracts: synthetic database, no live credentials/provider requests."""
from copy import deepcopy
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock
from itertools import permutations
from global_routing import GlobalRouting, RoutingError
from model_fallback import MODEL_CATALOG, AUTO_BACKUP_ORDER, resolve_model_attempts, run_model_fallback, ModelAttemptsFailed
from test_conversation_titles import TitleDatabase
from support import load_test_app,routing_fields

class Keys:
    revision='synthetic-keys-1'
    eligible=list(AUTO_BACKUP_ORDER)
    rows={p:dict(mode='app') for p in ('gemini','groq','openrouter')}
    def read(self,uid):return self
    def order(self,p,mode='auto',backups=None,max_attempts=3):return resolve_model_attempts(p,mode,backups,self.eligible,max_attempts)

class GlobalContracts(TestCase):
    def setUp(self):
        self.db=TitleDatabase();self.keys=Keys();self.service=GlobalRouting(lambda:self.db,self.keys)
    def body(self,**overrides):
        c=self.service.read(1);c.update(key_revision=self.keys.revision,confirmed_models=[c['primary']],**overrides)
        c['confirmed_models']=self.keys.order(c['primary'],c['mode'],c['backups'],c['max_attempts'])
        return c
    def test_all_primaries_3_and_6_auto_off_and_custom(self):
        self.assertEqual(len(MODEL_CATALOG),9)
        for primary in MODEL_CATALOG:
            for limit in (3,6):
                order=resolve_model_attempts(primary,'auto',[],max_attempts=limit)
                self.assertEqual(order,[primary]+[m for m in AUTO_BACKUP_ORDER if m!=primary][:limit-1])
                self.assertEqual(resolve_model_attempts(primary,'off',[],max_attempts=limit),[primary])
                self.assertEqual(resolve_model_attempts(primary,'custom',order[1:],max_attempts=limit),order)
    def test_invalid_limits_duplicates_paid_and_reduce_are_rejected(self):
        for value in (True,False,1,2,4,5,9,'3','6',None):
            with self.assertRaises(ValueError):resolve_model_attempts(AUTO_BACKUP_ORDER[0],max_attempts=value)
        primary=AUTO_BACKUP_ORDER[0]
        for backups in ([primary],['paid/model'],[AUTO_BACKUP_ORDER[1]]*2,list(AUTO_BACKUP_ORDER[1:6])):
            with self.assertRaises(ValueError):resolve_model_attempts(primary,'custom',backups,max_attempts=3)
    def test_six_sequential_safe_errors_and_success_at_each_position(self):
        order=list(AUTO_BACKUP_ORDER[:6])
        class Failure(Exception):code=429
        for winner in range(6):
            calls=[]
            def invoke(model):
                calls.append(model)
                if len(calls)<=winner:raise Failure()
                return SimpleNamespace(text='saved')
            _,used,attempts=run_model_fallback(order,invoke,6)
            self.assertEqual(calls,order[:winner+1]);self.assertEqual(used,order[winner]);self.assertEqual([a['model_id'] for a in attempts],calls)
        calls=[]
        def fail(model):calls.append(model);raise Failure()
        with self.assertRaises(ModelAttemptsFailed):run_model_fallback(order,fail,6)
        self.assertEqual(calls,order)
    def test_unsafe_errors_and_no_text_stop_six_chain(self):
        for code in (400,401,403,422,None):
            calls=[]
            class Failure(Exception):pass
            failure=Failure();failure.code=code
            def invoke(model):calls.append(model);raise failure
            with self.assertRaises(Exception):run_model_fallback(list(AUTO_BACKUP_ORDER[:6]),invoke,6)
            self.assertEqual(len(calls),1)
        calls=[]
        def empty(model):calls.append(model);return SimpleNamespace(text='')
        with self.assertRaises(ModelAttemptsFailed):run_model_fallback(list(AUTO_BACKUP_ORDER[:6]),empty,6)
        self.assertEqual(len(calls),1)
    def test_owner_cas_and_conflicting_tabs_no_history_changes(self):
        before=deepcopy(self.db.records['conversations'])
        body=self.body(mode='auto',max_attempts=6);saved=self.service.save(1,body)
        self.assertEqual(saved['revision'],2);self.assertEqual(len(saved['order']),6)
        with self.assertRaises(RoutingError) as error:self.service.save(1,body)
        self.assertEqual(error.exception.status,409)
        self.assertEqual(self.db.records['conversations'],before)
        self.assertEqual(self.db.records['users'][1]['model_routing_revision'],1)
    def test_missing_migration_fails_closed(self):
        del self.db.records['users'][0]['model_routing_revision']
        with self.assertRaises(RoutingError):self.service.read(1)
    def test_route_and_key_changes_invalidate_frozen_snapshot(self):
        c=self.service.read(1);rev=self.keys.revision
        self.db.records['users'][0]['model_routing_revision']+=1
        with self.assertRaises(RoutingError):self.service.verify(1,c,rev)
        c=self.service.read(1);self.keys.revision='synthetic-changed'
        with self.assertRaises(RoutingError):self.service.verify(1,c,rev)
    def test_eligibility_and_confirmation_are_exact(self):
        body=self.body(mode='auto',max_attempts=6);body['confirmed_models']=body['confirmed_models'][:3]
        with self.assertRaises(RoutingError):self.service.save(1,body)
        self.keys.eligible=[AUTO_BACKUP_ORDER[0]]
        c=self.service.read(1);c['primary']=AUTO_BACKUP_ORDER[0];self.assertEqual(len(self.service.order(c,self.keys)),1)
        c['primary']=AUTO_BACKUP_ORDER[1]
        with self.assertRaises(ValueError):self.service.order(c,self.keys)

class GlobalHttp(TestCase):
    @classmethod
    def setUpClass(cls):cls.module=load_test_app()
    def setUp(self):
        self.db=self.module.supabase=TitleDatabase();self.user=self.module.app.test_client()
        with self.user.session_transaction() as s:s.update(user_id=1,dashboard_csrf='token')
        self.module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Reply',usage_metadata=None)
    def test_missing_or_stale_revision_precedes_any_write(self):
        before=deepcopy(self.db.records)
        for values in ({},{'routing_revision':0}):
            r=self.user.post('/',data=dict(prompt='Keep draft',csrf_token='token',**values));self.assertEqual(r.status_code,409)
            self.assertEqual(self.db.records,before)
        del self.db.records['users'][0]['default_fallback_max_attempts']
        r=self.user.post('/',data=dict(prompt='Keep',csrf_token='token'))
        self.assertEqual(r.status_code,503);self.assertEqual(self.db.records['messages'],before['messages'])
    def test_account_route_ignores_historic_conversation_and_rejects_override(self):
        self.db.records['conversations']=[dict(id=1,user_id=1,title='Historical',model_id=AUTO_BACKUP_ORDER[0],fallback_mode='custom',fallback_models=['invalid'])]
        original=deepcopy(self.db.records['conversations'])
        snap=routing_fields(self.module)
        r=self.user.post('/',data=dict(snap,prompt='Question',conversation_id=1,csrf_token='token'))
        self.assertEqual(r.status_code,200,r.json);self.assertEqual(self.db.records['conversations'],original)
        count=len(self.db.records['messages'])
        r=self.user.post('/',data=dict(snap,prompt='Question',conversation_id=1,csrf_token='token',model_id=AUTO_BACKUP_ORDER[0]))
        self.assertEqual(r.status_code,409);self.assertEqual(len(self.db.records['messages']),count)
    def test_auth_csrf_and_legacy_writes(self):
        self.assertEqual(self.module.app.test_client().get('/models/settings').status_code,401)
        self.assertEqual(self.user.post('/models/settings',json={}).status_code,403)
        r=self.user.get('/models/settings');self.assertEqual(r.status_code,200);self.assertIn('no-store',r.headers['Cache-Control'])
        self.db.records['conversations']=[dict(id=1,user_id=1,title='Legacy')]
        r=self.user.post('/conversation/1/model',data=dict(model_id=AUTO_BACKUP_ORDER[0],csrf_token='token'))
        self.assertEqual(r.status_code,409)

class GlobalMigrationReview(TestCase):
    def test_additive_schema_and_exact_recipient_constraint_only(self):
        from pathlib import Path
        sql=(Path(__file__).parents[1]/'migrations/20261117235500_global_fallback.sql').read_text()
        for required in ('BEGIN;', 'COMMIT;', "lock_timeout='5s'", 'default_fallback_max_attempts smallint', 'model_routing_revision bigint', 'IN (3,6)', 'convalidated', 'pg_get_constraintdef', 'BETWEEN 1 AND 6'):
            self.assertIn(required,sql)
        for forbidden in ('DELETE FROM','TRUNCATE','DROP TABLE','GRANT ','DISABLE ROW LEVEL','UPDATE public.conversations','CREATE OR REPLACE FUNCTION'):
            self.assertNotIn(forbidden,sql)
        self.assertEqual(sql.count('DROP CONSTRAINT'),1)

class GlobalSaveRaces(TestCase):
    setUp=GlobalContracts.setUp
    body=GlobalContracts.body
    def test_cas_race_cannot_overwrite_another_tab(self):
        body=self.body(mode='auto')
        def race(query):
            if query.name=='users' and query.updates:
                self.db.records['users'][0].update(model_routing_revision=2,default_fallback_mode='off')
        self.db.before_execute=race
        with self.assertRaises(RoutingError) as rejected:self.service.save(1,body)
        self.assertEqual(rejected.exception.status,409)
        self.assertEqual(self.db.records['users'][0]['default_fallback_mode'],'off')
    def test_lost_write_ack_is_read_once_without_replaying_write(self):
        from unittest.mock import patch
        from test_conversation_titles import TitleQuery
        original=TitleQuery.execute;writes=[]
        def lost(query):
            result=original(query)
            if query.name=='users' and query.updates:
                writes.append(query.updates);raise TimeoutError('synthetic lost acknowledgement')
            return result
        with patch.object(TitleQuery,'execute',lost):saved=self.service.save(1,self.body(mode='auto'))
        self.assertEqual(saved['revision'],2);self.assertEqual(len(writes),1)
    def test_uncommitted_uncertain_save_does_not_report_success(self):
        def missing(query):
            if query.name=='users' and query.updates:raise TimeoutError('synthetic rejection')
        self.db.before_execute=missing
        with self.assertRaises(RoutingError):self.service.save(1,self.body(mode='auto'))
        self.assertEqual(self.db.records['users'][0]['model_routing_revision'],1)

class GlobalInFlight(TestCase):
    setUpClass=GlobalHttp.__dict__["setUpClass"]
    setUp=GlobalHttp.setUp
    def test_changed_route_stops_next_attempt_without_second_dispatch(self):
        from model_fallback import DEFAULT_GEMINI_MODEL
        self.db.records['conversations']=[dict(id=1,user_id=1,title='Owned',created_at='2026-11-17T00:00:00Z')]
        self.db.records['users'][0].update(default_fallback_mode='custom',default_fallback_models=['gemini-3.8-flash'])
        calls=[]
        class Reject(Exception):code=429
        def dispatch(**kwargs):
            def send(prompt):
                calls.append(kwargs['model'])
                self.db.records['users'][0]['model_routing_revision']+=1
                raise Reject()
            return SimpleNamespace(send_message=send)
        self.module.client.chats.create.side_effect=dispatch
        result=self.user.post('/',data=dict(**routing_fields(self.module),prompt='Retain draft',conversation_id=1,csrf_token='token'))
        self.assertEqual(result.json['outcome'],'unknown')
        self.assertEqual(calls,[DEFAULT_GEMINI_MODEL]);self.assertFalse(result.json['retry_allowed'])
        self.assertEqual(len(self.db.records['messages']),1)
        self.module.client.chats.create.side_effect=None
