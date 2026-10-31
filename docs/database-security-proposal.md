# Stage 6 — review-only database hardening proposal (NOT APPLIED)

Status: requires separate design/authorization and disposable-environment validation.
No SQL migrations, grants, policies, RPCs, schema, configuration or data were changed.
The application continues using its existing RPC signature to avoid a deployment
mismatch. Do not execute this document as a migration.

## Read-only evidence, 2026-10-30

The connected project named `ai api playground` was inspected through catalog
SELECTs and the security advisor. No users/conversations/messages row values,
credentials or environment files were accessed. This is a metadata snapshot, not
proof of the role/key used by the running Flask server or all API exposure settings.

- `public.users`, `public.conversations`, `public.messages`: RLS enabled; FORCE RLS
  false; no policies. Broad table ACLs include anon, authenticated and service_role.
- Catalog role flags: anon/authenticated do not bypass RLS; service_role does.
  No-policy RLS therefore denies ordinary row access for those non-bypass roles.
  Broad grants alone do not prove public row exposure. RLS does not protect every
  SQL operation (e.g. TRUNCATE), and owners/privileged roles need separate review.
- Both deployed completion functions are SECURITY INVOKER (not SECURITY DEFINER),
  have EXECUTE grants to PUBLIC, anon, authenticated and service_role, and no fixed
  search_path. Both reference `public.messages` explicitly. Their pending-row
  predicates check message ID, conversation ID, role=user and status=pending;
  neither authenticates an application owner. The model-aware definition agrees
  with the checked-in migration. The older function is now also catalog-reviewed.
- FK metadata: conversations.user_id references users.id ON DELETE CASCADE;
  messages.conversation_id references conversations.id ON DELETE CASCADE.
  Each table has its ID primary key; users.username has a uniqueness constraint.
- Advisor: three INFO no-policy-RLS notices; two WARN mutable-function-search_path
  notices. No other findings were returned by that advisor snapshot.

Advisor references:
https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy
https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable

## Findings / scope

**Conditional high-impact trust boundary:** a bypass-RLS server role can act on all
rows. Flask's custom signed-cookie integer account ID is not Supabase Auth auth.uid().
Public grants on invoker RPCs do not bypass no-policy RLS by themselves, but the RPC
has no application-owner check when invoked by a privileged caller. The Stage 3
checks reduce stale-request risk but are separate network requests, not atomic.
Stage 6 and final release sign-off remain blocked on an agreed trusted identity
model and database-level verification. There is no evidence here that arbitrary
anonymous callers can currently read account data; no direct access exploits were
run against live data.

**Low / defense in depth:** mutable function search_path is flagged by the advisor.
Explicit public.messages references reduce this particular risk; use a fixed safe
search_path during the authorized function revision rather than adding DEFINER.

## Proposed design (prerequisites before any DDL)

1. Confirm privately that Flask alone holds a server credential and identify its
   effective role, without disclosing the key. Inventory every API consumer, exposed
   schema/view, role membership, default privileges, sequence grant and RPC overload.
   Establish whether anonymous registration/login must be served exclusively by
   Flask (the current source design) or an alternate supported client exists.
2. For the current Flask-only model, retain fail-closed no-policy RLS for public
   clients and propose revoking unnecessary table/sequence privileges from anon
   and authenticated, plus PUBLIC function execution. Grant only the confirmed
   server role what it needs. Account for inherited/default privileges and older
   RPC callers. Do not revoke access until compatibility is tested.
3. Add a *new*, versioned completion RPC taking a trusted server-supplied owner ID.
   It must be SECURITY INVOKER, schema-qualified and have a fixed safe search_path.
   Restrict its EXECUTE to the server role only (PUBLIC/anon/authenticated revoked).
   An arbitrary owner parameter is safe only behind that trusted server boundary;
   never expose it as a substitute for authenticated identity.
4. Within one transaction: SELECT the conversation WHERE id=p_conversation_id AND
   user_id=p_trusted_user_id FOR UPDATE; return false if absent. Then UPDATE the
   matching pending user message (id, conversation, role, status), inserting the AI
   reply only on a successful update. Keep model/usage attribution and boolean
   expired-request behavior unchanged. The conversation-row lock must span both
   writes to serialize with deletion/ownership changes. Evaluate message insertion
   and sensitive reads for the same atomic-ownership requirement.
5. Add the new function first, verify its grants and concurrency on a disposable
   clone, then separately authorize the app's signature switch. Restrict/retire old
   RPC execution only after all supported callers migrate. Never break the current
   branch by deploying only one half of this coordinated change.
6. A least-privilege dedicated backend role would reduce service_role exposure, but
   designing/issuing that role/token is an infrastructure decision. If Supabase Auth
   is chosen instead, explicitly migrate/mapping account identity first; do not
   compare current bigint account IDs with auth.uid() UUIDs blindly.

## Verification and rollback plan

- Snapshot function definitions, ACLs/default ACLs, policies, role memberships and
  constraints before changes; exclude row data and secrets from review artifacts.
- Use a disposable clone and two fake accounts, with separate non-bypass client
  roles and the trusted backend role. Prove unauthorized direct table/RPC calls
  fail, and normal registration/login/chat/export/Profile still work through Flask.
- Test mismatched message/conversation/owner, nonexistent/deleted conversation,
  duplicate completion, pending/failed/completed transitions, concurrent delete vs
  completion and owner change vs completion. Assert no orphan or cross-owner write.
- Re-run advisors, inspect actual function EXECUTE privileges, then repeat the
  application's two-account regression suite against the authorized test DB.
- Keep a reviewed rollback restoring only the captured prior ACLs/function
  definitions and matching application version. No DROP/TRUNCATE/data reset.
  Do not restore public access automatically as a shortcut; evaluate security impact.
- Final deployment and live verification require separate explicit approval.

## Prepared Stage 6 implementation — 2026-10-30 (NOT APPLIED TO LIVE DB)

Base: `21e9f9330abb40b0c77b86e6ee5c4c4d91751292`. The user's subsequent handoff
allows preparation/testing, not live SQL or activation. The backend identity question
was asked without requesting a credential; the user could not verify it. **Backend
role remains unverified. Do not substitute the management connector's SQL role for
Flask's effective role.** The following is gated preparation, not rollout readiness.

### Checkpoint A — refreshed metadata and caller evidence

Read-only catalog SELECTs confirmed the earlier RLS/table ACL/RPC/FK snapshot.
Additional metadata:
- anon/authenticated have no bypass-RLS flag; service_role has bypass-RLS.
- authenticator is a member of anon/authenticated/service_role with SET allowed but
  INHERIT false. This is the trusted API gateway pattern, not evidence that anon
  can SET ROLE service_role. postgres also has those memberships with inheritance;
  supabase_realtime_admin has SET memberships with INHERIT false. No membership
  from anon/authenticated to service_role was returned.
- public.users_id_seq, conversations_id_seq, messages_id_seq are the actual attached
  ID sequences. Their ACLs grant read/write/usage to anon/authenticated/service_role.
- Public-schema default table/sequence/function ACLs from postgres and
  supabase_admin grant broadly to the same roles. Revoking existing objects alone
  does not fix those defaults for future objects. Global defaults are deliberately
  not altered here because that can affect unrelated consumers/objects.
- No per-column ACLs, public views/materialized views, or catalog dependents of the
  two existing completion RPCs were returned. Zero catalog dependents is **not**
  proof of zero external clients, dynamic SQL callers or browser/API consumers.
- Both deployed legacy invoker RPCs have PUBLIC/anon/authenticated/service_role
  EXECUTE and no fixed search_path; definitions were read, not changed.
- Source inventory: the repository has one active completion caller in `app.py`;
  no frontend Supabase client/direct table/RPC caller was found. External callers,
  effective Flask role and complete Data API exposure settings remain unknown.
No .env, live key/JWT, private row values or request logs were inspected.

### Checkpoints B/C — prepared artifacts

`migrations/20261030180938_prepare_owner_checked_completion.sql` was created using
the Supabase CLI's local migration creation command and placed in this repository's
existing manually applied `migrations/` convention. It is **not automatically run**.
No `supabase db push`, remote migration command or connector DDL was executed.

The migration's first transaction block refuses all changes unless an authorized
operator independently verifies the backend role and all callers, then explicitly
sets both session-local review prerequisites in the SAME SQL connection:
`ai_playground.verified_backend_role` (role name only) and
`ai_playground.callers_reviewed=true`. The file leaves both unset. These review
settings are an execution safety gate, not an authentication mechanism for RPCs.
They must never contain a key/token/password. No settings have been made live.

Preflight rejects missing/untrusted/nonexistent/superuser roles, anon/authenticated
membership in the trusted role, unexpected RLS/policies/column ACLs, missing backend
table/sequence/schema/legacy-function privileges, changed legacy signatures and an
already existing v2 function. The current no-policy RLS design also requires the
verified backend to bypass RLS; a non-bypass dedicated role needs a separate policy
review. A future role cannot be selected just because it has a plausible name.

Once prerequisites and separate live authorization are satisfied, the proposal:
1. Adds `public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)`.
   It is SECURITY INVOKER, explicitly schema-qualifies tables, and fixes search_path
   to pg_catalog, pg_temp. Owner ID is a server trust-boundary assertion, not user
   authentication or Supabase Auth identity.
2. Locks the conversation matching conversation ID and trusted application owner
   via FOR UPDATE, then conditionally updates the matching pending user message,
   then inserts the AI response with all existing attribution/usage metadata.
   Any false match makes no message change; insert failure rolls the transition
   back. Row locks last until transaction end, including deletion/owner changes.
3. Revokes private table and attached sequence rights from PUBLIC/anon/authenticated,
   and execution of both legacy RPCs from those roles. It fixes legacy search_path
   without deleting functions or removing existing trusted-server access.
4. Clears default-granted execution on v2 from all non-owner recipients and grants
   execution only to the independently verified backend role. Function owner/admin
   capability remains inherent to PostgreSQL; this is not a claim to restrict admins.
   Existing broad defaults remain a future-object governance issue, explicitly
   recorded rather than globally rewritten.

`app.py` adds one narrow server configuration: `AI_COMPLETION_RPC`. Unset means
`complete_ai_prompt_with_model` exactly as before. The only opt-in value is
`complete_ai_prompt_with_model_v2`; any other startup value is rejected. V2 adds
`p_user_id=session['user_id']`; browser owner/RPC fields are ignored. Response/error,
expired-request 409, model attribution and existing ownership checks remain intact.
There is no automatic legacy fallback after a v2 error (that could bypass hardening
or duplicate work). This branch has NOT switched the deployed/running default.

### Precise staged activation gate (not authorized/executed)

1. Verify privately the actual Flask backend role and credential isolation. Review
   all external consumers and role/default/sequence grants. No secrets are needed
   in chat. If this cannot be established, STOP rollout; the prepared file refuses
   to run without that operator review.
2. Review the SQL/ACL snapshot and obtain separate explicit approval for the exact
   live migration. Test a disposable Supabase/PostgreSQL clone with the actual role
   topology first, including separate sessions and real PostgREST calls.
3. Apply the reviewed migration manually in one transaction as an authorized
   administrative role, supplying only the verified ROLE NAME and caller-review
   settings in that same connection. Any failed preflight aborts everything; use
   ROLLBACK and investigate rather than bypassing guards. Refresh PostgREST's schema
   cache through the separately approved administration workflow.
4. Independently inspect v2 definition/search_path, grants, table/sequence rights
   and legacy server compatibility. Prove anon/authenticated direct calls deny,
   while the verified server can use legacy and v2. Never test on personal records.
5. Only after SQL and API verification, separately authorize the environment/deploy
   change `AI_COMPLETION_RPC=complete_ai_prompt_with_model_v2` and restart the app.
   Repeat two-account registration/login/chat/retry/fallback/export/Profile checks.
   Do not activate against a DB without v2: it will fail safely, not downgrade.

### Safe rollback guidance

Before any approved SQL change, capture exact object ACLs/defaults/function settings
and definitions as metadata. If activation fails, stop new chat submissions, restore
`AI_COMPLETION_RPC` to the legacy name (or unset it) and restart the app. This does
not need reopening any public privileges: the migration preserves backend legacy
execution and no function/data removal is needed. Investigate why v2 failed.

If an actual legitimate caller was missed, do not blindly restore all public rights.
Review that caller and restore only the specifically approved captured privileges.
Any DB rollback needs separate explicit authorization. Keep the unused v2 function
in place with narrow grants during investigation; no DROP/TRUNCATE/reset is proposed.
If function creation/revokes fail before COMMIT, roll back the whole transaction.

### Checkpoint D — test evidence and limits

- `python -m unittest discover -s tests -p test_completion_activation.py -v`:
  **6 passed** (default compatibility, server identity, metadata, foreign IDs,
  false/expired result, failed v2 without downgrade, invalid startup name).
- `python -m unittest discover -s tests -v`: **160 passed** (154 existing + 6 new).
- `tests/test_database_rpc.cjs`: **44 checks passed** against a disposable in-memory
  PGlite PostgreSQL engine, with fake tables, accounts, role topology and legacy
  function stubs. Actual prepared SQL was executed there, not a Python simulation.
  Covers review gate failures, fixed invoker config, ACL/default-grant cleanup,
  real direct permission denial, owner/message/state checks, metadata, duplicate
  completion, serial owner-change/deletion orderings, cascades and insert-failure
  rollback. External PGlite tooling was scratch-only, not an application dependency.
- **Not tested:** genuine two-session lock contention/deadlocks/transaction isolation,
  actual legacy function logic in the embedded fixture, Supabase/PostgREST deployment,
  verified real backend credential role, live data mutations or real Gemini.
  PGlite is single-session; serial order tests do not establish concurrent behavior.
- Chromium + real local Flask HTTP with fake DB/Gemini: **34 checks passed**, zero
  JavaScript page errors. Default legacy path, chat/retry/title, model/fallback,
  rename/delete/search/copy/jump, exports, Profile/theme and logout still work.
- Python compilation and Node syntax validation passed.

To reproduce isolated SQL tests, provide an externally installed
`@electric-sql/pglite` package via PGLITE_MODULE, then run
`node tests/test_database_rpc.cjs`. No live connection URL is accepted by this test.
The prepared migration must still be tested with actual independent PostgreSQL
sessions: completion first vs delete first, completion first vs reassignment first,
duplicate completion, mismatched IDs and transaction rollback. Confirm no orphan or
cross-owner rows in every interleaving before approval.

**Current result:** prepared and regression-tested, SQL applied to live Supabase NO,
app default switched NO, live deployment NO. Role proof, external-caller compatibility,
true concurrency tests, live authorization and coordinated activation remain blockers.
Stage 6 is NOT complete or production-safe on this evidence alone.

## Concurrency verification follow-up — 2026-10-31

Base `5fc72cef94077e4bacd6c720bf3415a5e74fbb07`. **NO-GO for live rollout**:
a native independent-session test environment could not be initialized. The sandbox
maps only UID/GID 0; native PostgreSQL initdb rejects root, and user-namespace mapping
is prohibited. No server was started and no real lock-wait/isolation/concurrent
transaction evidence was produced. Single-session PGlite results are not substituted.

Fresh regressions preserved the baseline: 6 activation tests / full **160 Python
tests**, **44 single-session PGlite checks**, and **34 Chromium checks**, all passed.
No app or SQL source was changed; v2 remains absent/unactivated according to the
handoff's last reported state (not re-inspected here). No live Supabase connection,
metadata read, mutation, migration, role/grant change or deployment was performed.
The user's reported server-secret class and only-app usage are recorded as reports,
not proof of the runtime role or exhaustive external caller inventory.

See `database-concurrency-verification.md` for exact environment attempts/results,
independent-session barrier/lock-observer protocol and per-scenario pending status,
remaining identity/caller/PostgREST review, and the required next safe environment.
Keep the existing migration gates, default legacy RPC and rollout/rollback plan
unchanged. Final Stage 6 approval still requires the blocked concurrency tests and
all independent deployment prerequisites, followed by separate live authorization.
