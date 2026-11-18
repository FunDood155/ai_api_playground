# TARVX — PREMERGE_03: recover existing-chat send without a permanent lock

**Excel worksheet area:** Phase 1, Feature 8 — Loading indicators, failures, retry and recovery. This is a **functional pre-merge regression fix**, not a UI beautification request. Handoff ID PREMERGE_03 is not Excel Feature 3.

**Repository:** `FunDood155/ai_api_playground`  
**Existing branch:** `feature/ui_fine_tuning`  
**Inspected starting HEAD:** `fb0dedaede7b43715ea759124d9d926f9bd87032` (`tidy recovery hint`)  
**Handoff-document commit message (lowercase):** `add chat unlock fix handoff`  
**Exact Work implementation commit message (lowercase, casual):** `fix stuck chat send`  
**GitHub permissions:** Work may implement, test, commit with that **exact** message, and push only to existing `feature/ui_fine_tuning`. No `main` modification or merge. User controls final merge after local acceptance.

## 1. User-observed blockers, current evidence and goal

The user interrupted a request in an existing conversation with **Enter immediately followed by F5**. The improved notice now correctly closes and stays hidden; both original and newer drafts are retained. However, the composer shows **`Previous send unconfirmed. Refresh to review, or start a new chat.`** indefinitely and Send is disabled even after repeat refresh, after the original reply may be visibly saved, and after Flask restart. The user also reported inability to send in **unrelated older conversations**, while **New Chat can send successfully**. One local GET failed with a raw generic JSON HTTP 500 (`An unexpected server error occurred. Please try again.`), and the Flask console logged `Request failed (Exception)`.

Later user screenshot (F12 Network) on an existing chat shows **two GET `/conversation/<id>/regeneration` requests returned HTTP 200**. That contradicts any blanket theory that the regeneration endpoint is always 503/unavailable. Another earlier screenshot showed an error `Regeneration is unavailable. Check the migration or try checking status again.`. Work must distinguish intermittent failure, a successful status check with a blocking result, and the local browser's own persistent `unknown` flag.

GitHub read-only analysis:
- `static/chat_page.js` stores `unknown` and `noticeDismissed` under the per-tab `chat-draft-v1:<user id>:<conversation id>` record, restores `outcomeUnknown=true` through `showRecovery()` on reload, and blocks `submitChat` and Send/Retry. ``Close notice`` and ``Refresh chat`` intentionally do not reset `unknown`. The hint/link fix does not implement a path out.
- `static/chat_page.js` initializes a `conversationSendGuards` set and coordinates with `window.tarvxConversationSendGuard`.
- `static/response_regeneration.js` independently controls the per-conversation gate through `syncSendGuard` using `needsCheck`, `snapshot?.pending_send`, `snapshot?.active`, cancellation-watch/edit state. The backend `response_regeneration.py` GET status uses the installed `tarvx_regen_lifetime_status` RPC when privately enabled and returns authoritative account-scoped operation state as well as per-conversation pending-send metadata. HTTP 200 alone is not proof that the gate should be open.
- The existing-chat normal POST **does not have an acknowledged durable request ID**, so a refreshed conversation history or a matching text/time is **not proof that the interrupted send succeeded/failed**. A no-operation/status read also cannot prove a remote provider call was physically canceled. Work must **not** unlock `unknown` automatically or auto-retry on a guess.
- Read-only Supabase inspection before this handoff found **no active `running`/`unknown` regeneration operations and no `pending` message statuses** at the time of inspection. Installed lifetime RPCs existed and were service-role callable. Logs showed intermittent PostgREST request-handler timeouts during the incident window, while normal regeneration status RPC requests had also returned 200. These observations are not proof of the exact local 500 cause.

**Goal:** Fix *permanent inability to continue an existing conversation* while preserving strict uncertainty / duplicate-send safeguards. An unrelated healthy conversation should recover Send when its own checks genuinely succeed; an interrupted chat should have an explicit, guarded, user-driven recovery path instead of being permanently trapped. Do not turn this into a global “clear lock” shortcut.

## 2. Required design behavior

### A. Distinguish and scope the blockers

1. Inspect and instrument minimally (without secrets or prompt text) the three conditions: local `outcomeUnknown` persisted for the **current** user/conversation/tab, regeneration status `needsCheck`/`pending_send`/`active`/cancel state, and any actual server-side account-wide active regeneration restrictions. **Determine why the user's unrelated existing conversations were locked**, not merely why the interrupted conversation was.
2. On a normal existing-chat load, keep the current initial “blocked until status verified” rule. After a valid **owned** status result of `state=ready` with **no active/pending/cancel/other legitimate server guard** and otherwise normal routing, release the temporary guard for **that conversation**; no indefinite client-only lock. Do not make a different chat's stale local `unknown` state block another healthy conversation. Preserve genuinely account-wide protections when an operation is active.
3. Handle failed or malformed/foreign-user/mismatched status responses without false unlock. Provide short, comprehensible **Check status / retry check** guidance and preserve existing draft, instead of a permanent spinner or silent disabled Send. Do not treat HTTP 200 alone as evidence of safety; inspect the payload. Do not enable Send just to hide a 503/500.
4. If the code already accomplishes A.2 on a successful status result, prove it with tests and identify the actual other blocker rather than adding redundant state or another global guard.

### B. Interrupted existing chat: safe, explicit Resume chat action

5. Preserve current `Connection interrupted` Close and Refresh behavior and the exact short muted hint `Previous send unconfirmed. Refresh to review, or start a new chat.` with functional `/new-chat` anchor. Add a **small discoverable Resume chat action** near that hint (or within a compact optional confirmation UI), only for an existing conversation with the per-tab unconfirmed-send record. No large repeated notice, no unnecessary new layout.
6. On Resume click, perform a fresh, read-only, **authenticated owner+conversation scoped status/reconciliation check**. Validate a real `state=ready` response, absence of the target conversation's `pending_send` and absence of active/unknown regeneration or editing/cancellation guards (including legitimate account-wide operation protections), and no concurrent send/changed routing/revision/unresolved unsafe operation. Use available current owned history only for **review**, not for a content/time-based receipt claim. Recheck identity, request/tab lifecycle and state immediately before changing any local guard; abort on navigation, logout, stale response, failure or inconsistent data. No server-side write is needed merely to acknowledge risk.
7. Because old existing sends have **no durable receipt**, even a clean status check does not prove delivery or that the original HTTP call is gone. Show a **clear explicit confirmation** before releasing the local `unknown` lock, using familiar existing dialog patterns, e.g.:  
   `We can't verify whether your previous message reached the server. It may still finish or appear in history. Resume sending new messages in this chat? TARVX won't resend the earlier message automatically.`  
   Confirm action: `Resume chat`; Cancel leaves the lock intact. Make possible duplicate/overlapping requests clear without scaring users with a technical lecture. Explicitly advise reviewing history and **not resending the same message** unless they independently intend to.
8. After successful authoritative check plus explicit confirmation, clear only the **current user + conversation + tab's** local uncertain-send gate and persist that resolution/acknowledgment correctly across refresh. Preserve any *newer unsent draft* exactly; do not append a duplicate copy of the original submitted text, silently overwrite/edit it, delete saved history or alter any other chat's records. If the only draft is the original interrupted text, preserve it rather than auto-submitting: the next Send remains a **separate intentional user action**. Never replay automatically. If sessionStorage persistence fails, **fail closed** rather than showing an unlocked state that re-locks unpredictably on reload.
9. Ensure the visual UI reflects the new state: remove the old `Previous send unconfirmed` hint and Resume control only when the acknowledgment was successfully recorded. Enable Send **only if** ordinary routing, credential, pending-operation, auth/ownership and composer guards also allow it. Preserve normal Retry eligibility rules. Avoid clearing a separate edit/regeneration uncertainty with this action.
10. Once acknowledged, subsequent F5 or Back should not resurrect the same per-tab local `unknown` lock; a **new, distinct interrupted request** must still create a fresh `unknown` record and require fresh review. No account-global “always skip recovery warnings” setting.

### C. Preserve existing safety and detect the independent HTTP 500

11. Preserve New Chat's **durable receipt recovery** exactly, its separate `Start fresh` behavior and legitimate no-auto-retry rules. Do not shift this existing-chat manual acknowledgment into first-send recovery.
12. Preserve server-side conversation ownership, authentication, model/key revisions, 3/6 attempt routing, lifecycle RPC fences, edit-cancel/recovery, version history, usage records, draft handling, sidebar navigation, exports/dashboard and provider calls.
13. Investigate the reported raw-JSON HTTP 500 when fetching an existing conversation (inspect `app.py` GET path `home()`, `security_controls.py` generic error handler, related query paths and safe logs). Determine whether a failed backend GET caused, amplified or merely coincided with the stuck lock. **Do not log secrets, user prompt content, response text or raw database errors.** If it is a separate database transport/timeout issue, keep fail-closed behavior, provide a concise diagnosis and request a separate narrowly scoped task rather than disguising it as fixed.
14. No schema/migrations, no Supabase writes or data resets, no `.env`/credential changes, no changes to regeneration lifetime protocol or provider transport timeouts. If the existing APIs cannot provide a safe enough authorization check for the desired Resume action, **STOP** and report the missing contract; don't fabricate a verified receipt or implement an insecure shortcut.

## 3. Expected focused files

- `static/chat_page.js`: per-conversation local unknown restore, composer hint and manual risk-acknowledged Resume control, safe draft record persistence and client gates.
- `static/response_regeneration.js` only if required to fix an empirically proven stale/mis-scoped guard or expose reliable read-only current guard data. Do not weaken correct account-wide protections.
- `static/style.css` small, scoped, responsive style for Resume/hint/confirmation if needed; preserve all 7 themes, desktop and narrow mobile.
- `tests/browser/existing_recovery.cjs` plus small affected `smoke.cjs` / regeneration browser tests for scenario coverage, and a focused Python test only if backend status logic legitimately changes.
- `docs/reliability-error-recovery.md` documenting acknowledged-risk/manual recovery versus definitive receipt. No migration.
- Other files only when a verified root cause necessitates a truly minimal safety fix, and report why.

## 4. Acceptance checks and evidence

1. **Healthy old chat:** Fresh signed-in existing conversation with no local `unknown` and successful `ready` status, `active=null` and `pending_send=false` -> Send becomes usable on nonempty draft; New Chat remains usable. Two unrelated conversations remain independent.
2. **Interruption:** Enter → F5 in Chat A retains both submitted/newer drafts, has one short notice, Close/Refresh work and Send remains disabled. Chat B with a clean authoritative status can still send; no account-wide lock from A's stale browser record.
3. **Review/Resume:** Chat A's Resume action requires a new owner-checked status; on clean result offers explicit risk acknowledgment. Cancel does nothing. Confirm persists for A only, removes old hint, leaves newer draft and permits future **manually initiated new** messages if all other guards allow. No automatic duplicate POST. If remote work eventually appears, no history overwrite.
4. **Unsafe server state:** `state=missing`, non-200, 200 malformed/stale/wrong chat/owner, `pending_send=true`, active/unknown regeneration, edit cancellation in progress, lost network, timeout, or storage denial -> fail closed and show readable reason; no unsafe resume.
5. **Race/multi-tab:** Double-click Resume, pending fetch followed by navigation/logout, simultaneous user tab, status turns busy during confirmation, and second interrupted request; reject stale results, prevent automatic duplicate send and avoid cross-chat records. If cross-tab non-overlap cannot be guaranteed, document limitation and do not claim stronger correctness than implemented.
6. **Regression:** Normal Send and failure Retry, model switching, Custom/Automatic/Off, edit/regenerate/cancel/version history, Copy, drafts, account isolation, New Chat receipts, existing Close/Refresh notices and small New Chat link remain unchanged.
7. **Failure reproduction:** Test intermittent backend 503/500 status and existing-chat GET separately with synthetic mocked failures. Log and report whether raw GET 500 remains a separate issue, but do not mask it via UI-only unlock.
8. **UI:** Compact, keyboard-accessible Resume with no intrusive new banner, normal desktop and 320/390px mobile. Confirm button and focus restoration accessible.

Run appropriate Node syntax checks, focused browser tests if Chromium available, and `python tools/run_tests.py --quick` or relevant Python tests. Report **NOT RUN** when browser/provider/PostgreSQL checks were not performed. Do not deliberately spam live providers or cause repeated ambiguous POSTs in the user's actual data. The user will do short local acceptance only after Work reports.

## 5. Strict Work execution and GitHub permissions

This Markdown is a Work handoff; Work must first read this full file, inspect the current branch HEAD and relevant files, then implement the minimal safe correction. The user has explicitly requested this one pre-merge recovery fix.

**If safe within this scope:** commit with the exact **all-lowercase casual** message:

`fix stuck chat send`

Push **only to `feature/ui_fine_tuning`**. Do **not** commit/push if the safety prerequisite is unresolved or implementation incomplete. No branch creation/deletion, changes to `main`, merge, rebase/reset, force-push, database actions or unrelated refactor.

**Required completion report (use exact compact format):**

> **Successfully implemented and pushed.** *(only when true)*  
> **Feature:** 8 — Existing-chat Send recovery  
> **Commit message:** `fix stuck chat send`  
> **Commit:** [actual SHA/link]
>
> **Changes:** [One or two short everyday-language sentences; explain how normal old chats and interrupted chats behave.]  
> **Database / Flask:** [None, or explicit required change.]  
> **Testing:** [Short summary of actual PASS/NOT RUN and one remaining local check.]

If blocked, begin with **Blocked; not pushed** and explain the one actual safety blocker plainly; don't present partial implementation as success. No long source-file lists/technical logs in the normal report. Then stop for Main Chat review and user local tests. **Final Phase 1 merge into main is not authorized here.**
