# TARVX — PREMERGE_01: fix sticky existing-chat recovery notice

**Worksheet area:** Phase 1, **Feature 8 — Loading indicators, failures, retry & recovery** (final pre-merge refinement). This handoff ID is **not** an Excel feature number.

**Repository:** `FunDood155/ai_api_playground`  
**Existing branch:** `feature/ui_fine_tuning`  
**Last verified starting HEAD:** `4b433cab753773fa822bd9212c50a947b273015a` — `Tighten sidebar search spacing`  
**Handoff document commit message:** `add chat recovery fix handoff`  
**Work implementation commit message (EXACT, all lowercase):** `fix chat recovery notice`  
**Branch permissions:** Implement/commit/push **only** on existing `feature/ui_fine_tuning`. No `main` changes, merges, branch creation/deletion, resets, rebases, force pushes, unrelated edits or database actions. The user will review local tests and authorize the eventual Phase 1 merge separately.

## 1. User-observed bug

On **an existing conversation**, press Enter to submit a message and immediately press F5 while the POST/AI reply is still processing. The message/reply may save successfully, but the browser loses a reliable confirmation. TARVX displays a prominent notice with `Outcome not confirmed`, `Close notice` and `Refresh chat`. The current `Close notice` **only collapses** the explanation to a persistent second bordered warning with `Show recovery details`. `Refresh chat` fetches a fresh owner-checked HTML page and reloads, but the per-tab unresolved record recreates a notice indefinitely. Further F5s do not dismiss it. The user provided screenshots of both states.

**Desired behavior:** one concise, plain-language notice for each newly interrupted existing-chat request, with **Close notice** and **Refresh chat**:
- **Close notice** removes the *entire prominent notice*, not just its expanded explanation.
- **Refresh chat** performs the existing guarded read-only refresh/reload. If it gets a valid matching owned page and actually navigates, the prominent notice remains dismissed in that tab afterward; repeated F5 does not resurrect the same warning.
- A new **separate interruption** may show the notice again; closing a prior notice is not a global account setting.
- The saved or unsent draft remains intact. No multi-step technical recovery disclosure or second boxed warning is forced into view. An unobtrusive, accessible status near the disabled Send control may explain the unresolved lock without recreating a large notice.
- No automatic provider call, resend, retry or database mutation on dismiss/refresh.

**Suggested brief initial copy:**  
`Connection interrupted`  
`We couldn't confirm whether your last message was sent. It may already be saved. Refresh the conversation to review it before sending again.`  
Buttons: `Close notice` and `Refresh chat`. Avoid claiming “network lost” with certainty when the trigger is F5.

## 2. Confirmed source behavior / why this is not simply a banner bug

Reinspect latest branch HEAD and relevant recent commits before editing. At inspected baseline:
- `static/chat_page.js` `showRecovery(readyToReview = false)` (roughly lines 2690–2885) builds both `.existing-recovery-explanation` and persistent `.existing-recovery-lock`. The `close.onclick` toggles `existingNoticeCollapsed` and swaps the button between `Close notice` and `Show recovery details` rather than removing the entire notice.
- Existing `refresh.onclick` performs a guarded no-store, no-redirect, abortable owner/conversation/page-token-checked GET and `location.assign` after verified refresh. It calls `rememberDraft(true)`, so reloading restores `unknown` state and the box returns.
- `readDraft` and `rememberDraft` use `sessionStorage` `chat-draft-v1:<user id>:<conversation id>` and protect the submitted draft plus any newer edited draft. The restore path around lines 3007–3020 re-renders recovery on an unresolved stored record.
- `docs/reliability-error-recovery.md` explicitly records the limitation: normal **existing-chat sends lack a durable client request UUID** acknowledged before provider execution. Fresh history alone cannot conclusively bind saved messages to an interrupted POST. The earlier “safe” approach intentionally preserved a sticky lock.
- `tests/browser/existing_recovery.cjs` currently **asserts** the old collapse-and-retain box behavior, and must be adjusted to the new visual contract **without removing its no-duplicate-send checks**.

Do not confuse this with first **New Chat** recovery. That path has a separate receipt mechanism and must remain unchanged.

## 3. Critical distinction: visual dismissal is NOT operation resolution

**Invariants — must preserve, even if a saved response is plainly visible on screen:**

1. Closing a notice or refreshing a valid page **must not** change `outcomeUnknown` from true to false, delete the unresolved recovery record, pretend the message was saved/failed, synthesize a request ID, or re-enable Send, Retry, Quick Prompts/Auto Repeat or other unsafe actions.
2. **No duplicate POST** may follow an ambiguous original POST solely due to Close, Refresh, F5, browser Back, focus change or tab revisit. Existing backend pending/ownership/replay/cancel guards remain authoritative.
3. The user must not be left with a silent disabled Send button. When an unresolved lock persists after dismissal, provide **one concise, low-prominence, accessible inline indication near the composer/Send** such as “Previous message status unconfirmed; sending paused.” It is not a modal/large recovery card, and it must not falsely offer Retry, Start fresh or “safe to send” actions. Existing feature/Tools status UI must not be shifted dramatically.
4. Preserve both the submitted message snapshot and any newer user-typed unsent draft; avoid destructive sessionStorage cleanup. Do not alter another conversation's or another account's storage. If sessionStorage cannot persist dismissal, keep conservative safety behavior and truthfully report that persistent dismissal cannot be guaranteed in that browser; never use persistence failure as permission to resend.
5. A failed/timeout/non-HTML/foreign-user/mismatched conversation/invalid-token GET is **not** a successful refresh. Preserve the existing guarded behavior and show a brief failure note while the current notice is still open; if the user explicitly closes it, dismissal should work without unlocking.
6. Avoid resetting a user-dismissed notice when an unrelated routine render, status event, focus/visibility event, updated draft, or ordinary F5 occurs. Only a genuinely new interrupted request should reset the per-request dismissal state. No repeated banners for the same unresolved record.
7. Keep the existing recipient, key/fallback, one-send Dropbox, signed-in ownership and request-error safeguards unchanged. Do not add database columns/RPCs, guess saved status by text/time/order, or implement the separately deferred durable existing-send receipt feature.
8. The user accepts hiding the large warning; do not misrepresent that as resolving/clearing an uncertain request. Remain explicit about the limitation in docs and final report.

## 4. Minimal implementation plan / scope

- Prefer **small, local changes in `static/chat_page.js`**, adding a per-existing-conversation **dismissed/seen visual state** to the existing tab recovery record (e.g. `noticeDismissed` or similar). Persist it atomically with `unknown` and draft snapshots via the current `rememberDraft` path. Rehydrate it on reload in the current conversation only. Preserve backward compatibility: legacy records with only `noticeCollapsed` remain unresolved and can show one dismissible notice; do not blindly unlock/migrate their outcome.
- Keep a per-document “notice dismissed” guard so the UI doesn't re-open due to `showRecovery` or a delayed completion event. Ensure that a newly interrupted message starts a fresh visible notice and has its own submission-bound dismissal state; if local state cannot distinguish two submissions safely, fail closed rather than conflate requests.
- Change `Close notice` to hide/remove the entire prominent `.existing-chat-recovery` block and persist the dismissal flag, while keeping underlying send/retry lock.
- On successful `Refresh chat` verification, persist dismissal before `location.assign`; verify the persisted flag and don't navigate with a false assertion of successful dismissal if browser storage is unavailable. Preserve the existing no-store/owner-token-conversation checks, 8-second bounded GET and race guards. Refresh is **read-only** and does **not** prove delivery.
- Render one compact, accessible **status near disabled Send** while the unresolved request remains (only if there isn't an equivalent existing status). Avoid intrusive dialogs/large boxes, redundant “technical recovery details,” new toast loops, CSS spacing jumps or overlay collisions.
- If strictly required, make a tiny corresponding `static/style.css` change scoped to the recovery status; preserve all 7 themes and mobile widths. Do not change sidebar spacing (Work 3's earlier one-line adjustment), the rest of the composer, provider routing, regeneration or edit-cancel messages.
- Update only directly related tests and `docs/reliability-error-recovery.md` to reflect the new **display-only dismissal** contract, keeping explicitly documented inability to correlate an original unknown existing-chat POST.

**Not permitted:** migrations, Supabase writes, .env edits, new packages, account-wide recovery redesign, backend request-ID contract, changing New Chat receipt flow or safety fences, automatically clearing an unknown operation, silently enabling retry/Send, touching `main` or bundling Phase 2 work.

## 5. Focused acceptance tests

1. **Interrupted existing-chat send (Enter then F5):** one concise notice, complete draft preserved, Send/Retry blocked when unknown. Check even when server has already saved a response but the client missed its acknowledgment. Must not claim “sent” or “failed” from history alone.
2. **Close notice:** entire bordered notice disappears; not replaced with another prominent panel. An unobtrusive readable status remains near disabled Send. No new POST; original and newer draft retained.
3. **Repeated F5 after Close:** same notice stays dismissed in the tab. Send/Retry remain blocked until *real* authoritative recovery, not presentation state.
4. **Refresh chat:** valid owner/conversation/token checked GET, then navigation; initial prominent notice does **not** come back after reload or additional F5. No provider request, duplicate POST or lost newer draft. If refresh fails, retain safe current state and show nonmisleading failure; user can still close the notice.
5. **Fresh distinct interruption:** after a genuinely authorized new send, a **new** interrupted operation shows one new notice (do not suppress it because of an unrelated earlier dismissal).
6. **Negative security:** foreign/missing HTML identity, wrong conversation, malformed page, delayed GET after navigation or logout, failed storage writes, old legacy recovery records, multiple tabs, browser Back. No cross-conversation or cross-account state leak, no false unlock or re-send.
7. **Existing New Chat recovery:** first-send receipts, `Start fresh`, draft preservation, unknown locks and five-second first notification unaffected.
8. **Regression sweep:** normal successful send and confirmed backend failure Retry, current multi-provider regeneration/edit/cancellation, Auto Repeat, user prompted draft preservation, search/sidebar and updated compact search spacing unchanged.
9. **Responsive and keyboard:** 320px/390px mobile + desktop, all themes where practical, accessible names/focus and no overlapping composer controls. No noticeable extra composer jump.

**Automated testing:** update `tests/browser/existing_recovery.cjs` to reflect dismissal and repeat-refresh tests; update any related `new_chat.cjs` checks only if genuinely impacted. Run relevant focused Python tests (`python tools/run_tests.py --quick` or relevant tests), JS syntax checks and browser scenarios where runtime permits. Report exact commands/pass/fail/skips; mocked tests do not establish live provider/Supabase safety. User will do the important live manual F5 scenario. If Chromium unavailable, mark browser tests **NOT RUN**, not PASS.

## 6. Work instructions / permissions / completion report

This handoff is an **approved, focused Work 3 implementation** after the user passes the accompanying Work prompt. Inspect branch and HEAD again. Implement only the narrow visual recovery adjustment and directly related tests/docs. **Commit with the exact lowercase casual message:**

`fix chat recovery notice`

**Push only to `feature/ui_fine_tuning`** after tests, if within this authorized scope. No other GitHub writes, no merge to `main`; the user controls the merge and will decide it only after local acceptance.

Report:
- Starting and final commit SHA; list changed files and precise behavior.
- Screenshots if the Work environment supports them; otherwise identify visual checks that remain local.
- Test commands/results, security invariants, and any unresolved limitations.
- Clear distinction **notice dismissed** vs **request outcome verified**.
- Confirm no migrations, no provider invocations during tests, no unrelated changes, and no merge.
- Stop for Main Chat and user's live F5/close/refresh acceptance. This is intended as the **last Phase 1 change** before a separately approved merge. 
