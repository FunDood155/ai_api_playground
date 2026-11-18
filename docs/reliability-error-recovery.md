# Phase 3 — reliability and error recovery

Historical Phase 3 implementation and verification record. For current test
commands and acceptance, see the [testing guide](testing-infrastructure.md).

Base main: d1b51e1bb60361d05841a0ed40d5f471247801cb.
New branch: feature/reliability_error_recovery. No live DB/provider testing,
migration, activation, dependency update or deployment is part of this change.
Default AI_COMPLETION_RPC remains the legacy complete_ai_prompt_with_model.

## Checkpoint A — audit matrix

| Path | Existing safeguard | Confirmed gap / severity | Change or deferral |
| --- | --- | --- | --- |
| Gemini fallback | At most 3 distinct attempts, SDK retry disabled; no fallback on 400/401/403, no-text or transport exceptions | No new defect found in fallback policy | Retained; existing model tests run |
| Provider timeout after pending insert | Exception returned safely | Medium: generic cleanup called a possibly executed remote request failed | Keep pending, return unknown; never rerun provider |
| Completion response lost after commit | Atomic RPC protects its transaction | Medium: exception cleanup could mislabel uncertain execution and UI offered retry | Preserve DB status; unknown outcome; no retry/downgrade |
| Known model exhaustion / rejected output | Scoped best-effort failed-state update | Medium: caller could not distinguish failed cleanup from confirmed failed state | Cleanup returns a boolean; allow Retry only after confirmed failed update |
| Browser fetch/non-JSON failure | finally restores controls; local submit guard | Medium: generic try-again message could invite duplicate remote processing | Unknown-outcome notice and explicit history-review gate; no automatic resend |
| First-message create/insert interruption | Generic safe server errors, owner-scoped insert | Actual result can be unknown even when no ID was returned | Preserve draft, do not fabricate ID; review sidebar after refresh |
| Duplicate clicks / other tab | Local isRequestInProgress and existing pending-message DB conflict | No cross-worker exactly-once guarantee | Retain guard/conflict; browser double-submit test; no new guarantee |
| Orphan pending after restart/crash | Saved pending status; no Retry on pending | Age does not prove inactivity | Leave records untouched; show pending uncertainty and separate-chat link |
| Lost auth/CSRF / foreign/deleted IDs | Server 401/403/404 and ownership checks | No new ownership defect found | Keep safe rejection, draft, no synthetic failed-row Retry |
| Draft/reload | Composer retained text until success | Medium: reload could lose unsaved/uncertain draft | Tab/account-bound sessionStorage draft and submitted text; no auto-submit |

## Checkpoints B/C — behavior

`app.py` now explicitly returns saved success, confirmed failed/retry-allowed
model failure, or unknown/retry-disallowed post-insert outcomes. Exceptions during
RPC completion never trigger failed-state cleanup. Unexpected provider exceptions
are also conservative: they may have executed remotely, so pending stays pending.
Permission loss before completion still returns safe missing-conversation status;
permission-like completion exceptions are treated as unknown. A false RPC result
retains request_expired/409 but asks for history review rather than blind resend.

`fail_owned_prompt` keeps its ID/conversation/role/pending predicates and fresh owner
check. It returns true only when an updated row was returned. Failure, zero updated
rows or unknown cleanup result cannot grant Retry. Logs remain fixed categories;
no prompt, reply, credentials or raw exception bodies are added.

The browser validates saved-success shape; network errors, invalid response bodies
and uncertain server outcomes show a history-refresh and review-acknowledgment flow.
Send/Retry are gated until explicit acknowledgment; acknowledgment itself sends no
request. Controls/loading always finish via finally. Known failed saved messages
retain Retry. Draft and submitted text survive reload in per-account tab storage;
submitted text is available in a collapsed detail, not interpreted as HTML. A newly
created ID is adopted only from the authenticated server response, never fabricated.
New text typed while a request runs is retained after success rather than cleared.
Logout clears this account's recovery draft. Storage denial/malformed entries must
not break normal sending; no server-side or cross-tab draft store was added.

The tab holds one current draft per account; navigating among conversations only
restores it for its matching conversation ID. This is not a multi-conversation draft
manager. Closing/clearing a tab or disabled/full storage can lose local drafts.

## Controlled recovery and deliberate deferrals

Refresh saved history (and sidebar for an interrupted new chat) before deciding to
send again. If pending persists, do not assume it has failed: the current schema has
no request lease, worker heartbeat or idempotency token proving inactivity. Leave
that record alone, wait/review, or start a separate chat manually. No timer marks
active requests failed, no records are deleted, and no automatic replay is added.

A user can explicitly acknowledge history and manually submit; the app cannot prove
exactly-once processing across tabs/workers or prevent a deliberate duplicate. A
safe automatic stale-pending expiry/recovery flow would require separately approved
lease/idempotency/transactional changes. The prepared Stage 6 migration and native
multi-session concurrency blocker remain deferred and unactivated.

## Historical checkpoint D — acceptance and scope

Automated services are fake; real Supabase/Gemini and local user acceptance remain
pending. Existing authorization, auth/CSRF, model/fallback, message metadata, titles,
search/jump/copy, rename/delete, exports, Dashboard/Profile/themes are retained.

Local acceptance: send/reload a normal chat; try a known model rejection and Retry;
interrupt network after Send and confirm no automatic resend; refresh and review
history before acknowledging. Check first-message uncertainty against the sidebar,
try two tabs for the existing request-in-progress response, and verify long/narrow
chat controls, exports and account switching. Do not modify production rows to
simulate crashes. Never run unapplied database migrations to test this phase.

### Executed verification

- `python -m unittest discover -s tests -p test_reliability.py -v`: 8 passed.
- `python -m unittest discover -s tests -v`: 168 passed (160 existing + 8 new).
- `python -m py_compile app.py model_fallback.py security_controls.py`: passed.
- Existing Chromium regression: 34 passed, zero page errors; chat, model/fallback,
  title, retry, copy, rename/delete, search/jump, selected exports, Profile and logout.
- Focused recovery Chromium: 38 passed, zero page errors, at 390px width. Includes
  network loss, HTML/non-JSON response, explicit unknown outcome, request-in-progress,
  confirmed failed Retry, double submit, refresh/draft restoration and review gate,
  no automatic replay, normal saved success, new draft typed during a request and
  retained pending-state separate-chat link. Narrow recovery notices did not widen
  the page. Storage availability remains browser-dependent; disabled storage is
  handled defensively but was not separately browser-tested.
- The two existing tests expecting generic post-prompt failure were updated to
  expect unknown/503 and preserved pending state. These are intentional contract
  changes, not unrelated test weakening. Existing pending predicates already
  protected completed rows; the principal previous gap was misleading failure/
  retry semantics after an uncertain completion, not unconditional overwriting of
  completed rows.

All backend/browser services were offline fakes. Real service behavior, actual
multi-worker/two-tab database conflict scheduling, crash/restart recovery and native
PostgreSQL concurrency are NOT verified by these checks. No live database operation
was performed. Stale pending cleanup, database idempotency/leases and Stage 6 rollout
remain deliberately deferred. No existing records or migration files were changed.

## Historical correction — interrupted first New Chat: Start fresh (2026-11-13)

The minimal recovery correction below supersedes this section's empty-ID notice
and refresh/review controls. Its Start fresh safety behavior is retained.
This historical section superseded only the empty-ID New Chat abandonment UX; the preceding
checkpoint results remain historical evidence. Ordinary unsent drafts continue
surviving same-tab navigation/reload. A failed network fetch, HTML/non-JSON result
or explicit unknown outcome still preserves the submitted text and locks sending
until the existing refresh/review flow or an explicit abandonment decision.

The interrupted New Chat notice now offers **Start fresh**, also available at the
verified review step. Its existing TARVX confirmation explains that the earlier
request may have reached the server: abandonment does not delete a conversation,
stop Gemini, or undo usage. Cancel leaves the composer and recovery record intact.
Confirmation clears only this account/tab's empty-ID (`new`) draft/recovery slot
and a legacy record belonging to that same empty ID, then replaces the recovery
page with an empty New Chat. Other conversations' drafts and all server records
are retained. There is no automatic resend, server cancellation or server write.

The action is hidden during an active send or recovery refresh. A supplied real
conversation ID binds recovery to that conversation, even without the optional
new-conversation flag; that owner-scoped workflow has no Start fresh action.
Confirmed failures retain normal Retry behavior. Closing a confirmation after the
draft changes or after leaving its document cannot discard the newer draft.
Departed New Chat documents cannot persist a late callback over a subsequently
abandoned slot. Restoring such a cached document reloads current tab storage.

Storage failure is deliberately conservative: if removal throws, is silently
ignored or cannot be verified, recovery and the text stay visible with an inline
message. The existing unsaved-draft navigation warning remains available if
storage cannot retain the recovery. The action does not claim that local state
was discarded when it cannot ensure that across reload. As before, storage-denied
browsers cannot guarantee draft persistence after an explicitly accepted leave.

No API, Gemini behavior, model/fallback policy, database lock, migration, edit
cancellation guard, theme palette or stylesheet was changed. Local Chrome with
actual services still requires user acceptance before merge; provider work and
usage from the original interrupted request may continue.

### Executed verification for this correction

- `python tools/run_tests.py`: **223 passed**, no failures.
- `node tests/browser/new_chat.cjs`: **35 passed**, no failures or skips.
  Includes seven focused scenarios for network/HTML/unknown first sends,
  Cancel/Confirm, other drafts, matching legacy cleanup, throwing/no-op/unavailable
  storage, stale confirmations, refresh races, late first-send callbacks, known
  conversation IDs and confirmed failure Retry. Existing unsent-draft, first-send,
  theme/layout and Help/About checks remain strict.
- `node tests/browser/smoke.cjs`: **7 passed**, no failures or skips; existing-chat
  recovery explicitly asserts that Start fresh is not visible.
- `node tests/browser/exchanges.cjs`: **9 passed**, no failures or skips, including
  the completed immediate cancellation and same-conversation Send/Retry guard.
- `node --check` on the changed chat script and both changed browser suites:
  passed. Whitespace/diff checks passed.

All 51 browser scenarios used existing Playwright/Chromium and pinned local
assets with synthetic offline services; no uncaught page JavaScript errors were
observed. Cached-document lifecycle events were simulated for the stale callback
checks; this does not establish every native Chrome back/forward-cache behavior.
No live Gemini/Supabase call or migration was made. User-run local Chrome
acceptance, including real connectivity interruptions and browser navigation,
remains pending. Starting fresh cannot stop or undo an earlier provider request.


## Current correction — minimal interrupted New Chat recovery (2026-11-13)

For interrupted/unknown first sends with no server-confirmed conversation ID,
the recovery notice now contains exactly:

**Message interrupted**

Your message may have been saved. Check Recent conversations before sending it again.

**Start fresh**

There is no Refresh chat, Try again, Close, Check Recent button, submitted-text
expander or secondary review hint for this state. This remains true after reload
and when an old local recovery record contains a server-echoed review token.
Submitted text and newer composer text remain in account/tab-scoped draft storage
until explicitly abandoned; ordinary unsent drafts still survive navigation and
reload. Enter, keyboard submission, requestSubmit, stale enabled Send and Retry
controls cannot submit while uncertainty is active. No saved-chat matching or
new server API was added.

The existing Start fresh confirmation and verified cleanup are unchanged: Cancel
keeps the state; confirmation clears only the abandoned empty-ID slot and its
matching legacy record, then opens an empty New Chat. Cleanup denial or failure
keeps the text/recovery visible. It cannot delete a saved conversation, stop
Gemini or undo usage. Review Recent manually; opening a saved conversation works
normally, and that server record survives local abandonment. An already supplied
conversation ID continues using the existing owner-scoped refresh/review flow.
Confirmed failure Retry and the edit-cancellation Send/Retry guard are unchanged.

### Verified automated results

On 2026-11-13, based on merged main `9261c6243ff53a05c1a9c48bd5ea62564bbe0fab`
(which contains `bd1bb912201ee28203da81a35bef63a67883e68e`):

- `python tools/run_tests.py`: **223 passed**, no failures.
- `node tests/browser/new_chat.cjs`: **36 passed**, no failures or skips.
- `node tests/browser/smoke.cjs`: **7 passed**, no failures or skips.
- `node tests/browser/exchanges.cjs`: **9 passed**, no failures or skips.
- `node --check static/chat_page.js` and
  `node --check tests/browser/new_chat.cjs`: passed.

The 52 browser scenarios use existing Playwright/Chromium, pinned local assets
and synthetic offline services, with no uncaught page JavaScript errors. Focused
assertions cover exact copy and one action, network/HTML/unknown outcomes, old
review tokens, blocked resubmission, Cancel/Confirm, other drafts, storage failure,
known conversation recovery and confirmed failure Retry. A new case lets the
fake backend save the first conversation while holding its POST reply, reloads
the browser during that send, opens the saved chat from Recent, then abandons
local recovery: exactly one POST reaches the fake backend, and the saved messages
remain unchanged. Existing late-callback, cached-document lifecycle, narrow/touch,
keyboard, seven-theme layout and edit-cancellation guard checks also pass.

These are mocked service checks, not live Gemini/Supabase verification. Native
Chrome acceptance, including real connectivity interruptions and browser cache
behavior, remains pending. No backend, SQL, migration, dependency, stylesheet,
matching endpoint or provider behavior was changed. The original interrupted
provider request may still complete and use quota; Start fresh is local only.

## UI_09 — first New Chat receipts and draft provenance

This section supersedes the older advice to search Recent manually. A pristine
starter-card insertion is ephemeral: leaving/reloading New Chat does not save it.
Any subsequent input event marks it authored, even if its final text is identical
to a starter. Clicking another card preserves Replace draft confirmation for an
authored draft. Submitting any starter protects the submitted payload immediately.
Other tools continue to create authored drafts. Nothing sends merely on card click.

Before a first-send POST, the browser creates a secure UUIDv4 and verifies a
sessionStorage write/readback containing the submitted text and receipt. Storage
or secure-crypto failure blocks that first send with an actionable notice; it does
not claim a protected draft or call a provider. Existing account/tab draft keys
are unchanged. Pending/unknown records override pristine-template handling.

An interrupted first send shows Message interrupted once for approximately five
seconds, then keeps a compact status and Start fresh. **Five seconds changes only
presentation: Send/Retry/Auto Repeat remain blocked while the outcome is unknown.**
The displayed notification state is retained with the receipt; reload does not
replay the large alert. Start fresh retains its explicit confirmation and verified
local-storage removal. It cannot stop remote work, undo usage, or delete a chat.
Legacy unknown records without receipts stay locked and cannot be guessed/matched.
Existing-conversation refresh and review gates remain unchanged.

`GET /chat/new-request-status?request_id=<UUIDv4>` is authenticated, private/no-store,
and strictly read-only. Ownership comes only from the session. It returns no prompt,
response, title, credential or file contents. Invalid, missing and foreign IDs do
not disclose existence. Status errors/partial records remain unknown. The original
prompt must be explicitly bound to that receipt before a provider call; completion
requires that exact owned prompt marked completed AND one nonempty stored linked AI
answer. Later prompts, titles, matching text or timestamps cannot establish success.
Ownership/receipt metadata is rechecked after the message reads. Missing linked
completion schema (`reply_to_message_id`) cannot produce a saved result.

Checks run only in the foreground, at most seven per window, over at most about
58 seconds including four-second request timeouts. Exhaustion leaves a stable
locked status. Foreground return/reload can start another bounded read-only window.
Page departure, logout and abandonment abort/retire checks; epochs and the current
local receipt reject stale callbacks. No check retries generation, closes pending
messages, advances fallback or writes analytics. Replaying an existing receipt is
rejected before generation; concurrent creation is stopped by the unique index.
Lost creation/prompt-binding acknowledgements are unknown and are never blindly
retried. Legacy clients without receipts retain their conservative behavior.

Verified success auto-opens the exact saved conversation only when no newer edits,
external-tool draft, existing destination draft or open dialog would be lost, and
local recovery removal is confirmed. Otherwise the newer draft remains in New Chat
with an **Open saved conversation** link, retained across reload. If storage cannot
be safely rewritten, recovery stays locked and the verified link remains available.
Verified failure links to its exact failed prompt for the existing explicit Retry
flow; it never resends or silently unlocks. Archived destinations retain their view.

### Migration review and activation — UNAPPLIED

`migrations/20261118004500_new_chat_request_receipt.sql` is a **new, unapplied** manual
migration. Work has not queried or modified live Supabase. It adds two nullable
conversation fields and one owner-scoped partial unique index, plus a narrow check.
The extra prompt-ID field is necessary to prove which pending prompt belongs to the
original request if creation/prompt insertion is partial or another send interleaves.
No foreign-key/cascade changes are added: deleting the original prompt makes status
unknown. No permissions, RLS, previous migrations, existing records or completion
RPCs are changed. The MODEL_01 migration must not be replayed.

After separate approval, apply this exact file once as a transaction (including its
unique index), then confirm the following **read-only** checks locally/operator-side:

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'conversations'
  AND column_name IN ('new_chat_request_id', 'new_chat_request_prompt_id');
SELECT indexdef FROM pg_indexes
WHERE schemaname = 'public' AND indexname = 'tarvx_new_chat_request_owner_unique';
SELECT pg_get_constraintdef(oid) FROM pg_constraint
WHERE conrelid = 'public.conversations'::regclass
  AND conname = 'tarvx_new_chat_request_prompt_check';
```

Require UUID/bigint nullable columns, the unique `(user_id,new_chat_request_id)`
index with its non-null predicate and the supplied check; do not partially activate
by applying columns alone. Confirm the existing linked AI-completion schema is
installed. Before activation the new frontend's first sends fail closed with a
setup message and the draft retained; no conversation/provider call is started.
Existing-chat sending is unaffected. Restart/reload the local application after
schema readiness; the file is not executed at Flask startup.

Local acceptance still required: four untouched vs edited/identical starter drafts;
interrupted first send after server persistence (one POST, one conversation), five
second notice with Send still locked, successful automatic opening and newer-draft
link, Start fresh with a late callback, pending/failure/legacy records, denied/no-op
storage, ownership isolation, archived destinations, global 3/6/Off, Dropbox consent,
Retry/regeneration/Auto Repeat and seven themes at 320/390/1366/1648 widths. Offline
mocks do not prove live PostgreSQL constraints, Supabase acknowledgement behavior,
real provider persistence or browser acceptance.

## MODEL_03 — existing-conversation review correction (PARTIAL)

This section supersedes the older existing-chat Refresh → Check your message →
Try again/Close behavior. A fresh authenticated history GET is proof of a current
owned page, **not proof of which exchange belongs to an interrupted request**.
The short Connection interrupted notice offers Close notice and Refresh chat.
Close removes the whole warning. A verified refresh saves the same visual dismissal
before navigation, so ordinary reloads keep it dismissed in that tab. A small composer
status explains the Send/Retry lock. Dismissal is stored with the unresolved
account-and-conversation record and both draft snapshots. It cannot resolve the
request or enable Send, Retry or Auto Repeat. A new interrupted submission starts
with a fresh notice. If browser storage is unavailable, Close still hides the
notice in the current document, but dismissal may not survive reload. Refresh
stays on the current page if it cannot save the unresolved state and dismissal.
Known, acknowledged failures retain their backend-authorized Retry flow.

History refresh remains explicitly user-triggered, read-only, owner/page-token
checked, abortable and bounded to eight seconds. Missing/foreign/tampered pages,
timeouts and login walls do not establish delivery. Late GET or generation
acknowledgements after logout/departure/conversation change cannot overwrite the
newer local record or navigate back. A cached departed existing recovery document
reloads current tab storage instead of restoring its stale in-memory state.
There is no automatic generation retry, provider cancellation, content matching,
time/title/DOM matching or new existing-chat polling endpoint.

### Why complete automatic recovery is not implemented

Source inspection confirmed that normal existing-chat POSTs do not carry a durable
client request ID. Their pending `messages.id` is generated after dispatch, and the
unknown-outcome response does not provide an original prompt ID to this client.
If the successful acknowledgement is completely lost, the browser has no reliable
binding to that ID. `chatRequestSerial` is in-memory only; a conversation ID or
fresh-page echo token cannot identify one request among its messages. A successful
response does contain a prompt ID, but the current client already handles that as
saved; it does not solve the completely lost acknowledgement case.

The MODEL_03 handoff reports existing `messages.id/status/reply_to_message_id` and
first-New-Chat receipt columns. Those first-send receipts must not be reused for
an unrelated existing-chat attempt. This task did not inspect live user data or
reverify database installation. No schema change, SQL file or endpoint was added.
Consequently, the reported stale-recovery symptom is **not fully fixed**: safe
wording/guarding is implemented, but an unidentified existing request remains locked
in that tab even when a saved exchange is visible. Do not claim automatic dismissal.

### Separate proposal requiring approval — no migration prepared or executed

A future additive contract could add a nullable, validated client request UUID to
normal user prompts with an appropriate conversation-scoped unique constraint.
The browser would persist the unpredictable UUID and both drafts before dispatch;
the server would atomically bind it on the original pending prompt insert and
reject replays before provider execution. An authenticated no-store GET could then
verify the exact owned prompt status and exactly one linked completed nonempty AI
reply, with bounded foreground checks and stale-callback protection. Pending,
missing, ambiguous or failed checks must not replay a provider request. Any
schema/RPC/permission implications need separate design review and authorization;
this paragraph authorizes none of them and is not executable migration SQL.

First-New-Chat UI_09 receipts, their five-second presentation-only alert, automatic
saved lookup, protected draft provenance and Start fresh remain a separate flow.
Offline backend regressions do not prove native browser behavior or live provider/
Supabase behavior. Local checks should include a real saved existing exchange with
a lost browser acknowledgement, newer drafts, rejected/failed/pending outcomes,
close/reload retaining the lock, foreign/malformed history, and late responses after
navigation/logout, alongside the unchanged New Chat receipt scenarios.


## UI_10 — silent routine response-status checks

Initial and resumed read-only response-history checks no longer insert a temporary
Checking saved status banner or its Checking button. Existing status GETs, focus,
visibility, online/restored-page triggers, serialization, cancellation polling and
Send/Retry guards are unchanged. A routine read updates the existing check control
without showing or replacing a banner; no empty placeholder is added.

Actual progress, failed/unknown outcomes, cancellation, explicit Check status,
Retry and draft recovery retain their notifications and controls. A failed status
read still reports its error and keeps the existing guard; silence is not proof of
success. Focused browser coverage delays real offline-fixture status replies to
check initial/resume visibility, composer geometry, request counts and failure
recovery across seven themes at 1648/1366/390/320px. Native Alt-Tab and final local
browser acceptance remain necessary; unavailable browser runs must be NOT RUN.


### Existing-chat recovery readiness

`GET /conversation/<id>/recovery-readiness` uses the signed-in session and the
existing `X-CSRF-Token` header. It checks ownership, pending user messages in
the target chat, and unresolved regeneration or edit operations across the
account using only scoped SELECTs. A successful response binds `user_id` and
`conversation_id` as strings and reports `pending_send`, `unresolved_regeneration`,
and `checked_at`. `blocked` means a known blocker was observed. Unreadable or
inconsistent state returns `unavailable`. Responses are private and non-cacheable.

`clear_of_known_blocks` describes the completed observations only. Separate
queries do not share a database snapshot, and another request can start between
or after them. The endpoint does not confirm delivery, stop a provider, or grant
permission to send. Any future manual resume needs explicit risk acknowledgment
and a second fresh check. Actual sends still use their existing server-side checks.
This endpoint does not change any composer lock or the existing chat-page GET.

After dismissing the interruption notice, **Resume chat** makes two fresh,
identity-bound readiness checks with explicit user acknowledgment between them.
Only then can the current tab clear its local uncertainty while keeping its
draft. TARVX does not resend the interrupted message. Independent send guards
still apply, and concurrent work may start after the last read.
