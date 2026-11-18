# Response regeneration

Run [the additive migration](../migrations/20261109_ai_response_regeneration.sql) manually in the Supabase SQL Editor before local Feature 6 testing. Confirm PostgreSQL 15+ and verify that the Flask server uses the existing trusted, server-only Supabase `service_role` access (never share the key). Existing `users`, `conversations`, `messages` and model-attribution columns are prerequisites. Keep the existing completion RPC and do not run the review-only owner-checked migration for this feature. The migration adds a restricted table, invoker view, functions and guards; it does not rewrite any saved response. Without the migration, original history, sends, search and exports work as before, and regeneration is unavailable.

Each regeneration has an account-scoped UUID. The account and conversation locks are held only for short database operations. The user-message insert guard uses the conversation lock too. A completed reply can change its effective version only while it is the latest completed turn. The effective choice is then frozen implicitly by the next user insert; old-version arrows are preview-only. Original AI rows remain untouched. The effective read view preserves canonical message IDs and original turn dates, so search jumps and export date/group selection still refer to the same turns.

A timed-out or disconnected regeneration is unresolved. Check status before making another request. After **six minutes** (three 90-second model attempts plus 90 seconds of grace), an unresolved request can be superseded only after a status check and an explicit acknowledgment in that conversation. There is no automatic replay. An earlier provider call can still finish or consume quota. Superseded requests cannot add versions, change selection or release another request's claim. If a late result reports usage, the app records its model metadata without publishing its text. An unresolved chat cannot accept a new send or be deleted until its regeneration is resolved or superseded by a completed attempt.

Clean and Successful Only exports show the effective reply. Complete History labels all saved versions after the single original prompt. Dashboard ordinary turn counts, charts and CSV exclude regenerations; the separate dashboard panel and JSON usage report show recorded regeneration attempts and known tokens. Tokens not returned by Gemini, requests whose metadata could not be written, and deleted conversations are not counted as known usage.

Automated tests use a synthetic, lock-protected RPC fixture. They verify application behavior and failure recovery; they do not execute the migration or prove live Supabase/Gemini behavior.

## UI_12A — opt-in operation lifetime protocol (UNAPPLIED)

**MIGRATION UNAPPLIED. UI_12 STILL BLOCKED until activation and verification are
separately approved.** Gemini-only regeneration/edit restrictions remain in place.
Normal Send, New Chat receipts, providers/timeouts, copy UI and version UI are unchanged.

`migrations/20261118091255_regeneration_operation_lifetime_safety.sql` adds one
server-only, RLS-enabled `tarvx_regen_lifecycle` table and invoker RPCs for contract,
claim, step, status and finish. A row binds account/request UUID, random server
worker capability, saved route/key revisions, actual ordered model IDs and cap.
`response_regeneration.py` resolves these from the existing authoritative server
snapshot, never a browser-supplied cap/order. The worker capability/tickets are not
returned by the HTTP status response, exports or version history.

The new path is **disabled by default**. Only after owner-reviewed installation and
verification, the operator may privately set `TARVX_REGEN_LIFETIME_ENABLED=1` and
restart Flask. Enabling it without the contract fails closed before a claim/provider;
a failed step never downgrades to the legacy protocol. No environment file was edited.
With the gate off, the existing Gemini-only routes retain their legacy behavior.

### Lifecycle and bounded assumptions

- Claim remains atomic under account then conversation transaction advisory locks.
  The legacy reviewed owner/target/edit revision, replay-fence, one-unresolved-slot
  and explicit replacement predicates are reused, not replaced by optimistic code.
- At each attempt boundary, routing/key revisions are checked and an owner-scoped
  step atomically records an in-flight permit, unique ticket and next ordinal.
  Wrong worker/request/target, canceled, unknown, superseded, expired or over-cap
  operations cannot obtain a further permit. Each completed call must acknowledge
  the exact ticket before another provider can start. Uncertain/missing DB responses
  stop the loop. No SQL lock spans HTTP; no heartbeat/job or transport retry is added.
- Protected review windows have the existing six-minute floor: caps 1/3 retain at
  least 360 seconds; cap 6 gets at least 630 seconds. **These are not hard request
  duration limits or proof that remote work ended.** Slow urllib reads may overrun.
  Expiry yields unknown and blocks further permits; it never means saved/failed.
- A permit is treated as possibly in-flight from the instant SQL grants it, including
  the small grant-to-HTTP scheduling gap. Cancellation cannot physically stop an
  already-permitted call. After expiry plus an owner status check, a user may use
  the existing request-specific explicit retry/overlap-risk acknowledgment. This
  can overlap ONE previously permitted remote call, including a stalled worker
  waking after the acknowledgment; **it is not an exact non-overlap guarantee**.
  Without that explicit acknowledgment no automatic replacement occurs. The old
  worker cannot acquire its NEXT permit, publish a late answer or displace a newer
  claim. No claim is described as safe because its timer expired.
- Finish rechecks owner/request/worker/target, phase, expiry and terminal state,
  then uses reviewed late-finish/cancellation/version/usage logic. Unknown, ambiguous
  or in-flight results cannot become selectable versions. A conclusively returned
  canceled edit may terminate without publishing. Lost finish acknowledgment only
  retries idempotent finalization, never the provider. Truthful available usage is
  retained; absent usage is not invented.
- Existing rows/deadlines are not rewritten. Legacy claims retain their original
  explicit unknown-risk recovery. Old app entry points cannot replace/finish a new
  protected operation, and old status reads cannot make it retryable. This prevents
  an emergency app rollback from weakening new outstanding-operation protection.

### Installed-contract inspection and prerequisites

Read-only catalog inspection on `ai api playground` (`ikzlfycnvwqzzmotvxku`) confirmed
six-minute default, regeneration RLS, invoker claim/status/finish definitions and
service-role-only RPC execution. The migration pins normalized source fingerprints
for the three copied legacy bodies and stops on drift/reapplication. It does not
assume that a repository migration was installed.

**The installed catalog did NOT contain `tarvx_no_canceled_exchange_selection`.**
The prior `20261111_hide_canceled_edit_revisions.sql` prerequisite therefore needs
separate review/approval/installation verification before UI_12A activation. UI_12A
preflight intentionally stops without it; this task does not apply either file.
No user messages, credentials or operation rows were read during catalog inspection.

### Staged installation and verification — operator approval required

1. Review backup/recovery, the prior canceled-edit prerequisite, exact installed
   RPC bodies/ACLs, and this SQL file. Keep the new gate off. Test the plan below on
   an isolated disposable PostgreSQL database ONLY after separate write permission.
2. With separate approval, install the prerequisite if needed, then apply this one
   UI_12A transaction once. Do not replay old SQL or reset active rows. Preflight
   failure rolls back the entire file. No Flask startup migration exists.
3. Inspect catalogs: table columns/constraints/FK and RLS; function signatures and
   bodies; invoker flags; `search_path=pg_catalog`; grants. New RPCs and helper
   functions must be inaccessible to anon/authenticated/PUBLIC and callable only by
   the server role/owner. Verify prior active rows/deadlines unchanged.
4. Deploy compatible Python with the gate off first. After approval, set the gate
   privately, restart, verify the contract and Gemini-only regenerate/edit/cancel/
   status/version flows locally. Mixed-provider routing remains disabled for UI_12.
5. Rollback: turn off the gate or restore the prior app without dropping tables,
   functions or data, changing existing deadlines or releasing unresolved claims.
   New protected claims remain blocked to old app mutation/retry entry points.
   Prefer draining them with compatible workers/status first; retain a compatible
   resolver process if unresolved claims exist. Restoring compatible code is the
   recovery path for such claims, not manually deleting rows or shortening a timer.

Read-only catalog verification (after approved installation):

```sql
SELECT relrowsecurity,relacl FROM pg_class
WHERE oid='public.tarvx_regen_lifecycle'::regclass;
SELECT column_name,data_type FROM information_schema.columns
WHERE table_schema='public' AND table_name='tarvx_regen_lifecycle';
SELECT p.oid::regprocedure,p.prosecdef,p.proconfig,p.proacl,pg_get_functiondef(p.oid)
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND
 (p.proname LIKE 'tarvx_regen_lifetime_%' OR p.proname LIKE 'tarvx_regen_%_legacy_v1');
```

### Prepared isolated PostgreSQL race cases — NOT RUN, do not use live data

Use disposable synthetic owned users/chats and original linked prompt/answer pairs,
not production IDs. After separately approved prerequisite/migration installation,
use two independent sessions and a controlled third mock provider worker. The Python
RPC model tests do not validate SQL locks, ACLs, parser/runtime or MVCC behavior.

| Case | Session A / worker | Session B | Required result |
| --- | --- | --- | --- |
| Claim/claim | BEGIN; claim v1 operation; hold transaction | Claim another UUID for same user, including another chat | B waits; after A commit, B is busy; exactly one unresolved row |
| Permit/replacement | BEGIN; step begin with matching worker/model/ticket | Request replacement before deadline/check | B waits and is busy; no second dispatch |
| Expired permit | Obtain permit, pause before HTTP; pass protected window | Status then explicit acknowledged replacement | Unknown-risk path only; old next permit and publication rejected; no physical abort claim |
| Status/return | Hold returned-step transaction | Status at expiry | Serialized unknown/returned state; no false saved/failed or automatic replay |
| Cancel/return | Cancel owned edit during permit | Return/finish old worker | Original pair retained; no selected canceled revision; next permit rejected |
| Lost permit reply | Commit permit but drop acknowledgment | Worker attempts finish failed without HTTP | Slot remains unknown, not released as safely failed |
| Lost return/finish reply | Commit step/finish and drop acknowledgment | Repeat only finish with identical worker/UUID | No provider replay or duplicate version; saved finish idempotent |
| Legacy rollout | Leave legacy active/unknown row with original deadline | Install transaction; old/new status/claim | No retroactive shortening/unlock; old workers finish legacy rows normally |
| ACL/identity | Wrong owner/UUID/target/worker/ticket or anon/authenticated | Invoke worker/helper RPC | Missing/denied; no data/permit/selection mutation |

No database-writing tests or migrations were executed for this implementation.
Offline tests exercise logical races, caps 1/3/6, long calls, uncertainty, cancellation,
owner/identity and HTTP opt-in/missing-contract behavior. Real PostgreSQL concurrency,
installed activation, provider duration/cancellation and local acceptance remain
NOT RUN / NOT VERIFIED. This is authored and offline-tested code, not live deployment.


The `postgres_race_cases(uid,cid,aid)` generator in
`tests/test_regeneration_lifetime.py` prepares concrete two-session claim, permit,
early-replacement and wrong-ticket SQL for synthetic IDs. It only returns strings;
it has no connection/SQL execution path. After separate disposable-DB authorization,
seed a completed synthetic owned pair and generate the cases with those IDs. Hold
A's transaction while starting B, commit A, and assert B is busy; then execute the
permit/early-replacement/wrong-ticket cases and the additional schedules above.
Do not substitute live user IDs or run these writing RPCs during catalog verification.
