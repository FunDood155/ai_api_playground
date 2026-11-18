# TARVX — PREMERGE_06: Tools closing safeguards + missing JavaScript function

**Scope:** Final **planned** pre-merge regression correction for Phase 1. This handoff combines two closely related failures in the Tools / Models & Fallback UI. **PREMERGE_06 is the handoff identifier, not a worksheet feature number.** Do not treat it as proof Phase 1 passed local acceptance.

**Repository:** `FunDood155/ai_api_playground`  
**Existing branch:** `feature/ui_fine_tuning`  
**Inspected branch baseline:** `cd7b430d338f95840d45e9091b8a21f565ac50a4` — `fix stuck chat send`  
**Handoff-document commit message (exact):** `add final tools bugfix handoff`  
**Work implementation commit message (exact, lowercase):** `fix tools save warning and js error`  
**Permissions:** Work may inspect current branch, implement only the scope below, test, commit with the exact Work message, and push **only** to existing `feature/ui_fine_tuning`. No `main` changes, merges, branch creation/deletion, resets/rebases, force pushes, database writes/migrations or .env changes. The user authorizes this one combined focused fix; **merge needs separate user approval after local verification**.

## 1. Why we need this — confirmed observations

User experienced widespread inability to send in existing chats; after previous Enter → F5 recovery, we added the separate Read-only Recovery Status endpoint and Resume chat (`09fa146c`, `cd7b430d`). On local acceptance, the user still couldn't send and saw Tools reopening. Analysis of *their actual browser Console* found:

- Browser state on an existing chat: `sendDisabled: true`, `busy: false`, `unknown: false`, `modelBlocked: true`, `chatGuard: false`. **Therefore the current Send blocker was model configuration/review, NOT the local interrupted-chat lock.**
- Tools / Models & Fallback shows `Custom` with **three selected recipients** and `Review recipients and Save global settings before sending.`. Save button: `Review & save settings`. This is potentially **an outstanding review of a saved route**, *not necessarily unsaved changed values*.
- Existing chat's Send remains blocked by `customReviewRequired()` when the cross-provider plan hasn't been recorded as reviewed in the current tab. Tools can close without acknowledging/clearly surfacing the blocker, leaving users confused in chat.
- Browser repeatedly throws **`Uncaught ReferenceError: geminiOnlyPlanBlocked is not defined`** at **`static/prompt_automation.js:96`** in `sync()`, triggered by its MutationObserver / event scheduling. Latest branch has one call to this symbol and **no definition**. That repeated exception can interrupt Auto Repeat/Quick Prompts UI updates; it is not, by itself, proven to be the direct cause of the model Send blocker.
- Later Network screenshot showed **green HTTP 200** for visible endpoint requests; prior Flask HTTP 503 and an earlier HTTP 500 should NOT be mistaken for current errors. Read-only Supabase inspection found the `prompt_tools` column, check constraint, and valid JSON shapes already exist; **no migration should be run**.

**Goal:** Users must never be surprised by a locked Send after editing/leaving Tools. Save/review requirements must be surfaced at Tools closing and in the composer, without bypassing consent/ownership checks. Eliminate the undefined JS reference and its repeated Console exceptions. Do not undo or blame the newly completed Resume chat fix.

## 2. Fix A — Tools must handle unsaved edits and required recipient review

### A1. Consistent closing behavior

1. Inspect the current central Tools drawer implementation in `static/prompt_automation.js` `showTools()` / `window.tarvxTools.close`, close X, Tools toggle, backdrop, Escape, sidebar transitions, modal/tour/workspace paths and responsive drawer behavior. The drawer is shared by Models & Fallback, Quick Prompts, Auto Repeat, Export and other tools. Fix **user-initiated close paths**, not just X. Avoid repeated dialogs and accidental focus loss. Preserve working sidebar, canvas, dialog, focus trap, narrow-mode inertness and overflow restoration.
2. **Clean state:** With no unsaved Tools editor changes and no outstanding recipient review, close immediately, no popup.
3. **Actually unsaved Models & Fallback changes:** Before closing, show a compact accessible modal with three explicit decisions:
   - **Save changes** — execute the existing real `saveFallbackSettings()` validation, recipient consent and server save/verification. Close **only if the save is confirmed**. Failed/unknown save keeps editor and draft intact, displays accurate error and offers reload/review; never claim success.
   - **Discard changes** — restore last known *verified saved* route/mode/limit/backup order rather than leaving invalid staged values or calling the backend to save; if current saved state is stale/uncertain, obtain a fresh owner-checked read and fail closed if it cannot be verified. Chat draft, account keys, historical conversations and saved server data must remain unchanged.
   - **Keep editing** — dismiss prompt, remain in Tools, retain staged values and focus.
   A small dedicated tri-choice dialog using existing styles is acceptable; the existing binary `tarvxConfirm` alone cannot express all three options. Do not extend it into a global modal framework. Prevent double-confirmations and repeated saves on rapid close clicks. Don't hide or discard during in-progress saves.
4. **Review-only (saved Custom order, no unsaved edits):** Treat separately from dirty edits. If cross-provider recipient review is still outstanding, display a clear close-time explanation and controls **Review & save**, **Close anyway** and **Keep editing** (or equivalent compact choices). Review & save reuses the established privacy/recipient confirmation and authoritative settings workflow. **Close anyway** is allowed — not an inescapable drawer — but must leave Send blocked with a **clear persistent composer-level reason and a direct way to reopen Models & Fallback**. This step must **not** invent an implicit user consent, auto-approve the route, force Save, or silently alter the saved model order. If order is single-provider and no custom review required, close normally.
5. **Stale/invalid/global settings inaccessible:** Don't treat these as unsaved edits requiring forced server writes. Give a short accurate reason and allow navigation away without erasing user drafts or pretending sending is safe. If Send remains paused, provide actionable composer feedback to reload/review. Do not trap users in the drawer due to network failures or invalid permissions.
6. **Other Tools staged changes:** Do not silently discard unsaved Auto Repeat fields (`dirty` in `static/prompt_automation.js`) when closing. Present appropriate **Save / Discard / Keep editing** handling with its current per-conversation configuration, or a clear "keep editing/close without saving" warning if its current semantics cannot guarantee a save; explicitly test no loss. Quick Prompt editor already has its own modal; preserve its cancel/save behavior and ensure shared drawer closing cannot silently erase its still-open unsaved editor. No need to redesign these features.
7. When a modal/tour/workspace interaction, viewport change, or programmatic tool transfer requests closure, prevent unsafe silent discard but **do not trap the UI**. Ensure pending changes remain available, and any close that cannot safely show a dialog leaves the state intact with clear feedback. Do not turn viewport resizing into an unexpected save prompt. Stop and report if a close path cannot be made safe within this scope.

### A2. Visible and actionable Send-blocked state

8. On normal existing **and New Chat** composer, when Send is blocked **specifically** by unsaved changes, unreviewed Custom recipients, stale settings, missing key/model availability, etc., display a concise adjacent reason and functional **Review settings** control opening Tools → Models & Fallback; do not make users guess from an inert Send button. Keep it subtle, unobtrusive, responsive to 320/390px, and independent of the existing `Previous send unconfirmed…` recovery hint.
9. Distinguish **save needed** from **review needed**, from **status unavailable**, and from **recovery/cancellation running**. Do not mislabel review-only as unsaved edits. Remove/update the reason promptly after verified Save/Discard or route refresh, so Send becomes available if all *other* existing guards allow. No unconditional `sendButton.disabled = false`.
10. Pressing Enter or the Send control while a model gate blocks submission must not silently send, pop unrelated UI, or leave the user with no explanation. If it opens Tools, explicitly identify the reason and correct settings section; retain typed draft. Don't override the more important interrupted-send/recovery warning.
11. **No bypass of cross-provider privacy consent.** Existing model routing signatures, revision checks and server-side routing authorization remain authoritative. Don't auto-consent just to unlock Send, don't force-revert saved settings, and don't persist "reviewed" across unrelated account/model/key revisions. Preserve Automatic, Custom and Off semantics, caps 3/6, allowed eligible providers and workspace attachments.

## 3. Fix B — `geminiOnlyPlanBlocked` ReferenceError

12. Inspect `static/prompt_automation.js`, `sync()` near line 96, `Auto Repeat` enable/disable policies, the current saved effective recipient plan, routing updates and existing test/docs. Define or correctly replace the missing `geminiOnlyPlanBlocked()` guard based on the **actual intended feature policy** (e.g., when retry-once must not apply to a Gemini-only/noneligible route); do not simply add `return false` or remove the guard to silence errors. Preserve the existing rule: retry once only after a *confirmed safe transient failure*, not for unknown/transport/provider delays, with no duplicate sends.
13. Ensure scheduled `sync()` can complete without repeated errors after load, MutationObserver attribute changes, routing/model/key update, opening/closing Tools, normal Send and Auto Repeat state transitions. No retry or Send toggles become permissive due to this repair.
14. Cover three model modes (Automatic, Custom, Off), providers (Gemini/Groq/OpenRouter where relevant), 3/6 attempt plans, valid/invalid saved settings and Auto Repeat `retry_once` checkbox disabled rules, plus Quick Prompts and active sequence regressions. If actual policy conflicts with current code/comments, **stop and report rather than weaken provider safety**.

## 4. Exact focus / preserved behavior

Likely affected paths:
- `static/prompt_automation.js` — shared Tools open/close flows, pending Auto Repeat fields, missing `geminiOnlyPlanBlocked`, finish/stop/sync.
- `static/chat_page.js` — expose only the minimal safe model-dirty/review state and saved-route operations to central close guard; actionable composer hint.
- `templates/index.html` — a compact dedicated 3-choice dialog and/or small composer affordance only if needed.
- `static/style.css` — small, scoped responsive styles.
- `tests/browser/mixed_fallback.cjs`, `tests/browser/prompt_automation.cjs`, `tests/browser/smoke.cjs` (and affected Tests only) — focused synthetic scenarios.
- `docs/reliability-error-recovery.md` or relevant existing Tools docs — short explanation of when closing warns and why Send can pause.

Do not invent a new global settings framework or change data schemas, Flask routes, provider clients, tokens, Supabase RPCs, request receipts, identity model or unrelated UI. Preserve existing New Chat receipts, per-chat Resume recovery, drafts, regeneration/edit/cancel, search, routing, themes, sidebar, keyboard shortcuts, tools drawer, account isolation, automation and conversation history.

**Separate unfinished issue:** Earlier generic Flask HTTP 500 is still unexplained. Do not report it fixed unless independently reproduced and verified. If it recurs in local acceptance, flag it as separate merge blocker.

## 5. Required tests / acceptance

1. **Clean close:** All close inputs work without prompt when Tools state is clean; desktop and mobile drawer behavior intact.
2. **Dirty fallback:** Change primary / re-order backups / add-remove backups / switch mode or attempts, try X, toggle, Escape and backdrop; tri-choice appears. Keep editing preserves; Discard restores last saved state and draft; Save confirms or stays open on failure; no silent data loss, double POST or false success.
3. **Saved but unreviewed Custom:** With *no staged changes*, three cross-provider recipients and empty review for the current account/tab, closing explains why sending would pause. Review & save uses existing recipient confirmation; Close anyway works but composer displays actionable "Review model recipients" reason. After verified save, Send unlocks unless a separate guard is active.
4. **Existing chat and New Chat:** Typed draft preserved throughout. Send never fires before verified recipient requirements, even if user presses Enter; after review it sends normally when eligible. No unwanted Tools reopening or silent disabled button.
5. **Other Tools edits:** Auto Repeat dirty fields are not lost without an explicit choice; Quick Prompt editor isn't silently discarded. Quick Prompts send and Auto Repeat continue to behave within their safety rules.
6. **JS exception:** Launch page, open/close Tools, toggle Auto Repeat retry option, change routing, and run synthetic DOM mutations: **no `geminiOnlyPlanBlocked` ReferenceError** or repeating error flood, and `sync()` updates controls correctly.
7. **Security/unsafe states:** Stale revisions, invalid model, 503/500 settings request, cross-provider consent Cancel, concurrent save, provider key change, active Auto Repeat, active edit/cancellation and interrupted-chat `unknown` never silently enable Send or clear another guard.
8. **UI:** Seven themes (where browser coverage exists), desktop + 390/320px, keyboard focus restoration, accessible labels, modal escape/close treatment, no oversized controls or composer overlap.
9. **Regression:** Test PREMERGE_05 Resume Chat (two read-only checks + risk acknowledgement), unafflicted existing chats, New Chat, no duplicate attempts, routing/3-6 caps, quick/auto tasks, drafts.

Run `node --check` for affected JS, focused offline browser tests (Playwright/Chromium if available), and `python tools/run_tests.py --quick` / related Python tests as appropriate. If browser cannot run, report **NOT RUN**, do not claim local UI verified. Do not send repeated real prompts or mutate user's live database for testing.

## 6. Execution and completion report

1. Work 3 checks the current `feature/ui_fine_tuning` HEAD first, reads this complete file and latest relevant code.
2. Implement **only** Fix A (close/save/review feedback) + Fix B (missing JS function), without expanding into a UI redesign.
3. Commit and push to **only** `feature/ui_fine_tuning` using exact all-lowercase message: **`fix tools save warning and js error`**.
4. Stop; **Main Chat and user** review actual changed files, test locally, and separately decide whether Phase 1 may merge. This is the **final planned** handoff, **not a promise that an undiscovered regression cannot need another fix**.

Use the compact report:

> **Successfully implemented and pushed.** (only if true)  
> **Feature:** 8 — Final Tools and Send regression correction  
> **Commit message:** `fix tools save warning and js error`  
> **Commit:** [actual SHA/link]
>
> **Changes:** [one or two sentences about closing warning, composer feedback, undefined-function fix.]  
> **Database / Flask:** [None, or explicitly state an unexpected blocker.]  
> **Testing:** [short actual PASS/NOT RUN summary, plus local checks remaining.]

If blocked, begin with **Blocked; not pushed**, give the real blocker plainly, and do not commit partial implementation. **No Phase 1 merge authorized.**
