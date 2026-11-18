# TARVX — PREMERGE_02: tidy the existing-chat recovery hint

**Excel worksheet:** Phase 1, Feature 8 — Loading indicators, failures, retry & recovery. This is a tiny final appearance refinement after the accepted recovery-notice fix. **PREMERGE_02 is a handoff identifier, not Excel Feature 2.**

**Repository:** `FunDood155/ai_api_playground`  
**Existing branch:** `feature/ui_fine_tuning`  
**Verified baseline HEAD:** `5b6bac579b78231b614d9cebd7c6554bdac497f4` — `fix chat recovery notice`  
**Handoff documentation commit message:** `add recovery hint polish handoff`  
**Exact Work implementation commit message:** `tidy recovery hint`  
**Authorized GitHub actions:** Implement, focused test, commit with the exact message, and push **only** to existing `feature/ui_fine_tuning`. **No** edits to `main`, merge, branch create/delete, history rewrite, reset/rebase, force-push or unrelated edits. User controls final Phase 1 merge after local tests.

## 1. User-approved target and motivation

The previous Work fix correctly restored a concise initial recovery warning after existing-chat Enter → immediate F5, made **Close notice** dismiss the entire warning, kept it dismissed after a verified **Refresh chat** and repeated reloads, preserved both submitted and newer draft snapshots, and kept Send/Retry locked while the outcome is unknown. The user **tested and locally accepted that behavior**.

The only requested change now is the small, unobtrusive line shown near the disabled composer Send after the prominent warning is dismissed. In the user's screenshot the hint is too lengthy/tight for the available width. Replace the ordinary (storage-success) hint with this **exact approved text**:

> **Previous send unconfirmed. Refresh to review, or start a new chat.**

The words **`start a new chat`** must be an accessible, genuine hyperlink with `href="/new-chat"`. The period belongs after the link. **`Refresh` is text, not a second new button.** Preserve the meaning: a refresh can show saved history but does not confirm the status of an unidentified earlier request.

**Visual model:** small, muted/low-prominence one-line hint where space permits, matching the current composer theme; optional subtle info icon only if it fits without unnecessary visual noise. The link is visually distinct/underlined or otherwise discoverable, keyboard focusable, usable in all seven themes, with readable contrast. On narrow viewports, **wrap naturally rather than clip, cause overflow or overlap Send/model controls**. Do not shrink font to unreadability. User wants **only this line polished**, not a redesign.

## 2. Code location and minimal intended change

At the inspected baseline:
- `static/chat_page.js` has `showExistingRecoveryStatus(storageFailed = false)` near line 2688. It chooses ordinary text `Previous message status unconfirmed; sending paused.` or the more serious storage failure text `Sending paused. Browser storage is unavailable; copy your draft before reloading.`, using `form.querySelector(".composer-hint")`, `existing-recovery-status` class and `role="status"`.
- `static/style.css` has `.chat-main #prompt-form .composer-hint.existing-recovery-status { display:block; max-width:min(16rem, 48vw); }` near line 2385. Current width can cause unnecessary wrapping at desktop widths. Review the footer layout and change only what's needed to fit the short line without clashes.
- `tests/browser/existing_recovery.cjs` exercises lost acknowledgment, Close/Refresh and repeated reload; update/add focused assertion(s) for exact text and link destination/role, maintaining all existing safety cases.
- `docs/reliability-error-recovery.md` records the distinction between UI dismissal and unresolved request status. Update a short sentence only if necessary for accuracy.

Recommended implementation: Render safe text nodes and an `a` created with `document.createElement("a")` and `href="/new-chat"` (or equivalent safe existing DOM mechanism), **not `innerHTML` with interpolated untrusted data**. Keep the current `role="status"` and ensure normal screen-reader reading and keyboard navigation. Prefer to change only `static/chat_page.js` and a small scoped rule in `static/style.css`, with directly related tests/doc if useful. No extra dependencies.

**Storage failure exception:** When `storageFailed === true`, **retain the existing truthful browser-storage failure warning**, including the suggestion to copy the draft before reloading. Do not replace this with the normal short hint and imply the draft is safely preserved. A link may be offered only if that cannot mislead about potential draft loss.

## 3. Must preserve intact

1. No modification of `outcomeUnknown`, sessionStorage outcome/draft records, `noticeDismissed`, cancellation, recovery request identity, or safety timers just to render this line.
2. **Send, Retry, Quick Prompt/Auto Repeat and other actions remain guarded** while this same existing-chat request is unconfirmed. A link to New Chat is navigation only; it must not silently resend the original message or unlock the uncertain conversation.
3. Clicking `start a new chat` navigates through TARVX's existing New Chat route and normal unsent-draft/navigation protection (if any). Do not bypass a guard or silently erase an unsent draft; the unresolved record in the old chat must remain intact so returning stays protected.
4. Preserve existing prominent **Connection interrupted / Close notice / Refresh chat** implementation, including the guarded owner/conversation-checked refresh and repeated F5 dismissal, and preserve New Chat's separate first-send recovery receipt flow untouched.
5. Preserve normal Send, model routing, fallback, regeneration/edit/version history, copy, exports/dashboard, sidebar changes, themes, mobile composer functionality and all login/ownership guards.
6. Do not touch .env, database, migrations, backend RPCs, provider calls, or the optional future existing-chat UUID recovery protocol.

## 4. Focused verification and acceptance

- Existing-chat interrupted POST, then Close: prominent warning disappears and ordinary short inline hint appears with **exact approved text**, the **`start a new chat`** portion is an actual `/new-chat` anchor, focused by Tab and visually distinguished.
- Verified Refresh chat and subsequent F5: warning remains dismissed, hint and link remain correct; unsent text and submitted snapshot remain available; Send/Retry still disabled. No new POST is sent.
- Click link: New Chat opens normally; returning to original unresolved conversation retains its guard and any stored draft. Respect any normal navigation warning.
- Storage unavailable case: keep accurate warning that the draft may not survive reload; no false persistence claim.
- Narrow mobile 320px/390px, normal desktop and relevant seven themes: line preferably single at desktop, wraps cleanly on mobile, no horizontal overflow/clipped controls/unreadable text.
- Existing known-good recovery browser tests (especially `tests/browser/existing_recovery.cjs`), New Chat receipt tests and basic composer UI remain unchanged behaviorally. Run appropriate Node syntax and focused test commands when possible. If Chromium cannot start, say browser tests **NOT RUN** rather than pretending they passed.
- The user will test locally; no merge authorized in this task.

## 5. Work execution and report format

Read this handoff and check latest branch HEAD. Implement this **one tiny UI refinement** only. You are explicitly authorized to commit and push to `feature/ui_fine_tuning` with the **EXACT lowercase, casual commit message**:

`tidy recovery hint`

Do not change that commit message or invent a replacement. Stop after the focused change is pushed; the user decides local acceptance and final Phase 1 merge separately.

**Report exactly in this compact, user-friendly order** (fill actual values, never claim success if failed):

> **Successfully implemented and pushed.**  
> **Feature:** 8 — Compact recovery status and New Chat link  
> **Commit message:** `tidy recovery hint`
>
> **Changes:** [One or two short everyday-language sentences about visible behavior.]  
> **Database / Flask:** [No changes needed, or exact required adjustment.]  
> **Testing:** [Very short genuine PASS / NOT RUN / remaining local check summary.]

No lengthy changed-file lists, code dumps, line-by-line summaries or technical logs in the normal report. **If blocked or untested, state it directly**. Include the final commit SHA/link briefly after the commit message or in the testing line if convenient, so Main Chat can verify the actual pushed revision. Stop after reporting.
