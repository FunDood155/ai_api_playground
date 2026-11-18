# Edit and delete sent prompts

New completed exchanges store the canonical user message ID on the canonical
AI reply (`messages.reply_to_message_id`). A unique index allows one canonical
answer per prompt. The completion transaction marks the prompt verified and
inserts the linked reply together. Database checks enforce roles, conversation,
status, and immutable canonical content for the verified pair. No historical
rows are paired or backfilled. Legacy unlinked rows do not offer Edit/Delete;
their existing regeneration keeps its original rules. A new standalone prompt
can be deleted only after a trusted send is definitively marked failed and has
no linked reply. Pending and unknown outcomes are protected.

The Feature 6 operation table holds edit requests and response regenerations.
A saved edit is one prompt/reply revision with attribution, and regeneration rows
refer to that revision or the original. The effective view retains canonical IDs
and picks one pair and one answer together. When a follow-up is accepted, earlier
verified pairs are frozen even if that follow-up is later deleted. Historical
navigation previews only. The original texts and successful, uncanceled edits stay available in Complete History;
other exports and search use the selected content. Dashboard canonical activity
and model use retain original send records; edits and regenerations appear in
separate usage totals.

Edit and regeneration share the account-wide operation slot. Sends in another
conversation still work. A status check after the cooldown can allow an explicit
retry of an uncertain operation; the earlier Gemini request could still run and
both may use quota. No request is automatically replayed. Deleting a pair removes
its content and all versions in one transaction, with no modification to later
messages. The server retains an opaque one-way request digest without content,
user IDs or message IDs so a late worker cannot reuse a deleted request ID.
External Gemini records and independently retained backups are outside deletion.

## Manual Supabase preparation

1. Back up and review first. Use PostgreSQL 15+ with the existing Feature 6
   migration (`20261109_ai_response_regeneration.sql`) installed and the trusted
   Flask `service_role` configuration. Verify completion callers use server roles.
   Stop if the migration preflight rejects the current setup. Pause app writes
   and wait for active generation before the schema change.
2. In Supabase SQL Editor, run
   `migrations/20261109_link_edit_delete_exchanges.sql` as one script. Do not run
   the optional review-only owner-check migration. If v2 was previously installed
   and deliberately selected, this migration keeps its signature and reviewed
   trusted grants. The normal Flask default uses the new owner-checked entry point
   when available. The old server-only RPC still works for pre-upgrade callers.
3. Restart locally, open Firefox and send a new prompt in an existing conversation.
   Use the numeric conversation ID in the read-only query below. Verify the new
   reply points at the expected completed user row and old replies remain NULL.
   The query deliberately omits prompt text.

```sql
SELECT a.id AS ai_message_id, a.reply_to_message_id, p.id AS user_message_id,
       p.status AS prompt_status, p.verified_prompt, a.created_at
FROM public.messages AS a
LEFT JOIN public.messages AS p
  ON p.id = a.reply_to_message_id AND p.conversation_id = a.conversation_id
WHERE a.role = 'ai' AND a.conversation_id = 123
ORDER BY a.id DESC
LIMIT 20;
```

Then edit the new prompt, switch prompt/reply versions, regenerate an edited
revision, and send a follow-up. Confirm older choices are preview-only. Delete
the older linked exchange, keeping the follow-up and any composer draft. Check
search, Complete History vs Clean exports, dashboard usage, and that a separate
account cannot reach the data. Try an older unlinked exchange and verify it has
no Edit/Delete actions.

The SQL transaction rolls back if a migration statement fails. After a successful
apply, reverting only the application does not undo schema or deleted content.
Do not drop link/revision columns to roll back after users create edits. Pause
writes and plan any schema rollback with a database backup and a review of
versions to preserve. A successful Delete cannot be undone from TARVX.

## Cancel an edited generation

After the exchange-link migration above, apply
`migrations/20261109_cancel_edited_generation.sql` manually. This adds the
cancellation state to the existing generation table and replaces the RPC
bodies in one transaction. It does not change historical selections or require
a backfill. Pause app writes and let active edits settle before applying it.
Only edits claimed after this migration have a captured selection for
restoration if their save wins the race.

Cancel generation discards the incoming edit if it is still running. It leaves
the previously selected exchange effective and preserves any recorded provider
usage. It does not stop Gemini or free the account slot while a request may
still be running. The slot releases when the worker confirms a terminal result;
an unknown outcome keeps the existing cooldown, status check and explicit
recovery rules. A cancel that arrives just as the request starts waits briefly
for its ID to become visible. If cancellation cannot be confirmed, check saved
status before taking further action.

If saving wins first, Cancel restores the prior selection only while the saved
edit is still eligible and no other selection, regeneration, or follow-up has
changed it. A successfully restored/canceled edit is excluded from selectable
version history and all conversation exports; its operation and known usage
remain recorded internally. If Cancel returns `saved_unchanged`, the successful
edit remains available because restoration was not accepted. A failed connection during
Cancel does not trigger another cancellation or another Gemini request.

For a local Firefox check, submit an edit, click Cancel generation while it is
working, then refresh and compare both messages with the prior exchange. Keep
an unsent composer draft to verify it survives. Confirm that the prompt action
icons reveal together on hover and keyboard focus, and stay visible on touch.


## Hide successfully canceled edits from history

After the two edit/link and cancellation migrations above, manually apply
`migrations/20261111_hide_canceled_edit_revisions.sql`. This preserves operation
rows and usage, rejects selecting a `cancel_result='restored'` edit (or its child
answer versions), and prevents a later cancellation from restoring another
canceled edit. It does not delete data or renumber stored version numbers.
Visible exchange numbering is continuous after filtering.

Pause writes before applying. The migration stops and rolls back if a previously
canceled edit was reselected using the old code. Do not clear that condition by
guessing: review any frozen follow-up context before changing its selection.
No automatic repair of those pre-existing selections is included.

Read-only verification, omitting prompt/answer content:

```sql
SELECT answer_id, request_id, state, cancel_result, exchange_selected,
       ai_model_usage IS NOT NULL AS has_recorded_usage
FROM public.tarvx_regenerations
WHERE cancel_result = 'restored'
ORDER BY started_at DESC;
```

For Firefox acceptance, submit a new edit and cancel it. After confirmation,
refresh and reopen the conversation: if only the original revision remains,
there should be no exchange arrows or counter. Repeat with an earlier successful
edit: it must remain navigable, with no count for the canceled attempt. Check
Complete History exports and usage totals. Cancellation still cannot promise
that Gemini stopped processing or that no quota was consumed.

Application rollback alone does not undo the SQL guard. Retain the guard and
operation rows; review any rollback before exposing canceled versions again.

## Immediate visual return on Cancel

Cancel generation now closes the inline editor in the click handler, returns
visually to the last confirmed successful exchange, and shows
**Cancellation requested — confirming status.** This is a local display while
the existing cancellation request and status checks run. It does not announce
success, change database selection, or release the account operation slot.

The prior prompt, selected answer and edited draft are retained until the server
resolves cancellation. A late Save callback cannot replace this pending display.
If confirmation fails, **Check status** remains available; **Restore edited draft**
offers the retained text once the saved state permits editing. The separate
composer draft is unchanged. Tab recovery uses the existing account/conversation
session storage; if storage is unavailable or full, in-memory recovery still
works until navigation. No cancellation or generation is automatically retried.

No migration, dependency, provider, server configuration or backend change is
part of this UI correction.

## Provider cancellation investigation — 12 November 2026

**Verdict for TARVX's current path: no documented in-flight provider cancellation.**
Both the requirement pin and inspected runtime are `google-genai==2.33.0`.
`response_regeneration.py` calls synchronous `chat.send_message(prompt)`;
`app.py:create_conversation_chat` creates that chat. The inspected SDK paths
below are relative to its installed `google/genai/` package:

| Path / symbol | Finding |
| --- | --- |
| `chats.py:Chat.send_message` | Returns a `GenerateContentResponse` by calling `Models.generate_content`; no cancellation handle is returned before it completes. |
| `models.py:Models._generate_content` | Sends an HTTP POST to `{model}:generateContent`. |
| `chats.py:Chat.send_message_stream`, `AsyncChat.send_message` | Streaming or async local execution is available, but neither supplies a documented generateContent cancel endpoint. |
| `_gaos/interactions.py:Interactions.cancel` | Accepts an interaction ID and applies to running background interactions; posts to `/interactions/{id}/cancel`. This is a separate workflow. |

[Google's generateContent reference](https://ai.google.dev/api/generate-content)
documents generation and streaming requests. Its output response ID is not a
documented active-operation cancellation handle. Stopping a browser fetch only
ends browser-side waiting; it does not terminate a synchronous Flask worker.
Closing a local stream or canceling a Python async task likewise is not evidence
that Gemini stopped or that billing ceased. TARVX's database fence prevents a
canceled result from becoming effective; it is not provider termination.

[Google's background execution guide](https://ai.google.dev/gemini-api/docs/background-execution)
does document provider cancellation through `client.interactions.cancel(id=...)`
and a `cancelled` status. Adopting that requires a separately approved
Interactions/background workflow: persistent interaction IDs, status retrieval,
model/fallback compatibility, recovery, and a review of its server-side storage
requirements. It is not a cancellation call that can be added to the current
`chat.send_message` request. No such integration was implemented; no live
Gemini or Supabase calls were made.

### Historical server diagnosis (before threaded-server correction)

The previously inspected development runtime used `livereload==2.7.1`, `tornado==6.6`.
`app.py` starts `livereload.Server(app)`. In that installed version,
`livereload/server.py:LiveScriptContainer.__call__` directly invokes the WSGI
application on the event-loop thread. A synchronous Gemini call can therefore
queue cancellation/status requests until the call returns. This is a plausible
source of the reported wait for users running `python app.py`; it is source
inspection, not a timing measurement of the user's local setup.
[Tornado's WSGI documentation](https://www.tornadoweb.org/en/stable/wsgi.html)
describes the single-request default and an executor option. That diagnosis motivated the separately approved threaded-server correction below.

The smallest safe current step is this immediate local return plus the existing
server cancellation fence and recovery controls. A genuine upstream-cancellation
project would require Main Chat approval and live-provider verification.


## Threaded development server and cancellation Send guard

The development entry point now uses threaded Flask/Werkzeug on
`127.0.0.1:5000`, with no reload watcher or interactive debugger. It remains a
local development server, not a production deployment. Manually refresh after
HTML/CSS/JavaScript edits and restart after Python edits.

Normal Send (including Enter, requestSubmit and stale enabled controls) and
failed-prompt Retry consult a shared per-conversation gate before replacing the
draft, adding optimistic messages or starting fetch. Cancellation starts the
gate immediately. An editor closing or a successful Cancel POST alone does not
unlock it: status must confirm that the operation no longer blocks the current
conversation. A discarded operation still running at the provider remains
blocked. Failed status checks retain the gate; initial checks also fail closed.
Session storage retains the pending cancellation across reload when available;
server status remains authoritative across reload/focus and other tabs. Missing
migration support preserves legacy sending only when no local or known active
operation needs reconciliation. Other conversations can still send normally.
The existing explicit uncertain-outcome recovery policy is unchanged; there is
no automatic replay and provider overlap after acknowledged recovery remains
possible. Database locks, leases, ownership checks and migrations are unchanged.

### Thread-safety review

Each model attempt constructs its own chat and history. Supabase queries/RPC
builders and their user/conversation arguments are request-local; application
login uses Flask sessions, without mutating shared SDK auth or headers. The
Supabase lazy PostgREST transport is initialized before accepting worker threads.
Existing throttle/title-attempt locks and database operation fences remain in
place. Python logging handlers serialize writes and configuration happens before
serving. Mocked concurrency tests check application boundaries; they do not prove
real provider transport behavior, deployed database locking or absence of every
possible thread race. Live Gemini/Supabase verification is still required locally.

No new migration is required or applied. Genuine provider cancellation is not
introduced: a canceled synchronous Gemini request may keep running and consume
quota; its late result is fenced from the effective exchange.

### Verified offline results for the threaded-server correction

On 2026-11-13, `python tools/run_tests.py` passed **223/223** tests. A separate
`python tools/run_tests.py --repeat 2` run also passed **223/223** in each pass
(**446 test executions across two runs**, not 446 distinct tests). The
existing Chromium harnesses passed **9/9** exchange scenarios (including the new
Send/Retry guard regression), **12/12** regeneration scenarios, and **7/7** general
smoke scenarios. No scenario was skipped and no uncaught browser JavaScript
error was observed. Earlier counts elsewhere in this document are historical.

`python tests/development_startup_smoke.py` passed **18/18** assertions using the
actual `python app.py` subprocess with fake SDK/database constructors. While an
edit's mocked provider call remained held, status took **2.35 ms** and cancellation
**1.56 ms**; same-conversation Send returned 409, another conversation sent
successfully, and the late edit was superseded without adding a selectable
revision. The test also checks loopback/threaded binding, no reloader/debugger,
no LiveReload script/service, and safe 404 logging. These timings are controlled
local measurements, not live-service latency guarantees. Port 5000 must be free;
the smoke reports BLOCKED rather than replacing an existing server.

The new browser regression checks Enter, requestSubmit, stale enabled Send and
Retry controls, unchanged composer/DOM during rejection, status failure, focus,
reload, a discarded active provider, sending in another conversation, and explicit
status confirmation followed by working Retry/Send. Cancellation-to-editor
removal in the existing immediate-return scenario measured **2.9 ms** in the final
run. Browser checks used Chromium and offline fixtures, not local Chrome or Firefox.

Local acceptance remains pending: verify the sequence in Chrome with the user's
already-applied migrations and actual services, including switching conversations,
a failed status/cancel response, and eventual status reconciliation. Do not merge
before that review. No live service, user data or migration was touched here.

## UI_12A activation and UI_12 saved routing

The canceled-edit prerequisite and opt-in lifetime migration were separately approved,
applied and catalog-verified on 18 November 2026. See `docs/response-regeneration.md`
for history versions, rollback-only PostgreSQL evidence and the remaining two-session
concurrency limitation. The local Flask gate still requires private operator setup.

With `TARVX_REGEN_LIFETIME_ENABLED=1`, Save & Resend and Regenerate use the user's current
saved global Automatic, Custom or Off route and 3/6 attempt cap, regardless of the
original answer's provider. Route/key revisions, exact recipients, operation permits,
cancellation, late-result fencing and unknown-outcome protection remain enforced.
The legacy path cannot run non-Gemini or six-attempt plans. Earlier versions and deletion
semantics are unchanged. References above to Gemini describe the original implementation;
for UI_12 the same cancellation warning applies to any already-permitted provider call.

Provider history stops before the target canonical prompt and uses effective earlier
revisions. No later exchange or duplicate target is included. One-send Dropbox files
are not inherited or reauthorized inside editing; use a new manual send with fresh
selection/consent when the file is required again. Pending composer attachments remain
for that separate manual send. No new SQL migration or Delete UI change is part of UI_12.
