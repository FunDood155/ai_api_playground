# Response regeneration

Run [the additive migration](../migrations/20261109_ai_response_regeneration.sql) manually in the Supabase SQL Editor before local Feature 6 testing. Confirm PostgreSQL 15+ and verify that the Flask server uses the existing trusted, server-only Supabase `service_role` access (never share the key). Existing `users`, `conversations`, `messages` and model-attribution columns are prerequisites. Keep the existing completion RPC and do not run the review-only owner-checked migration for this feature. The migration adds a restricted table, invoker view, functions and guards; it does not rewrite any saved response. Without the migration, original history, sends, search and exports work as before, and regeneration is unavailable.

Each regeneration has an account-scoped UUID. The account and conversation locks are held only for short database operations. The user-message insert guard uses the conversation lock too. A completed reply can change its effective version only while it is the latest completed turn. The effective choice is then frozen implicitly by the next user insert; old-version arrows are preview-only. Original AI rows remain untouched. The effective read view preserves canonical message IDs and original turn dates, so search jumps and export date/group selection still refer to the same turns.

A timed-out or disconnected regeneration is unresolved. Check status before making another request. Under the legacy protocol the review window is six minutes; the activated lifetime protocol below protects six-attempt operations for at least 630 seconds. An unresolved request can be superseded only after its server-authoritative review window, a status check and an explicit acknowledgment in that conversation. There is no automatic replay. An earlier provider call can still finish or consume quota. Superseded requests cannot add versions, change selection or release another request's claim. If a late result reports usage, the app records its model metadata without publishing its text. An unresolved chat cannot accept a new send or be deleted until its regeneration is resolved or superseded by a completed attempt.

Clean and Successful Only exports show the effective reply. Complete History labels all saved versions after the single original prompt. Dashboard ordinary turn counts, charts and CSV exclude regenerations; the separate dashboard panel and JSON usage report show recorded regeneration attempts and known tokens. Tokens not returned by a provider, requests whose metadata could not be written, and deleted conversations are not counted as known usage.

Automated tests use a synthetic, lock-protected RPC fixture. They verify application behavior and failure recovery; they do not execute the migration or prove live Supabase/Gemini behavior.

## UI_12A — opt-in operation lifetime protocol

**Database installation completed under separate explicit approval on 18 November 2026.**
The canceled-edit prerequisite and lifetime migration were applied to
`ai api playground` (`ikzlfycnvwqzzmotvxku`), as migration-history versions
`20261118171941` and `20261118172003`. RLS, restricted RPC execution, invoker/search-path
settings and rollback-only synthetic lifecycle checks passed. Two-session concurrency
is **NOT RUN**: the SQL connector serialized the attempted sessions. Real provider and
local browser acceptance remain separate. This does not activate a local Flask process.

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
With the gate off, only legacy Gemini-only plans with at most three attempts (or Off) remain available. Multi-provider and six-attempt regeneration/edit fail closed. The status response advertises the responding lifetime protocol; the browser does not infer activation from a migration file.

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

The prerequisite `tarvx_no_canceled_exchange_selection` was initially absent. After
approval, `20261111_hide_canceled_edit_revisions.sql` was applied first and its CHECK
constraint and restricted cancel/select RPCs were verified. The lifetime migration's
installed-source fingerprints matched. No existing messages or secrets were read.
Synthetic test records were confined to a transaction that was rolled back.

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
   privately, restart, verify the contract and regenerate/edit/cancel/status/version
   flows locally for all saved routing modes and providers. Do not replay either migration.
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

The separately authorized activation executed both exact migrations once. A rollback-only
PostgreSQL test exercised 1/3/6 windows, owner/request/ticket identity, duplicate claims,
account-slot protection, finalization, unknown recovery, supersession, cancellation and
late-result fencing. It did not delete existing data. Actual two-session SQL concurrency,
real provider duration/cancellation and local browser acceptance remain NOT RUN /
NOT VERIFIED. Offline lock-model tests supplement, but do not replace, those checks.


The `postgres_race_cases(uid,cid,aid)` generator in
`tests/test_regeneration_lifetime.py` prepares concrete two-session claim, permit,
early-replacement and wrong-ticket SQL for synthetic IDs. It only returns strings;
it has no connection/SQL execution path. After separate disposable-DB authorization,
seed a completed synthetic owned pair and generate the cases with those IDs. Hold
A's transaction while starting B, commit A, and assert B is busy; then execute the
permit/early-replacement/wrong-ticket cases and the additional schedules above.
Do not substitute live user IDs or run these writing RPCs during catalog verification.


## UI_12 — saved global routing and Copy feedback

Regenerate Response and Edit → Save & Resend resolve the **current successfully saved**
account route, independently of the original responding model. Automatic uses only
eligible non-Gemini models; Custom follows the saved primary/backups; Off makes one
attempt. The saved 3/6 cap, exact recipient acknowledgment and route/key revisions are
checked. Unknown outcomes, refusals and unsafe errors never advance to a backup.
Each permitted attempt rebuilds owned effective completed history **before the canonical
target prompt**, using user/model roles for Gemini and user/assistant for Groq/OpenRouter.
The selected edited prompt (or new edited text) is sent once. Historical attribution,
versions, exports, dashboard accounting and auxiliary title policy are preserved.

Only scoped Chat/Project Memory is refreshed under the existing workspace checks.
Regeneration/edit do **not** reattach an earlier one-send Dropbox file, consume a pending
composer attachment or authorize a new file recipient. Submitted file-grant fields are
rejected before a claim. A pending composer attachment blocks Regenerate/Save & Resend
with explicit guidance and remains untouched for its manual Send. When a file is needed
again, use a new manual send with fresh
file selection and consent; this release does not offer file attachment inside editing.

User, complete-response and code Copy share one last-success marker. A different
successful TARVX Copy moves it; a failed copy does not erase another successful marker.
Clipboard writes are serialized. A removed/changed response, prompt or revision invalidates
stale feedback, including asynchronous writes whose source changed while pending.
Code Copy is icon-only with native `Copy code` tooltip, accessible label and touch target.
This indicates the last in-app copy only; external clipboard changes are not monitored.

Local activation: privately set `TARVX_REGEN_LIFETIME_ENABLED=1`, restart Flask, verify
status reports `lifetime_protocol: 1`, then test Automatic 3/6, mixed Custom, each provider
in Off, edit/cancel/recovery, selected versions and persistent Copy. No environment file
was read or edited by Work. No new migration is part of UI_12.


### UI_12 verification in Work

- `python tools/run_tests.py`: **603 passed**, network denied, synthetic provider/database
  services only. This includes global routing, API keys, exchange/history, lifetime,
  workspace, Read Aloud, exports, dashboard, authentication and recovery regressions.
- `node tests/browser/copy_feedback.cjs`: production Copy controller passes against a DOM
  double (persistence, fidelity, failures, serialized writes, version/content/removal races).
  This is a controller test, not a real browser or system clipboard test.
- `node --check` for the changed JavaScript and browser suites and Python compilation pass.
- Playwright `mixed_fallback.cjs`, `regeneration.cjs`, `exchanges.cjs`,
  `message_appearance.cjs`, `read_aloud.cjs`, `workspaces.cjs`: **NOT RUN** because
  the installed Chromium cannot launch in this runtime. Seven-theme, desktop/mobile,
  keyboard and touch verification remains local acceptance work.
- Both live migration installations and catalog checks passed. Synthetic PostgreSQL
  lifecycle/cancel/supersession checks passed and rolled back. Real simultaneous
  two-session races remain **NOT RUN** because the connector serialized the probes.
- Real provider requests and local Flask activation were not performed. No new
  migration, dependency, environment change or existing-user data cleanup was introduced.
