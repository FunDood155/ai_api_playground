# Five final regression corrections — 13 November 2026

Base: main `40804da409fc0db5be18790e8684b7ed9692cda1`.
Working branch: `feature/final_regression_fixes`. User Chrome acceptance is pending.

| Finding | Result |
| --- | --- |
| Sidebar navigation | A same-view conversation click stages the existing one-shot scroll bridge. It commits only on page departure, uses the account/view/selected target and 20-second lifetime, and clamps to the new list height. Refresh/back-forward do not replay it; search jumps retain precedence. Recent and Archived ordinary navigation cooperate with Pin/Archive redirects. |
| Final exchange deletion | One new manual RPC migration returns `conversation_deleted: true/false`. Only DB-confirmed true permits New Chat navigation. No second conversation-delete request or DOM emptiness decision is used. |
| Export links | Four download rows use consistent borders, padding, 44px minimum height, theme variables and keyboard focus. URLs, filters, disabled semantics and export content remain unchanged. |
| Cancellation status | Normal edit cancellation now uses only `Canceling edit…` and then authoritative-safe `Edit canceled.` with no buttons. Bounded read-only checks reconcile automatically; see the latest BUG-04 follow-up below. Exceptions remain persistent and actionable, and confirmed success expires after about 4 seconds. |
| Sparse latency | Sparse successful-duration observations use vertical marks at their original UTC calendar positions. Only recorded days get marks. The chart explains the missing-data context; continuous observations retain segmented trend lines. Nulls are never zeros or interpolated. Backend statistics are unchanged. |

## BUG-02 manual migration — MIGRATION NOT APPLIED

File: `migrations/20261113_delete_empty_conversation_after_exchange.sql`.
**Work has not executed this SQL anywhere or accessed the live database.**
The file replaces only `public.tarvx_regen_delete_exchange(uid bigint,cid bigint,pid bigint)`.
Its argument names/types and JSONB result type are unchanged. The success response
retains `state: deleted` and `answer_id`, adding a Boolean `conversation_deleted`.
Missing, ineligible and busy targets retain their existing failure behavior.

### Preconditions and transaction reasoning

- Existing Feature 6, linked edit/delete, cancellation and hidden-canceled-revision
  migrations must already be reviewed/applied. The script checks that the existing
  delete RPC and a validated messages-to-conversations foreign key are present.
  It does not install prerequisites, backfill records or alter foreign keys.
- Execution remains `SECURITY INVOKER` with `search_path=pg_catalog`. Existing
  server-only grants are preserved: PUBLIC/anon/authenticated cannot execute;
  service_role can. The trusted Flask caller supplies the session owner; SQL
  checks that owner again. No browser database privilege or RLS policy is added.
- The transaction must be READ COMMITTED. Other isolation settings raise before
  mutation, preventing a stale transaction snapshot from omitting a just-committed
  insert after a lock wait. Normal PostgREST configuration must be reviewed by
  the user; Work did not inspect the hosted configuration.
- The function first acquires `tarvx_regen_lock('chat',cid)`, then locks the owned
  conversation row, then the target prompt. This preserves the existing chat-first
  RPC ordering. The user-message BEFORE INSERT guard takes the same chat lock;
  completion RPCs also take it before updating/inserting the linked answer.
  Regeneration claim/finish/select/cancel paths share this lock. Deletion does not
  acquire the account lock after taking the chat lock, avoiding a new lock-order
  inversion against user-then-chat operation RPCs.
- Running/unknown operations and pending prompts reject deletion. Eligibility
  remains limited to verified completed linked pairs or trusted failed standalone
  prompts. After the eligible prompt and its FK-linked records are removed, the
  same transaction inspects **all physical `public.messages` rows**, regardless
  of role, status, metadata, frozen state or visibility. Any remaining row retains
  the conversation, including failed/unlinked/historical rows.
- A cooperating send that commits first is visible to the post-lock checks. A
  later send waits on the chat lock; if the parent is removed, its foreign key
  rejects insertion. The conversation row lock also conflicts with FK key-share
  protection for a direct writer. No new row can be orphaned by this transaction.
- Parent deletion retains the existing conversation-delete trigger. Linked reply,
  operation/revision FK cascades are unchanged, and the independent hashed replay
  fence table is not deleted. Any exception, including FK errors or a deadlock
  involving a separately initiated parent deletion, rolls back the whole RPC.
  Flask reports unavailable; the UI does not optimistically remove an uncertain
  result or auto-retry it. No claim of deadlock-free arbitrary external SQL is made.

These are source/contract findings and controlled mock tests, not independent
PostgreSQL sessions or live Supabase proof. Do not treat them as applied-schema
verification. Unreviewed custom triggers, constraints or writers on the hosted
project require review before application.

### Application, compatibility and rollback review

1. Review this new file and the existing function/trigger/FK definitions in the
   intended Supabase project; confirm prerequisites, privileges and isolation.
   Save the current function definition and take the project's normal backup.
2. Pause application writes and finish/review outstanding operations. Use the
   database owner's SQL Editor, review and run the **whole new file as one
   transaction** only when the user decides to apply it. Do not run historical
   migrations again or execute the function on real user chats as a smoke test.
3. Run the matching new application code and reload old browser tabs before
   re-enabling writes. Extra JSON fields are compatible with old callers, but an
   old frontend can still reload a deleted conversation and retain a typed draft
   in an inaccessible old slot. Avoid mixed old/new clients during rollout.
4. Use authorized disposable records for the local checks below. Verify the new
   Boolean response and actual stored rows, then review results before merge.

If the migration is absent, a successful old RPC response lacks the flag: the UI
removes only the confirmed exchange, keeps the conversation and displays a schema
preparation notice. It never follows with a separate parent-delete request.
Rollback requires restoring only the previously saved function definition and its
server-only grants, with writes paused. New code then safely handles the missing
flag again. Replacing the function does **not** restore already deleted records;
restoration from backup is a separate user decision, never an automatic action.

### Draft behavior after confirmed parent deletion

An empty composer opens New Chat normally. A typed composer draft is first saved
in its original account/tab slot, then carried to the empty New Chat slot only
when no other draft/uncertain recovery occupies it and the write can be verified.
If another New Chat draft exists, a record is unreadable, or storage fails, the
page keeps the current text visible, blocks sending to the deleted ID and tells
the user to copy the draft before opening New Chat. It does not overwrite either
draft. This explicit copy step in the conflict/storage edge case is intentional.
The pre-existing New Chat draft remains available through the sidebar New Chat.

## Automated checks

The full offline Python runner includes new contract checks for sole-pair and
sole-failed-prompt deletion, all kinds of physical neighbors, pending/unknown
protection, ownership, parent-deletion rollback, an insert-first race, a delete-first
late FK rejection and static migration/signature/privilege checks. The mock uses
an RLock to model RPC boundaries; it does not execute PL/pgSQL or prove real
transaction scheduling. Historical migration files were not changed.

Browser tests use loopback-only fake services and the existing Playwright harness.
The full installed Chromium was blocked by its Unix socket startup restriction;
a headless Chromium runtime ran the tests instead, with the pinned Markdown and
sanitizer assets. Runtime setup did not add repository dependencies. Existing
background image bytes could not be materialized through the text-only repository
connector; visual checks cover computed theme styles/layout, not full photographic
background fidelity. Those image entries remain unchanged in the remote base tree.
Native local Chrome, real provider behavior and live database concurrency remain
unverified. No existing user acceptance checklist is claimed to have passed.

## User-run local acceptance

After the SQL review/application decision and application restart/reload:

1. Scroll deep in Recent and Archived; switch chats, then refresh. Check scroll
   preservation on navigation, reset on refresh, search jumps and Pin/Archive.
2. Delete a sole verified pair and a sole eligible failed prompt using disposable
   data. Confirm the sidebar row and stored parent disappear after refresh. Delete
   a middle pair and confirm every later/legacy/failed row remains. Check owner
   isolation, pending/unknown refusal and already-deleted targets. Where possible,
   review two-tab send/delete ordering with Main Chat using disposable records.
3. Test a typed draft during final deletion, plus a separate existing New Chat
   draft and disabled browser storage. Confirm no silent replacement.
4. Open all four export choices in each theme on desktop/narrow layouts. Check
   keyboard/tap, invalid dates, selected export/preview, and unchanged file content.
5. Cancel an edit: while the provider slot is active the notice and Send guard
   must persist. After safe confirmation, the notice disappears in about 4 seconds.
   Failed status checks and recoverable drafts must remain actionable.
6. Review sparse, continuous, single-observation and empty latency charts; verify
   exact UTC date/value tooltips, token/request charts, and dashboard totals.

### Exact executed results

| Command | Actual result |
| --- | --- |
| `python tools/run_tests.py` | 229 passed, 0 failed |
| `node tests/browser/sidebar.cjs` | 14 passed, 0 failed, 0 skipped |
| `node tests/browser/exchanges.cjs` | 9 passed, 0 failed, 0 skipped |
| `node tests/browser/regeneration.cjs` | 12 passed, 0 failed, 0 skipped |
| `node tests/browser/dashboard_loading.cjs` | 18 passed, 0 failed, 0 skipped |
| `node tests/browser/smoke.cjs` | 7 passed, 0 failed, 0 skipped |
| `node tests/browser/final_regressions.cjs` | 12 passed, 0 failed, 0 skipped |

All **72** browser scenarios passed with no uncaught page JavaScript errors.
Syntax checks of the seven touched JavaScript files and three Python test/fixture
files passed; whitespace/diff checks passed. SQL was statically reviewed/tested,
**not executed or PL/pgSQL-compiled**. No live integration result is claimed.
Earlier diagnostic runs found a test fixture attempting to open a deleted chat,
a test assuming mouse focus must match `:focus-visible`, and a test trying to
click an intentionally hidden terminal status button. Those test assumptions were
corrected; strict assertions now exercise the actual intended states. The old-RPC
empty-chat test now requires the migration notice and retained ID instead of a
reload-created welcome screen. No recovery, ownership or cancellation test was
skipped or marked passing without execution.

### Changed paths

- `static/conversation_actions.js`
- `static/response_regeneration.js`
- `static/style.css`
- `static/dashboard.js`
- `static/dashboard.css`
- `migrations/20261113_delete_empty_conversation_after_exchange.sql` (new)
- `tests/exchange_fixture.py`
- `tests/test_exchange_edits.py`
- `tests/browser/server.py`
- `tests/browser/regeneration.cjs`
- `tests/browser/exchanges.cjs`
- `tests/browser/sidebar.cjs`
- `tests/browser/final_regressions.cjs` (new)
- `docs/final-regression-fixes.md` (new)


## BUG-04 follow-up — stable cancellation notification

Historical implementation and verification: superseded by the two-message follow-up below.

Starting feature HEAD: `1d326973b97b751689b4607508c9d2a1ce965483`.
The verification counts above belong to the initial five-fix commit; the results
below cover this focused follow-up. BUG-01/02/03/05, their source files, the SQL
migration, Python backend, provider behavior and database safeguards are unchanged.

| Verified phase | Main notification |
| --- | --- |
| Cancel requested, confirmation pending | `Canceling edit… Checking its status.` |
| Server confirmed discarded, generation slot still active | `Edit canceled. Waiting for the ongoing generation to finish.` — persistent |
| Server confirms discarded/restored and conversation is safe | `Edit canceled. Previous exchange unchanged.` — dismisses after approximately 4 seconds |
| Save won, generation already ended, cancellation unconfirmed, failed/unknown status or recoverable draft | Accurate existing warning and controls remain persistent; never classified as canceled success |

During cancellation-related refresh/focus/manual checks the main text stays in
its current phase. Check status alone reports `Checking…`, its accessible name
`Checking saved status`, disabled state and `aria-busy`. A verified new response
may advance the phase; failed status reads show an actionable error. Ordinary
regeneration/deletion notices retain their existing behavior. Explicit cancellation
warnings take precedence over generic generation text until a new operation or
recovery action supersedes them.

The existing Send/Retry gate, optimistic return to the previous exchange, saved
edit draft/cancellation markers and monotonic request revision remain unchanged.
Only server-confirmed discarded/restored results can qualify for the cancellation
success timer, and only without an active operation, pending check, editor,
recoverable draft, unknown-send state or blocked conversation. `saved_unchanged`
and `ended` are warning outcomes even when no active slot remains.

A per-success deadline prevents repeated checks from restarting the four-second
clock. If verification is pending at its deadline, the timer cannot hide the
important state; a later verified safe result may finish that dismissal. New
warnings/operations cancel the prior timer. Dismissed success keys prevent focus
checks replaying the old success; page departure clears the timer. No provider
termination, resend or extra database mutation is introduced.

### Follow-up verification — actually executed

- `python tools/run_tests.py`: **229 passed**, 0 failures.
- `node tests/browser/final_regressions.cjs`: **18 passed**, 0 failures/skips.
- `node tests/browser/exchanges.cjs`: **9 passed**, 0 failures/skips.
- `node tests/browser/regeneration.cjs`: **12 passed**, 0 failures/skips.
- `node tests/browser/sidebar.cjs`: **14 passed**, 0 failures/skips.
- `node tests/browser/dashboard_loading.cjs`: **18 passed**, 0 failures/skips.
- `node tests/browser/smoke.cjs`: **7 passed**, 0 failures/skips.
- `node --check` on the changed status script and both changed browser suites:
  passed. Whitespace/diff checks passed.

All **78** browser scenarios use headless Chromium with local synthetic services;
there were no uncaught page JavaScript errors. The new held-request test records
exactly the three intended visible phases through held preflight checks, manual
loading, a discarded-but-active provider, stale responses, repeated focus and
four-second dismissal. It checks narrow/touch layout, retained original history,
composer draft and zero edit replay. Another test loses the Cancel reply and then
blocks status reads, checks persistence beyond four seconds and after reload,
then explicitly reconciles without repeating the mutation. Four controlled
status-response fixtures verify persistent `saved_unchanged`, `ended`, unknown
and failed warnings; these presentation fixtures do not execute database SQL.
Existing lost-response, recovery-draft and Send/Retry regressions remain strict.
Old text assertions were updated for the approved stable phrases without relaxing
history, ownership, timing or request-count assertions.

Remaining limits: local Chrome and live Gemini/Supabase behavior are not verified
by these mocks. Existing background-image materialization limitations still apply
to the harness; no CSS/theme/background files changed. No SQL was modified or
executed; the prior migration's separate manual review/application remains outside
this follow-up. No merge is performed or implied.

### Short Chrome acceptance

1. Save & Resend, then Cancel: the previous exchange returns immediately; the
   canceling phrase stays stable while confirmation is pending.
2. Use Check status/focus while generation is active: only button loading changes;
   the persistent waiting warning and same-conversation Send/Retry guard remain.
3. Once safe cancellation is confirmed, verify the short success disappears in
   about four seconds and does not return on repeated focus/checks; reload and
   confirm the canceled revision stays absent.
4. Interrupt the Cancel/status response and reload: retain the draft and actionable
   warning, with no automatic resend. A save-won/already-ended warning must persist.

## BUG-04 final follow-up — two-message cancellation

Starting feature HEAD: `077a845b246e28fe9fe565a4cc6d43a06f7339af`.
This replaces the normal three-phase presentation above. Earlier results remain
historical evidence; they are not claims about the revised wording.

- From Cancel click through routine reconciliation and a discarded-but-still-held
  provider slot, the normal notice is only `Canceling edit…`, with no buttons.
  The previous confirmed exchange returns immediately, without declaring success.
- Only an authoritative discarded/restored result, terminal request state, no active
  account operation/pending send and cleared existing safety guards permit
  `Edit canceled.`. It has no buttons and disappears after about four seconds.
  The existing deadline and dismissed-result tracking prevent focus replay and
  timer resets. It does not claim Gemini termination or quota/billing cancellation.
- Missing/unknown/failed status, network errors, exhausted checks and
  `saved_unchanged`/`ended` retain truthful persistent warnings and the appropriate
  existing recovery controls. Normal Send/Retry cannot bypass an unresolved
  cancellation. Separate regeneration/deletion presentation remains intact.

### Automatic read-only reconciliation

The status endpoint remains authoritative. A cancellation watch, scoped to the
existing account/conversation tab-storage prefix and request ID, survives reload.
Normal checks are three seconds apart after completion. Read failures back off
to six, twelve and at most fifteen seconds. After thirty automatic checks, polling
stops and an exception notice offers refresh/status recovery; focus, visibility,
online or explicit exceptional Check status can resume a new bounded budget.
There is no automatic Cancel, Save, Retry, regeneration or Gemini mutation.

Refresh callers coalesce and serialize; even cancellation preflight GETs share
the read lock. Revision/request-ID checks reject stale responses. Hidden tabs
pause scheduling, page departure clears timers and aborts the read-only request,
and restored pages resume checks. Safely settled watches are removed and polling
stops. HTTP failures cannot downgrade an unresolved watch into the legacy
unavailable-schema fallback. Other conversations retain their existing server
and account-slot rules; the local cancellation guard belongs to this conversation.
If tab storage is unavailable, in-page protection and authoritative active-slot
reconciliation remain, but durable recovery across a reload cannot be guaranteed.

### Latest verification — actually executed

| Command | Actual result |
| --- | --- |
| `python tools/run_tests.py` | 229 passed, 0 failed |
| `node tests/browser/final_regressions.cjs` | 19 passed, 0 failed, 0 skipped |
| `node tests/browser/exchanges.cjs` | 9 passed, 0 failed, 0 skipped |
| `node tests/browser/regeneration.cjs` | 12 passed, 0 failed, 0 skipped |
| `node tests/browser/sidebar.cjs` | 14 passed, 0 failed, 0 skipped |
| `node tests/browser/dashboard_loading.cjs` | 18 passed, 0 failed, 0 skipped |
| `node tests/browser/smoke.cjs` | 7 passed, 0 failed, 0 skipped |

All **79** browser scenarios passed with local synthetic services and headless
Chromium, with no uncaught page JavaScript errors. Syntax checks passed for the
status script and both changed browser suites; whitespace/diff checks passed.
The held-request regression captures exactly the two normal messages, checks
automatic cadence, one GET in flight, no duplicate Cancel/Save, hidden-tab pause,
automatic success/dismissal and polling stop. A clock-controlled regression
exhausts the check budget, verifies Send stays blocked and drafts remain, and
resumes read-only checks on focus. Lost Cancel replies, status outages/reload,
exception recovery, non-success outcomes, retained version history and
cross-conversation Send/Retry regressions remain strict. No tests were skipped
or changed to accept duplicate requests or false success.

Changed paths in this follow-up only: `static/response_regeneration.js`,
`tests/browser/exchanges.cjs`, `tests/browser/final_regressions.cjs` and this doc.
BUG-01/02/03/05 source, Python/backend, CSS/themes, dependencies and all SQL
migrations are unchanged. No database access/migration execution or merge occurred.
The earlier background-image materialization limitation still applies. Automated
tests do not establish live Gemini/Supabase behavior or native local Chrome
acceptance. A held or unreachable provider may leave cancellation pending until
authoritative status becomes available; there is deliberately no timed unlock.

### Focused local Chrome acceptance

Save & Resend an edit, then Cancel: confirm the editor closes immediately and
the original exchange/draft remain. While generation is held, see only
`Canceling edit…`, no status buttons and blocked same-chat Send/Retry; switch
away/back to exercise resumed checks. Without clicking anything, authoritative
completion must show `Edit canceled.` once, enable Send when safe and dismiss
after about four seconds. Reload to confirm the canceled revision is absent.
Repeat with a temporary offline interruption: retain the draft, blocked Send and
an actionable exception, then reconnect/focus to reconcile without replay.
