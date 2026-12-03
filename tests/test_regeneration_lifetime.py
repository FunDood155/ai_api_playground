"""Offline RPC model and HTTP integration; does NOT execute or validate PostgreSQL."""
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import RLock
from types import SimpleNamespace
from unittest import TestCase
from uuid import uuid4

from backend.regeneration_lifetime import RegenerationLifetime, OperationStopped
from regeneration_fixture import RegenerationDatabase
from support import load_test_app
import test_response_regeneration as legacy
import test_exchange_edits as edits


KEY_REVISION = 'a' * 64


class ProtocolModel:
    """Logical transactional model only. Real SQL races require separate approval."""
    def __init__(self, db):
        self.db, self.rows, self.atomic = db, {}, RLock()
        self.calls = []
        self.fail = None

    def call(self, name, **p):
        with self.atomic:
            self.calls.append((name, deepcopy(p)))
            if name == self.fail:
                raise TimeoutError('Synthetic RPC acknowledgement unavailable')
            if name == 'lifetime_contract':
                return {'version': 1}
            uid, rid = p['uid'], p.get('rid')
            if name == 'lifetime_claim':
                models, cap = p['models'], p['cap']
                if cap not in (1, 3, 6) or not models or len(models) > (1 if cap == 1 else 6) or len(set(models)) != len(models):
                    return {'state': 'changed'}
                args = dict(uid=uid,cid=p['cid'],aid=p['aid'],rid=rid,replace_id=p['replace_id'])
                if p['edited'] is not None or p['check_revision']:
                    args.update(edited=p['edited'],expected_revision=p['expected_revision'],check_revision=p['check_revision'])
                    result = self.db.operation('exchange_claim',**args)
                else:
                    result = self.db.operation('claim',**args)
                if result['state'] == 'claimed':
                    op = self.db.claims[-1]
                    op['deadline'] = max(op['deadline'], self.db.clock + cap * 90 + 90)
                    self.rows[(uid, rid)] = dict(worker=p['worker'], models=models, cap=cap, phase='ready', number=0, candidate=0, ticket=None)
                return result
            d = self.rows.get((uid, rid))
            op = next((r for r in self.db.claims if r['user_id'] == uid and r['request_id'] == rid), None)
            if not d or not op or d['worker'] != p['worker'] or op['conversation_id'] != p['cid'] or op['answer_id'] != p['aid']:
                return {'state': 'missing'}
            if name == 'lifetime_step':
                if op['state'] in ('saved', 'failed', 'superseded'):
                    return {'state': 'superseded'}
                if p['phase'] in ('begin', 'skip'):
                    if (op['state'] != 'running' or op.get('cancel_result') or self.db.clock >= op['deadline'] or
                        d['phase'] not in ('ready', 'returned') or d['number'] >= d['cap'] or
                        d['candidate'] >= len(d['models']) or d['models'][d['candidate']] != p['model']):
                        return {'state': 'unknown'}
                    d['candidate'] += 1
                    if p['phase'] == 'skip':
                        return {'state': 'skipped'}
                    d.update(phase='inflight', number=d['number']+1, ticket=p['ticket'])
                    return {'state': 'permitted'}
                if d['phase'] != 'inflight' or d['ticket'] != p['ticket'] or d['models'][d['candidate']-1] != p['model']:
                    return {'state': 'unknown'}
                d['phase'] = p['phase']
                if p['phase'] == 'undispatched':
                    d['number'] -= 1
                    d['phase'] = 'returned' if d['number'] else 'ready'
                if p['phase'] == 'unknown' or self.db.clock >= op['deadline']:
                    op['state'] = 'unknown'
                return {'state': 'returned' if op['state'] == 'running' and not op.get('cancel_result') and
                        p['phase'] in ('returned', 'undispatched') else 'unknown'}
            if name == 'lifetime_finish':
                outcome = p['outcome']
                if op.get('cancel_result') == 'discarded' and d['phase'] == 'returned':
                    op['state'] = 'superseded'
                elif op['state'] == 'unknown' or self.db.clock >= op['deadline'] or d['phase'] in ('inflight', 'unknown'):
                    outcome = 'unknown'
                return self.db.operation('finish', uid=uid, rid=rid, outcome=outcome, payload=p['payload'])
            raise AssertionError(name)


def database():
    db = RegenerationDatabase()
    db.records['conversations'].append(dict(id=1, user_id=1))
    db.records['messages'] += [dict(id=10, conversation_id=1, role='user', status='completed', content='Prompt'),
                              dict(id=11, conversation_id=1, role='ai', status=None, content='Original')]
    return db


class LifetimeTests(TestCase):
    def setUp(self):
        self.db = database()
        self.protocol = ProtocolModel(self.db)

    def lease(self, cap=3, order=None, uid=1, cid=1, aid=11):
        order = order or ['model-'+str(n) for n in range(cap)]
        lease = RegenerationLifetime(self.protocol.call, uid, cid, aid, str(uuid4()),
                                     dict(mode='off' if cap == 1 else 'custom', max_attempts=cap, revision=7), KEY_REVISION)
        p = dict(**lease.identity, replace_id=None)
        self.assertEqual(lease.claim(p, order)['state'], 'claimed')
        return lease, order

    def test_one_three_six_limits_bind_only_server_snapshot(self):
        for cap in (1, 3, 6):
            with self.subTest(cap=cap):
                self.setUp(); lease, order = self.lease(cap)
                self.assertEqual(self.db.claims[0]['deadline'], max(360, cap*90+90))
                for model in order:
                    lease.begin(model); lease.returned()
                with self.assertRaises(OperationStopped): lease.begin(order[0])
                fields = self.protocol.calls[1][1]
                self.assertEqual(fields['routing_revision'], 7)
                self.assertEqual(fields['credential_revision'], KEY_REVISION)
                self.assertNotIn('timeout', fields)

    def test_six_attempt_worker_not_retryable_at_legacy_deadline(self):
        lease, order = self.lease(6); lease.begin(order[0]); self.db.clock = 360
        state = self.db.operation('status', 1, 1)['active']
        self.assertEqual(state['state'], 'running'); self.assertFalse(state['can_retry'])
        with self.assertRaises(OperationStopped): lease.begin(order[1])

    def test_slow_read_is_not_treated_as_a_90_second_wall_clock_limit(self):
        lease, order = self.lease(6); lease.begin(order[0]); self.db.clock = 200
        lease.returned(); lease.begin(order[1]); self.assertEqual(self.protocol.rows[(1, lease.identity['rid'])]['number'], 2)

    def test_expiry_is_unknown_not_safe_replay_and_no_further_dispatch(self):
        lease, order = self.lease(6); lease.begin(order[0]); self.db.clock = 700
        with self.assertRaises(OperationStopped): lease.returned()
        self.assertEqual(self.db.claims[0]['state'], 'unknown')
        with self.assertRaises(OperationStopped): lease.begin(order[1])
        self.assertEqual(lease.finish('saved', {'content':'Late response'})['state'], 'unknown')

    def test_uncertain_transport_prevents_any_additional_attempt(self):
        lease, order = self.lease(); lease.begin(order[0])
        with self.assertRaises(OperationStopped): lease.returned(uncertain=True)
        with self.assertRaises(OperationStopped): lease.begin(order[1])
        self.assertEqual(self.db.claims[0]['state'], 'unknown')

    def test_lost_permit_ack_after_commit_does_not_allow_provider_or_release_slot(self):
        lease, order = self.lease()
        original = lease.rpc
        def lost(name, **params):
            result = original(name, **params)
            if name == 'lifetime_step': raise TimeoutError('Lost committed permit reply')
            return result
        lease.rpc = lost
        with self.assertRaises(TimeoutError): lease.begin(order[0])
        self.assertIsNone(lease.ticket)
        lease.rpc = original
        self.assertEqual(lease.finish('failed', {})['state'],'unknown')
        self.assertEqual(self.protocol.rows[(1,lease.identity['rid'])]['number'],1)

    def test_two_claims_serialize_to_one_unresolved_account_slot(self):
        leases=[RegenerationLifetime(self.protocol.call,1,1,11,str(uuid4()),dict(mode='off',max_attempts=3,revision=7),KEY_REVISION) for _ in range(2)]
        def claim(lease): return lease.claim(dict(**lease.identity,replace_id=None),['model-0'])['state']
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(claim,leases))
        self.assertCountEqual(results,['claimed','busy'])
        self.assertEqual(len(self.db.claims),1)

    def test_status_reads_do_not_dispatch_or_automatically_replace(self):
        lease, order = self.lease(6); lease.begin(order[0]); self.db.clock=650
        for _ in range(4): self.db.operation('status',1,1)
        self.assertEqual(self.db.claims[0]['state'],'unknown')
        self.assertEqual(len(self.db.claims),1)
        with self.assertRaises(OperationStopped): lease.begin(order[1])

    def test_missing_or_ambiguous_permit_never_authorizes_dispatch(self):
        lease, order = self.lease(); self.protocol.fail = 'lifetime_step'
        with self.assertRaises(TimeoutError): lease.begin(order[0])
        self.assertIsNone(lease.ticket)

    def test_ambiguous_return_ack_retains_ticket_and_blocks_fallback(self):
        lease, order = self.lease(); lease.begin(order[0]); self.protocol.fail = 'lifetime_step'
        with self.assertRaises(TimeoutError): lease.returned()
        with self.assertRaises(OperationStopped): lease.begin(order[1])

    def test_cancellation_after_permit_fences_the_next_provider(self):
        lease, order = self.lease(); lease.begin(order[0]); self.db.claims[0]['cancel_result'] = 'discarded'
        with self.assertRaises(OperationStopped): lease.returned()
        with self.assertRaises(OperationStopped): lease.begin(order[1])
        result = lease.finish('unknown', {'content':'Must not be published'})
        self.assertEqual(result['state'], 'superseded'); self.assertFalse(self.db.claims[0]['selected'])

    def test_cancel_or_supersede_before_permit_blocks_first_call(self):
        for state in ('cancel', 'superseded'):
            with self.subTest(state=state):
                self.setUp(); lease, order = self.lease()
                if state == 'cancel': self.db.claims[0]['cancel_result'] = 'discarded'
                else: self.db.claims[0]['state'] = state
                with self.assertRaises(OperationStopped): lease.begin(order[0])

    def test_replacement_requires_checked_unknown_and_exact_request(self):
        lease, order = self.lease(6); lease.begin(order[0]); self.db.clock = 631
        other = RegenerationLifetime(self.protocol.call, 1, 1, 11, str(uuid4()),dict(mode='off',max_attempts=3,revision=7),KEY_REVISION)
        p = dict(**other.identity, replace_id=lease.identity['rid'])
        self.assertEqual(other.claim(p, [order[0]])['state'], 'busy')
        self.assertTrue(self.db.operation('status',1,1)['active']['can_retry'])
        self.assertEqual(other.claim(p,[order[0]])['state'], 'claimed')
        with self.assertRaises(OperationStopped): lease.returned()
        self.assertEqual(lease.finish('saved', {'content':'Late response'})['state'], 'superseded')
        self.assertEqual(self.db.claims[-1]['state'],'running')

    def test_wrong_owner_target_or_worker_cannot_get_a_permit(self):
        lease, order = self.lease()
        for change in ({'uid':2},{'cid':2},{'aid':12},{'rid':str(uuid4())},{'worker':str(uuid4())}):
            p = dict(**lease.identity, worker=lease.worker,ticket=str(uuid4()),model=order[0],phase='begin');p.update(change)
            self.assertEqual(self.protocol.call('lifetime_step',**p)['state'],'missing')

    def test_duplicate_claim_and_two_account_operations_do_not_dispatch_twice(self):
        lease, order = self.lease()
        self.assertEqual(lease.claim(dict(**lease.identity,replace_id=None),order)['state'],'duplicate')
        other = RegenerationLifetime(self.protocol.call,1,1,11,str(uuid4()),dict(mode='off',max_attempts=3,revision=7),KEY_REVISION)
        self.assertEqual(other.claim(dict(**other.identity,replace_id=None),[order[0]])['state'],'busy')

    def test_saved_finish_is_idempotent_after_lost_ack(self):
        lease, order = self.lease(1);lease.begin(order[0]);lease.returned()
        self.assertEqual(lease.finish('saved',{'content':'Saved'})['state'],'saved')
        self.assertEqual(lease.finish('saved',{'content':'Saved'})['state'],'saved')
        self.assertEqual(len([r for r in self.db.claims if r['state']=='saved']),1)


class LifetimeHttpTests(TestCase):
    def setUp(self):
        self.fixture = legacy.RegenerationTests()
        self.fixture.module = load_test_app({'TARVX_REGEN_LIFETIME_ENABLED':'1'})
        self.fixture.setUp()
        self.protocol = ProtocolModel(self.fixture.db)
        original = self.fixture.db.rpc
        def rpc(name, params):
            if name.startswith('tarvx_regen_lifetime_'):
                return SimpleNamespace(execute=lambda:SimpleNamespace(data=self.protocol.call(name.removeprefix('tarvx_regen_'),**params)))
            return original(name,params)
        self.fixture.db.rpc = rpc

    def test_opt_in_gemini_success_uses_permit_return_and_finish(self):
        self.assertEqual(self.fixture.post().json['state'],'saved')
        names=[name for name,_ in self.protocol.calls]
        self.assertEqual(names,['lifetime_contract','lifetime_claim','lifetime_step','lifetime_step','lifetime_finish'])
        self.assertEqual(len(self.fixture.calls),1)

    def test_stale_route_revision_cannot_claim_or_dispatch(self):
        result=self.fixture.post(routing_revision=999)
        self.assertEqual(result.status_code,409)
        self.assertEqual(self.fixture.calls,[])
        self.assertEqual(self.protocol.calls,[])

    def test_enabled_edit_uses_the_same_protected_claim_and_preserves_original(self):
        fixture=edits.ExchangeEditTests()
        fixture.module=load_test_app({'TARVX_REGEN_LIFETIME_ENABLED':'1'})
        fixture.setUp(); pid, _ = fixture.send('Original protected prompt'); protocol=ProtocolModel(fixture.db); original=fixture.db.rpc
        def rpc(name,params):
            if name.startswith('tarvx_regen_lifetime_'):
                return SimpleNamespace(execute=lambda:SimpleNamespace(data=protocol.call(name.removeprefix('tarvx_regen_'),**params)))
            return original(name,params)
        fixture.db.rpc=rpc
        result=fixture.edit(pid,'Changed protected prompt')
        self.assertEqual(result.json['state'],'saved')
        self.assertEqual(next(m for m in fixture.db.records['messages'] if m['id']==pid)['content'],'Original protected prompt')
        self.assertEqual(protocol.calls[1][1]['edited'],'Changed protected prompt')

    def test_enabled_missing_migration_fails_closed_before_provider(self):
        self.protocol.fail='lifetime_contract'
        self.assertEqual(self.fixture.post().status_code,503)
        self.assertEqual(self.fixture.calls,[])
        self.assertEqual(self.fixture.db.claims,[])

    def test_dispatch_failure_before_commit_starts_no_provider(self):
        self.protocol.fail='lifetime_step'
        self.assertEqual(self.fixture.post().json['state'],'failed')
        self.assertEqual(self.fixture.calls,[])


def postgres_race_cases(uid, cid, aid):
    """Generate SQL ONLY for separately authorized disposable-DB sessions; never connect."""
    if any(type(value) is not int or value <= 0 for value in (uid, cid, aid)):
        raise ValueError('Supply synthetic owned IDs from an approved disposable database')
    old, new, worker, next_worker, ticket = (str(uuid4()) for _ in range(5))
    claim = lambda rid, token: (
        f"SELECT public.tarvx_regen_lifetime_claim({uid},{cid},{aid},'{rid}'::uuid,NULL,NULL,NULL,false,"
        f"'{token}'::uuid,6,'[\"gemini-3.6-flash\"]'::jsonb,0,'{KEY_REVISION}');")
    return {
        'session_a_hold_claim': 'BEGIN; SET LOCAL ROLE service_role;\n' + claim(old, worker) + '\n-- Hold transaction while B starts; then COMMIT;',
        'session_b_competing_claim': 'BEGIN; SET LOCAL ROLE service_role;\n' + claim(new, next_worker) + '\nCOMMIT; -- waits, then busy; no second claim',
        'session_a_dispatch': f"SELECT public.tarvx_regen_lifetime_step({uid},{cid},{aid},'{old}','{worker}','{ticket}','gemini-3.6-flash','begin');",
        'session_b_early_replace': claim(new, next_worker).replace('::uuid,NULL,NULL,NULL,false',f"::uuid,'{old}'::uuid,NULL,NULL,false"),
        'session_a_wrong_ticket': f"SELECT public.tarvx_regen_lifetime_step({uid},{cid},{aid},'{old}','{worker}','{uuid4()}','gemini-3.6-flash','returned'); -- unknown; no further permit",
    }


class LifetimeSqlReviewTests(TestCase):
    def test_postgres_race_cases_generate_only_scoped_sql_without_a_connection(self):
        cases=postgres_race_cases(910001,910002,910004)
        self.assertEqual(len(cases),5)
        self.assertIn('910001,910002,910004',cases['session_a_dispatch'])
        self.assertIn('SET LOCAL ROLE service_role',cases['session_b_competing_claim'])
        self.assertIn('waits, then busy',cases['session_b_competing_claim'])
        with self.assertRaises(ValueError): postgres_race_cases('production',1,2)

    def test_unapplied_migration_contains_owner_fences_legacy_gate_and_restricted_permissions(self):
        files=list((Path(__file__).parent/'fixtures'/'historical_schema').glob('*_regeneration_operation_lifetime_safety.sql'))
        self.assertEqual(len(files),1);sql=files[0].read_text()
        for token in ('ENABLE ROW LEVEL SECURITY','SECURITY INVOKER','FROM PUBLIC,anon,authenticated',
                      "tarvx_regen_lock('user',uid)","tarvx_regen_lock('chat',cid)",
                      'dispatch.worker IS DISTINCT FROM worker','dispatch.ticket IS DISTINCT FROM ticket',
                      'op.conversation_id<>cid','op.answer_id<>aid',"op.state='unknown'",'greatest(retry_after',
                      "credential_revision text NOT NULL","credential_revision !~ '^[0-9a-f]{64}$'",'tarvx_regen_status_legacy_v1','already present','Installed tarvx_regen_finish differs'):
            self.assertIn(token,sql)
        self.assertNotIn('SECURITY DEFINER',sql)
        self.assertNotIn('TRUNCATE',sql)
        self.assertNotIn('DROP TABLE',sql)
