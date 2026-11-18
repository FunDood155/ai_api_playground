# TARVX — PREMERGE_05: resume an interrupted existing chat safely

**Excel checklist:** Phase 1, Feature 8 — Loading, Retry & Recovery. **PREMERGE_05 is a Work handoff number, not Excel Feature 5.**

**Repository:** `FunDood155/ai_api_playground`  
**Existing branch:** `feature/ui_fine_tuning`  
**Verified baseline HEAD:** `09fa146c45f30d1c61a87ce67054866e45eace97` — `add safe chat status check`  
**Handoff documentation commit (exact):** `add resume chat fix handoff`  
**Work implementation commit (exact, all lowercase, casual):** `fix stuck chat send`

**Authorized Work actions:** Inspect current branch, make this one focused implementation and directly related tests/documentation, commit using **exactly** `fix stuck chat send`, and push **only** to existing `feature/ui_fine_tuning`. **Not authorized:** changing `main`, merge, create/delete branches, reset, rebase, force push, database writes, migrations, `.env` changes or unrelated features. Final Phase 1 merge is **not** authorized and requires user's local acceptance.

## 1. Background: previous blocker is now implemented

The previously approved `PREMERGE_03_Existing_Chat_Recovery_Unlock_And_Send_Guard_Work_Handoff.md` was **blocked, not implemented**, because the existing regeneration status endpoint could mutate operation state and did not bind its response identity.

Work subsequently implemented and pushed a dedicated **read-only** status endpoint at commit `09fa146c45f30d1c61a87ce67054866e45eace97`:
`GET /conversation/<int:conversation_id>/recovery-readiness`

Inspect `chat_recovery_readiness.py` **as it exists at latest HEAD**. The endpoint:
- Requires logged-in Flask session and valid `X-CSRF-Token`.
- Reads account/conversation ownership, known pending user messages in that chat, and outstanding account-wide regeneration/edit/lifecycle records using SELECTs only.
- Returns a **200 JSON** object with `state` **`clear_of_known_blocks`** or **`blocked`**, plus `user_id`, `conversation_id` (strings), `pending_send` (Boolean), `unresolved_regeneration` (Boolean), and `checked_at` (ISO date). Responses are `private, no-store`.
- Uses non-200 `unavailable` for missing auth/identity/ownership, read failures or invalid state.
- **Does NOT prove** that a previously unacknowledged ordinary Send succeeded, failed or stopped remotely. Separate reads aren't a transactionally atomic reservation; the state can change immediately after a check.

The interrupted existing-chat browser retains `unknown: true` and a snapshot of submitted text / newer draft in the per-user, per-conversation `sessionStorage` record `chat-draft-v1:<user id>:<conversation id>`. The prominent interrupted-send notice now properly closes or remains dismissed on Refresh, and a compact hint says exactly:
`Previous send unconfirmed. Refresh to review, or ` **`start a new chat`** (link to `/new-chat`) `.`
But the old chat's Send button remains blocked indefinitely. The user also observed *some unrelated older chats blocked*, while New Chat worked. Subsequent regeneration GETs returned 200; an intermittent raw GET 500 was also observed. The exact separate cause of those two observations is **not established**.

**This task:** Connect the new read-only endpoint to a narrow, user-acknowledged **Resume chat** flow. Restore usability for an individually interrupted existing chat without an automatic retry or an unsafe “clear all locks” shortcut.

## 2. Required behavior

### A. Entry point and UI

1. Only for **an existing conversation** whose current tab holds an `outcomeUnknown` / restored `unknown` record, offer a small, accessible **Resume chat** action alongside or immediately below the existing compact recovery hint. Use restrained styling that matches the current composer. Do **not** add another large persistent popup.
2. Keep the existing exact compact hint wording and `start a new chat` link, prominent `Connection interrupted` notice with Close/Refresh, warning for unavailable browser storage, New Chat first-send receipt handling, and other normal chat controls. If browser storage is unavailable, do not promise recovery, hide the warning or offer a false unlock.
3. Display concise status when checking or unavailable (e.g., `Checking chat status…`, `Can't verify chat status right now. Try again.`); no routine recurring banners/notification loops. Provide an explicit, non-destructive retry of the **read-only check only** if needed. Do not confuse it with retrying an AI request.

### B. Safe checks and user acknowledgment

4. On Resume click, make a **fresh** authenticated no-store GET to `/conversation/<id>/recovery-readiness` with the existing CSRF token. Verify `response.ok`, JSON content type and a **strict payload schema**: `state === 'clear_of_known_blocks'`; exact `String(current user id)` and `String(current conversation id)` match; `pending_send === false`; `unresolved_regeneration === false`; `checked_at` is present and valid. Do not accept `blocked`, `unavailable`, missing fields, wrong id, malformed JSON, cached/stale responses, status failures, timeouts or redirects. Never use `/regeneration` (its RPC can mutate on reads) for this reconciliation.
5. Correlate the check to **this tab's currently unresolved submission** (not text similarity): capture current conversation, account, submitted snapshot, recovery record/instance, request/page epoch, and draft revision where relevant. Abort/ignore pending checks on logout, pagehide, navigation, account/conversation switch, a new send, an edited/canceled state transition or outdated response. Serialize rapid clicks; don't start multiple confirmations in parallel.
6. Once the first check is clean, show a **single existing-style confirmation dialog** that explains the remaining risk in everyday language. Proposed copy:
   - Title: `Resume this chat?`
   - Message: `We still can't confirm whether your previous message reached the AI. It could appear later. Resume sending new messages here? TARVX won't resend the earlier message automatically.`
   - Buttons: `Cancel` and `Resume chat`.
   Cancel leaves the original recovery record and Send lock untouched.
7. **After the user confirms, run a second fresh owner- and conversation-bound read-only check** with the same strict validation, and recheck local identity/recovery epoch, current actual `outcomeUnknown`, no active request, and all other client-side blocked states before changing storage. Keep the confirm action inert if state changed while dialog was open. Failed/blocked/uncertain status after confirmation leaves recovery locked and displays short guidance. A clean check authorizes **only the risk-acknowledged local state transition**, not a provider call.
8. Preserve the limits of these two observations: they cannot guarantee the original provider request has finished, nor guarantee no concurrent operation starts afterward. Do **not** claim definitive delivery, cancellation, cross-tab atomicity, or zero duplicate risk. The user explicitly acknowledges the remaining uncertainty to continue; never automatically resend the prior message or trigger Send from a callback.

### C. Resolve only the current local recovery flag

9. If checks and acknowledgment succeed, transition the **current user + conversation + tab** recovery record from `unknown` to a normal draft state using existing `rememberDraft`/draft-key conventions. Preserve **verbatim** any newer unsent text currently in the composer, and do not lose the original submitted snapshot before safe storage verification (if an existing persisted copy is retained separately, never expose stale status as active). Avoid unintended cleanup of a different conversation's record. If the only visible draft is the submitted text, keep it available for manual editing; **do not click Send, retry, or duplicate it automatically**.
10. **Fail closed on sessionStorage failure:** if the resolved state cannot be verified as persisted or safely removed, restore/keep the `unknown` lock. Make the outcome idempotent on rapid/double click, refresh and Back. Once successfully resumed, refreshing same chat must not resurrect that earlier local unknown state; a **new** interrupted request must still start a new `unknown` state and notice. Don't add account-wide suppression of recovery.
11. Remove/hide only the resolved status / Resume UI and recompute Send availability using **all existing independent gates**. Send becomes enabled on a nonempty draft **only** if routing/key review, regeneration/edit/cancel state, account-wide server operation checks, automation, auth and normal composer safeguards permit. Do **not** directly force `sendButton.disabled=false`. Do not clear active cancellation watches, model errors, provider-key restrictions or regenerate status.
12. Healthy existing conversations with no `unknown` record should not see Resume and should continue to unlock after their normal valid status check. A distinct unrelated chat must never inherit this chat's local uncertain-send state or extra UI. Preserve legitimate account-wide regeneration gating when applicable.

### D. Constrain scope and unresolved findings

13. Preserve ownership/access control server-side, normal Send routing/3-6 cap, edit/regenerate/version history, outstanding cancellation and lifetime safeguards, Copy, previews, sidebar, exports/dashboard, and all seven existing themes.
14. **No backend or SQL contract changes** are authorized in this task; the read-only `recovery-readiness` endpoint is already implemented. Work may inspect existing backend/source to verify semantics, but if new schema/RPC or server writes appear necessary, **STOP and report** rather than quietly change them.
15. The previously observed generic **HTTP 500 on existing-chat GET** is **not diagnosed** by this read-only endpoint. Do not claim it is fixed. If a focused read-only reproduction reveals a distinct backend defect, report it for separate Main Chat review rather than broadening this recovery UI scope. Likewise, do not claim all previously blocked unrelated chats are fixed unless Work reproduces and verifies that issue.

## 3. Likely files / minimal change

- `static/chat_page.js`: new compact Resume action and two-step check/confirm flow, current-tab storage state transition, guard recomputation and UI cleanup.
- `static/style.css`: only minimal relevant, responsive composer hint/action styling when necessary.
- `tests/browser/existing_recovery.cjs`: expand the existing controlled Enter → interrupted request / reload tests; new Resume clean/blocked/unavailable paths, races, no duplicate POSTs and draft preservation.
- `docs/reliability-error-recovery.md`: short explanation of risk-acknowledged recovery vs durable receipt, exact status endpoint and limitations.
- `static/response_regeneration.js` **only if** needed to read/refresh the existing JS guard safely and proven necessary; avoid changing real status/cancel behavior or duplicating state managers.

No new package, database write, migration, `.env` change, backend redesign, worker process, generic recovery abstraction or unrelated CSS refactor.

## 4. Required verification

1. **Clean existing chat:** Load old Chat B with no uncertain record and valid status; Send works with typed prompt. New Chat unaffected. Loading other chats does not create a new global lock.
2. **Uncertain Chat A:** Enter → F5 retains both submitted snapshot and newer draft, shows one notice; Close / Refresh keep it dismissed and locked, and Resume appears without excess UI.
3. **Successful Resume:** First clean owned GET → existing confirmation → explicit user consent → **second** clean owned GET → local state persisted and Send allowed only by existing gates. Draft kept, old message not replayed, no extra POST. Refresh/Back preserves resolution.
4. **Cancel:** Canceling confirmation leaves `unknown` and Send blocked; no provider call and no storage change from risk acknowledgment.
5. **Failure / security:** 401/403/404/503, redirect, bad JSON, wrong user/conversation, stale timestamp, `blocked` status, `pending_send=true`, `unresolved_regeneration=true`, timeouts, storage failure, unreadable legacy record, orphan active cancellation → no local unlock. Show clear concise feedback.
6. **Races:** Two rapid Resume clicks, navigation/logout mid-fetch, conversation switch, changed draft during confirmation, new interrupted submission, another tab's status changing after first read; stale responses never unlock or submit. Document that cross-tab state races cannot be eliminated with this advisory read-only API.
7. **Regressions:** Existing New Chat receipt recovery/Start fresh; authorized Retry after confirmed failure; edit/regeneration/cancel/version history; custom/fallback model Send; draft preservation; close/refresh notice; copy success; account isolation.
8. **Responsive/accessibility:** Desktop plus 320/390px mobile; seven themes where available; keyboard and screen-reader labels; link remains functional; normal composer placement, no overlapping model controls.

Run focused Node syntax checks, `python tools/run_tests.py --quick` if relevant, and actual existing recovery browser suite if Chromium works. Report real outcomes honestly: **NOT RUN** if browser/live integration unavailable; do not claim mocks prove Supabase/provider behavior. Avoid repeatedly triggering ambiguous live sends in real user conversations; user will do a small local disposable-chat acceptance afterward.

## 5. Work execution and report

Inspect the latest branch before edits. Implement only this approved narrow follow-up **now that PREMERGE_04's read-only prerequisite exists**.

**Exact Work commit message:** `fix stuck chat send` (all lowercase; do not invent an alternative).

**Authorized:** Commit and push **only** to `feature/ui_fine_tuning` after completing relevant checks and preserving the safety contract. No changes to `main`; do not merge. If blocked, do **not** commit partial implementation; report blocker.

**Completion report — short, exactly this order:**

> **Successfully implemented and pushed.** (only when true)  
> **Feature:** 8 — Resume interrupted chat  
> **Commit message:** `fix stuck chat send`  
> **Commit:** [real SHA/link]
>
> **Changes:** [one or two simple sentences: Resume requires checks + confirmation, preserves drafts, no automatic resend.]  
> **Database / Flask:** [None needed, or precise blocker.]  
> **Testing:** [brief genuine PASS / NOT RUN summary; local test remaining.]

If blocked, start with **Blocked; not pushed**, give one straightforward reason, and stop. Work does not control roadmap or final merge. **Main Chat and user will review and locally test before any Phase 1 merge.**
