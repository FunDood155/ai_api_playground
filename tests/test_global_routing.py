"""MODEL_01 contracts: synthetic database, no live credentials/provider requests."""
from copy import deepcopy
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock
from itertools import permutations
from backend.global_routing import GlobalRouting, RoutingError
from backend.model_fallback import MODEL_CATALOG, AUTO_BACKUP_ORDER, DEFAULT_GEMINI_MODEL, model_provider, resolve_model_attempts, run_model_fallback, ModelAttemptsFailed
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
                self.assertEqual(order,[primary]+[m for m in AUTO_BACKUP_ORDER[:6] if m!=primary][:limit-1])
                self.assertEqual(resolve_model_attempts(primary,'off',[],max_attempts=limit),[primary])
                manual=[primary]+[m for m in AUTO_BACKUP_ORDER if m!=primary][:limit-1]
                self.assertEqual(resolve_model_attempts(primary,'custom',manual[1:],max_attempts=limit),manual)
    def test_invalid_limits_duplicates_paid_and_reduce_are_rejected(self):
        for value in (True,False,1,2,4,5,9,'3','6',None):
            with self.assertRaises(ValueError):resolve_model_attempts(AUTO_BACKUP_ORDER[0],max_attempts=value)
        primary=AUTO_BACKUP_ORDER[0]
        for backups in (['paid/model'],[AUTO_BACKUP_ORDER[1]]*2,list(AUTO_BACKUP_ORDER[1:6])):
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

class AutomaticPolicy(TestCase):
    setUp=GlobalContracts.setUp
    body=GlobalContracts.body
    def test_automatic_keeps_every_eligible_primary_across_provider_subsets(self):
        candidates=list(AUTO_BACKUP_ORDER[:6])
        for mask in range(64):
            eligible=[m for i,m in enumerate(candidates) if mask & (1<<i)]+[DEFAULT_GEMINI_MODEL]
            for primary in MODEL_CATALOG:
                for cap in (3,6):
                    if primary not in eligible:
                        with self.assertRaisesRegex(ValueError,'disabled or'):
                            resolve_model_attempts(primary,'auto',eligible=eligible,max_attempts=cap)
                    else:
                        expected=[primary]+[m for m in eligible if m in candidates and m!=primary]
                        self.assertEqual(resolve_model_attempts(primary,'auto',eligible=eligible,max_attempts=cap),expected[:cap])

    def test_unavailable_primary_is_reported_without_rewriting_account_or_history(self):
        self.db.records['users'][0].update(default_fallback_mode='auto')
        self.keys.eligible=list(AUTO_BACKUP_ORDER[:6])
        before=deepcopy(self.db.records)
        public=self.service.public(1)
        self.assertEqual(public['primary'],DEFAULT_GEMINI_MODEL)
        self.assertIsNone(public['effective_primary'])
        self.assertEqual(public['order'],[])
        self.assertIn('unavailable',public['error'])
        self.assertEqual(self.db.records,before)

    def test_primary_selection_preserves_mode_backup_preferences_and_attempt_cap(self):
        primary, backup, alternate=AUTO_BACKUP_ORDER[:3]
        for mode in ('auto','custom','off'):
            user=self.db.records['users'][0]
            user.update(default_fallback_mode=mode,default_fallback_models=[backup,alternate],default_fallback_max_attempts=6)
            old=self.service.read(1)
            saved=self.service.select_primary(1,dict(primary=backup,revision=old['revision'],key_revision=self.keys.revision))
            self.assertEqual(saved['effective_primary'],backup)
            self.assertEqual(saved['mode'],mode)
            self.assertEqual(saved['backups'],[backup,alternate])
            self.assertEqual(saved['max_attempts'],6)
            self.assertEqual(len(set(saved['order'])),len(saved['order']))
            if mode=='custom':self.assertEqual(saved['order'],[backup,alternate])
            self.service.select_primary(1,dict(primary=primary,revision=saved['revision'],key_revision=self.keys.revision))

    def test_automatic_without_backups_still_uses_eligible_primary(self):
        self.keys.eligible=[DEFAULT_GEMINI_MODEL]
        self.db.records['users'][0].update(default_fallback_mode='auto')
        public=self.service.public(1)
        self.assertEqual(public['order'],[DEFAULT_GEMINI_MODEL])
        self.assertEqual(public['effective_primary'],DEFAULT_GEMINI_MODEL)
        self.assertIsNone(public['error'])

    def test_custom_reduce_requires_explicit_removal_and_no_gap_or_duplicate(self):
        route=list(AUTO_BACKUP_ORDER[:6]);body=self.body(primary=route[0],mode='custom',max_attempts=6,backups=route[1:])
        saved=self.service.save(1,body)
        reduced=dict(body,revision=saved['revision'],max_attempts=3,confirmed_models=route[:3])
        before=deepcopy(self.db.records)
        with self.assertRaises(RoutingError):self.service.save(1,reduced)
        self.assertEqual(self.db.records,before)
        for backups in (['',route[1]],[route[1],route[1]]):
            bad=dict(reduced,backups=backups)
            with self.assertRaises(RoutingError):self.service.save(1,bad)
        reduced.update(backups=route[1:3])
        self.assertEqual(self.service.save(1,reduced)['order'],route[:3])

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
    def test_direct_selection_requires_csrf_current_revisions_and_eligible_model(self):
        from unittest.mock import patch
        self.db.records['users'][0].update(default_fallback_mode='custom',
            default_fallback_models=[AUTO_BACKUP_ORDER[0]],default_fallback_max_attempts=6)
        with patch.object(self.module.key_service,'app_available',side_effect=lambda p:p=='gemini'):
            state=self.user.get('/models/settings').json
        eligible='gemini-3.8-flash'
        data=dict(primary=eligible,revision=state['revision'],key_revision=state['key_revision'])
        before=deepcopy(self.db.records)
        self.assertEqual(self.user.post('/models/settings',json=data).status_code,403)
        headers={'X-CSRF-Token':'token'}
        with patch.object(self.module.key_service,'app_available',side_effect=lambda p:p=='gemini'):
            for change in ({'revision':0},{'key_revision':'stale'},{'primary':AUTO_BACKUP_ORDER[0]}):
                response=self.user.post('/models/settings',json=dict(data,**change),headers=headers)
                self.assertEqual(response.status_code,409,response.json)
                self.assertEqual(self.db.records,before)
            response=self.user.post('/models/settings',json=data,headers=headers)
        self.assertEqual(response.status_code,200,response.json)
        self.assertEqual(response.json['primary'],eligible)
        self.assertEqual(response.json['mode'],'custom')
        self.assertEqual(response.json['backups'],state['backups'])
        self.assertEqual(response.json['max_attempts'],6)
        self.assertEqual(response.json['revision'],state['revision']+1)
        self.assertEqual(self.db.records['messages'],before['messages'])
        self.assertEqual(self.db.records['conversations'],before['conversations'])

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

class AutomaticHttp(TestCase):
    setUpClass=GlobalHttp.__dict__['setUpClass']
    setUp=GlobalHttp.setUp
    def test_effective_primary_is_used_for_form_validation_metadata_and_attempts(self):
        from unittest.mock import patch
        self.db.records['users'][0].update(default_fallback_mode='auto',default_fallback_max_attempts=6)
        called=[]
        def factory(cid,uid,model):
            called.append(model)
            return SimpleNamespace(send_message=lambda prompt:SimpleNamespace(text='Stored reply',usage_metadata=None))
        with patch.object(self.module.key_service,'app_available',return_value=True),patch.object(self.module,'create_conversation_chat',side_effect=factory):
            public=self.user.get('/models/settings').json
            self.assertEqual(public['order'],[DEFAULT_GEMINI_MODEL,*AUTO_BACKUP_ORDER[:5]])
            fields=dict(routing_fields(self.module),csrf_token='token',prompt='One question')
            before=deepcopy(self.db.records)
            bad=self.user.post('/',data=dict(fields,model_id=AUTO_BACKUP_ORDER[0]))
            self.assertEqual(bad.status_code,409)
            self.assertEqual(self.db.records,before)
            good=self.user.post('/',data=dict(fields,model_id=public['effective_primary']))
            self.assertEqual(good.status_code,200,good.json)
            self.assertEqual(called,[DEFAULT_GEMINI_MODEL])
            self.assertEqual(good.json['preferred_model'],DEFAULT_GEMINI_MODEL)
            self.assertEqual(good.json['model_used'],DEFAULT_GEMINI_MODEL)
            self.assertEqual(self.db.records['conversations'][0]['model_id'],DEFAULT_GEMINI_MODEL)
            self.assertEqual(self.db.records['users'][0]['default_model_id'],'gemini-3.6-flash')

    def test_unavailable_primary_and_changed_order_never_write_or_dispatch(self):
        from unittest.mock import patch
        self.db.records['users'][0].update(default_fallback_mode='auto')
        self.db.records['users'][0]['default_model_id']=AUTO_BACKUP_ORDER[0]
        with patch.object(self.module,'create_conversation_chat') as dispatch:
            before=deepcopy(self.db.records)
            result=self.user.post('/',data=dict(routing_fields(self.module),csrf_token='token',prompt='Keep this draft'))
            self.assertEqual(result.status_code,409)
            self.assertIn('unavailable',result.json['error'])
            self.assertEqual(self.db.records,before)
            with patch.object(self.module.key_service,'app_available',return_value=True):
                fields=routing_fields(self.module);fields['confirmed_models']=list(reversed(fields['confirmed_models']))
                result=self.user.post('/',data=dict(fields,csrf_token='token',prompt='Keep draft'))
                self.assertEqual(result.status_code,409)
                self.assertEqual(self.db.records,before)
            dispatch.assert_not_called()

    def test_automatic_regeneration_and_edit_require_lifetime_activation(self):
        from unittest.mock import patch
        self.db.records['users'][0].update(default_fallback_mode='auto')
        self.db.records['conversations']=[dict(id=1,user_id=1,title='Owned',model_id='gemini-3.6-flash')]
        with patch.object(self.module.key_service,'app_available',return_value=True):
            for suffix,body in [('regeneration',dict(answer_id=1)),('regeneration/edit',dict(prompt_id=1))]:
                before=deepcopy(self.db.records)
                result=self.user.post('/conversation/1/'+suffix,json=body,headers={'X-CSRF-Token':'token'})
                self.assertEqual(result.status_code,409,result.json)
                self.assertIn('lifecycle activation',result.json['error'])
                self.assertEqual(self.db.records,before)

class GlobalMigrationReview(TestCase):
    def test_additive_schema_and_exact_recipient_constraint_only(self):
        from pathlib import Path
        sql=(Path(__file__).parents[1]/'tests/fixtures/historical_schema/20261117235500_global_fallback.sql').read_text()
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
        from backend.model_fallback import DEFAULT_GEMINI_MODEL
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
