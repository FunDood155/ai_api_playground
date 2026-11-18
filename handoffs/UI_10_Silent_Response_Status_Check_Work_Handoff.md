# TARVX — UI_10: Silent Routine Response-Status Checks

**Status:** User-approved handoff preparation; implementation begins only on the accompanying explicit Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing branch:** `feature/ui_fine_tuning`
**Inspected baseline HEAD:** `c6037a09fb0f8c5703798c106e91105d417ea20b` — `refine tools drawer and chat header appearance`
**Implementation commit message (EXACT):** `hide routine response status checks`
**Scope:** One tiny frontend-only presentation correction; one focused implementation and test/commit/push cycle. User will decide final acceptance following local testing.

## Problem and desired result

In an already-saved conversation, especially after switching to another window/tab and returning (Alt+Tab), TARVX briefly shows **`Checking saved status…`** and a disabled **`Checking…`** button immediately above the message composer. The status row then disappears, causing a visible vertical jump around the composer/chat. User confirmed the underlying response-history verification is valuable, but explicitly wants **ordinary automatic verification to be silent, with no transient UI banner or layout shift**.

**Do not stop, delay, reschedule, skip, throttle, cache differently or otherwise change the status verification.** This task is only to avoid exposing the benign interim check UI.

## Verified source and trigger

Read current GitHub HEAD before any edit. At the baseline:
- `static/response_regeneration.js`:
  - `resumeChecks()` is called on `focus`, visibility return, online events and restored pages; startup calls `refresh()`.
  - `refreshSnapshot()` sets `needsCheck` and `statusLoading`, applies `syncSendGuard()`, then in the normal, non-cancellation branch calls `showStatus("Checking saved status…")`.
  - `showStatus()` writes `note.textContent`, shows `.regeneration-status` and appends the banner to `chat` if visible; `statusCheckControl()` temporarily labels its button `Checking…`.
  - The script also uses the same banner for **actual generation/edit/cancellation progress, uncertain results, retry/restore actions, failures and meaningful status notifications**.
- `static/style.css` styles `.regeneration-status` as an in-flow flex row with margins. Its presence causes visible layout shifts.
- Existing `tests/browser/regeneration.cjs` covers versioning, unknown outcome and explicit Check status; existing related edit/cancellation suites also exercise critical state transitions.

## Acceptance A — ordinary verification is invisible

- During routine background read-only status refreshes triggered by initial load, reactivation via Alt+Tab/focus, `visibilitychange`, `online` or similar non-user-initiated checks **when no actionable operation is present**, do not show `Checking saved status…`, a `Checking…` button, a transient blank banner, toast, notification or extra reserved layout space.
- When the check finds no issue, it finishes silently and the composer/chat position stays stable. Repeated focus/visibility events must not cause flashes, duplicated elements or transient blank vertical gaps.
- Prefer a very small, state-aware change in `static/response_regeneration.js` at the **routine presentation decision**, rather than global CSS hiding of `.regeneration-status`. Do not mask actual actionable UI, including a `Check status` button that is needed for an unresolved operation.
- Avoid adding any new timers, event listeners or network calls. Do not remove accessibility names/status messaging for actual important operations.

## Acceptance B — genuine operation/recovery UI still works

Do **not** suppress or misrepresent real actionable/protective UI, including:
- Active regeneration and Save & Resend/edit progress, cancellation phases (`Canceling edit…` / `Edit canceled.` where appropriate), explicit failure, unknown result, pending operation, stale/current conversation conflicts, recovery, Retry, Restore draft and user-requested status actions.
- Relevant buttons and notices while a request is genuinely outstanding. Preserve accurate aria/status feedback and keyboard usability in these cases.
- If a *routine* check discovers an actual pending/failed/unknown operation, show the existing meaningful state/action message **as currently warranted**, not the generic interim `Checking saved status…` banner.
- Keep important error notification behavior unchanged; do not turn actual failure into silent success. A recovered or unresolved message must still be actionable or safely locked.

## Acceptance C — absolutely no behavior changes

**Do not alter any underlying functionality:** `refresh()`, `refreshSnapshot()`, `resumeChecks()` triggers, request endpoint, server-side state, polling and cancellation scheduling, abort/epoch safeguards, network parameters, duplicate-request prevention, `needsCheck`, `statusLoading`, `syncSendGuard()` and Send/Retry blocking, editor drafts, versions, response selection, storage, authentication, message persistence, provider routing, New Chat or existing-chat recovery.

The background status GET must still fire under the same conditions as before and handle responses exactly as before. This is **not permission to "fix" or refactor regeneration or recovery logic**.

## Acceptance D — minimal implementation surface

Expected changes only:
- `static/response_regeneration.js` — smallest possible conditional presentation change.
- `tests/browser/regeneration.cjs` or a directly related browser test — add focused no-banner / no-composer-jump assertion on initial load and repeated foreground return, plus safeguards for important active/failed/unknown cases.
- `docs/reliability-error-recovery.md` or an existing directly relevant feature doc — a brief note **only if needed**.

No HTML/backend/CSS change unless truly unavoidable and specifically explained; do not add a global `display:none` rule to hide important notices. No new packages, migration, database changes or unrelated UI changes.

## Acceptance E — verification

1. Open saved conversation with no operation in progress: routine initial verification makes the appropriate existing GET but never exposes `Checking saved status…`/`Checking…` or changes composer vertical position.
2. Switch tabs/windows and return repeatedly (including Alt+Tab), plus visibility and network-online resume: same silent result without a temporary banner or gap. Preserve exact existing number/trigger semantics of checks (no new unexpected GETs).
3. Inject mocked delayed/failed status responses in the existing offline browser test harness: ordinary temporary check remains invisible; an actual failure/uncertain or actionable state retains existing status messaging and Send/Retry protection.
4. Regenerate, switch versions, edit Save & Resend, cancel editing, retry/restore drafts and inspect actual active progress/unknown/success/failure: all relevant warnings/buttons remain visible as before. There must be no false unlocks or silent retry.
5. Browser viewport widths 1648, 1366, 390, 320 and Stealth plus other themes: no overlay, layout jump, hidden action control or composer scroll regression.
6. Run `node --check static/response_regeneration.js` and focused browser tests (`tests/browser/regeneration.cjs` and directly relevant edit/cancellation scenarios). If browser runtime unavailable, mark **NOT RUN**, not passed. Mocked tests are not live integration evidence.

## GitHub permissions and reporting

After receiving explicit Work prompt, modify only this scope on the existing `feature/ui_fine_tuning` branch. Commit with exact message `hide routine response status checks` and push **only** to `feature/ui_fine_tuning`.

Do NOT create/delete branches, change `main`, merge, rebase/reset/force-push, execute migrations, write to databases, change .env or credentials, or bundle MODEL_04/recovery/model routing enhancements.

Return beginning/final HEAD and commit SHAs, changed paths, exact presentation condition changed, pass/fail/not-run test results, verification of preserved background requests/guards, any caveats and push confirmation. Stop after this one cycle. User will test in local TARVX before accepting.
