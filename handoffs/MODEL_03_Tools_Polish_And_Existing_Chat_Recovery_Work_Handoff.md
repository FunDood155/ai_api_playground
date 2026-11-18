# TARVX — MODEL_03: Tools Panel Final Polish + Existing-Conversation Stale Recovery

**Status:** User-approved requirements for handoff preparation; Work implementation is authorized ONLY by the user's accompanying explicit Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing branch:** feature/ui_fine_tuning
**Inspected starting HEAD:** 6cf244edfdb9bb074bd1c0980133a13386213072 — `refine automatic and custom fallback controls`
**Prior dependencies:** UI_08 at `68d4c3fb...`, UI_09 at `645b24c1...`, MODEL_02 at `6cf244ed...`. Work MUST confirm these exist on the latest branch before starting.
**Implementation commit message (EXACT):** `polish tools controls and chat recovery`
**Cadence:** One focused implementation, one commit and push to the existing feature branch only, then user local acceptance. This handoff intentionally combines five approved cosmetic/interaction refinements with one tightly scoped UI_09 follow-up bug.

## 1. User evidence, decisions and boundaries

The user tested MODEL_02 in local Chrome/TARVX Stealth, supplying full-window and cropped screenshots of the Models & Fallback drawer in Automatic and Custom. Automatic model ordering and six-row list are liked and must not be reworked. The user approved ALL FIVE refinements below, including actual drag reordering. Explicit saving (NOT auto-saving) is reaffirmed.

Separately, the user supplied two local screenshots of **an existing saved conversation** (not a fresh New Chat): after sending a prompt, switching browser tabs, returning and following `Refresh chat`, TARVX showed a red `Check your message` notice with `Try again` / `Close` even though the submitted user prompt and a successful AI response were already visible in the same conversation. The unwanted warning could encourage duplicate API use. The screenshot demonstrates stale or misleading recovery UI; it does **not** establish the cause of the lost acknowledgment, that the browser actually timed out, or proof of a request ID.

Two distinct recovery paths exist: UI_09's durable receipt for first sends from New Chat, and an older `showRecovery(readyToReview)` flow for **existing conversations**. Do not label this an unsolved first-New-Chat migration problem. At user testing, the UI_09 receipt schema had been confirmed installed (two nullable columns, unique index, check constraint and existing `messages.reply_to_message_id`); Work should verify current environment rather than replay any migration.

## 2. Approved refinement 1 — icon-only Tools opener (Acceptance A1)

Replace the literal `Tools` label on `#tools-toggle` in the chat toolbar with a compact **sliders-horizontal** / adjustment-sliders icon (NOT gear, wrench, key, or rotating spinner). Reuse existing inline SVG conventions; no icon library/dependency. Keep the original control ID, click handler, drawer behavior, current position and responsive geometry. Native `title="Tools"`, accessible `aria-label="Tools"`, `aria-expanded` and `aria-controls` must remain accurate. Visible focus indicator, hover/pressed state and comfortable touch target in all themes; never render an ambiguous icon without a label.

Do not change the Tools sidebar's `Tools` heading, Close control, Tools keyboard behavior (`Alt+R`), drawer modal/inert controls, or right-side alignment beyond what this button needs.

## 3. Approved refinement 2 — align the five Tools disclosures (Acceptance A2)

Visually align the left edge, disclosure triangle/chevron, heading baseline, divider rule and spacing of:
- `Models & Fallback`
- `Quick Prompts`
- `Auto Repeat`
- `Export Conversation`
- `Keyboard Shortcuts`

The present `#fallback-settings` has custom padding and `.export-menu` has a special summary override; unify them with small scoped CSS in the existing drawer. Maintain accessible native `details/summary` disclosure and open/closed state, focus and each section's functionality. Do not reflow unrelated content or modify the chat composer layout.

## 4. Approved refinement 3 — concise visible provider warning (Acceptance A3)

In the compact Automatic/Custom preview, replace the visually noisy full inline phrase `Cross-provider context sharing. OpenRouter data policies apply.` with a short unobtrusive, accessible warning such as `Cross-provider sharing · View data policies`. If only OpenRouter is relevant, accurately mention upstream policies; if the route is single-provider without OpenRouter, do not falsely imply cross-provider sharing. The `View data policies` affordance should open/focus the already existing `#fallback-provider-details` disclosure rather than navigate away or fabricate a policy.

**Critical:** Do NOT conceal material recipient/privacy/consent information or depend on color/icon alone. An informative compact visible warning must still appear for a mixed-provider plan or relevant upstream data-use policy, including before Save/Send. Preserve the full recipient order, provider/key-source/quota details, OpenRouter/NVIDIA notice and external sharing explanation in the existing accessible details, and preserve the composer-side recipient/risk information. Exact provider review, consent, revision binding and server-authoritative routing are untouched. Do not silently turn a privacy warning into a purely decorative icon.

## 5. Approved refinement 4 — compact Custom drag reordering (Acceptance A4)

The user expressly chooses **draggable backup cards instead of visible Up/Down arrow buttons**. Implement a small dedicated drag handle on each *backup* card, preserving each native model `<select>` and Remove. Do NOT allow the primary to be dragged or change its role. Compact the backup card vertical padding/gaps so Backup 1/2 do not have the excessive whitespace seen in the screenshots. Maintain a visible clear drop/reorder indicator.

- Drag should originate ONLY on the handle; clicking/selecting the model, scrolling the narrow drawer, and Remove must not accidentally reorder. Desktop pointer and mobile/touch must be supported without introducing third-party drag libraries. Treat small pointer movement as normal tapping; do not block ordinary vertical drawer scrolling without an intentional drag.
- Provide a **real keyboard equivalent** on the handle (e.g., focused handle + `Alt+ArrowUp/Alt+ArrowDown`), with discoverable `aria-label` and `title` instructions and visible focus; no mouse-only feature. If a robust handle-based touch/keyboard implementation is not feasible without a library, retain existing accessible reorder fallback instead of shipping broken dragging, and report that limitation; do not falsely claim full acceptance.
- Moving a card changes the staged ordered **values**, not just its DOM appearance. Correctly renumber Backup 1..5 and update selections, Remove labels, accessibility descriptions, preview and dirty state. Do not duplicate, lose, reset or silently truncate models; preserve current one required Backup 1, optional Add backup, 3/6 cap and explicit 6-to-3 removal requirement.
- Reorder must remain UNSAVED until the user explicitly confirms Save global settings. Never POST on drop or reorder. Persistence across reload should happen only after a confirmed saved plan. Restoring/closing without saving should follow current staged global settings protections.
- Preserve selection restrictions, provider eligibility, stale settings/keys, in-flight Send/Auto Repeat locks, consent review and order revision checks. No model-routing policy changes.

## 6. Approved refinement 5 — explicit Save UI states (Acceptance A5)

Keep `#fallback-save` anchored in the same drawer location and visually stable; **no auto-save** and no disappearing/reappearing button. Use existing TARVX theme accent (similar to the composer Send button) when a valid, modified plan is ready to be explicitly saved. After a verified successful save, show the subdued state/label **`Saved globally`**, with a check icon if useful. When a change is staged and valid, label **`Save global settings`** and highlight the action. Saving, invalid config, stale tab/revision, locked operation, permission failure and unconfirmed result must have accurate, visually distinct accessible statuses; NEVER show `Saved globally` for a failed/uncertain save or for unsaved settings.

Important edge: Custom recipient review may still be required even without a changed model list; do not display a misleading saved/ready status when privacy review is outstanding. Keep the existing full recipient confirmation and one authenticated CAS `POST /models/settings`. The only behavioral change here is how the button/status reflects existing dirty/review/save state. Do not alter server routing, quotas, provider eligibility or global account persistence. A dirty plan continues to block sending as before.

## 7. UI_09 follow-up — existing-conversation stale recovery (Acceptance B)

### Reproduction

1. Open an **existing** saved conversation with a normal composer draft.
2. Submit one prompt. Simulate or reproduce delayed/lost POST acknowledgment while the server may actually complete the stored prompt+linked answer; switch tabs and return.
3. Existing `showRecovery()` shows `Connection interrupted` and `Refresh chat`.
4. After refresh, `showRecovery(true)` displays `Check your message` with `Try again` / `Close` even when the same new prompt and AI reply are visible. This is a false *impression of failure* and an unsafe invitation to resend.

### Required correction

- First, inspect the exact existing-conversation request/acknowledgment flow and the available durable identifiers. **Do not infer successful completion from matching prompt text, title, timing, most recent message, visible DOM alone, a newer unrelated reply, or the fact a GET returned 200.**
- Where an original prompt ID or an equally reliable server-side request identity is already demonstrably bound to the interrupted attempt, allow a **bounded, authenticated, owner-scoped, read-only** status reconciliation checking the *same* prompt status and exactly one linked completed AI reply. On authoritative success, automatically clear the stale notice/lock without replaying the message or discarding a newer unsent composer draft. Explain a known failure accurately and keep existing explicitly authorized Retry conditions.
- When the original attempt **cannot** be identified reliably (e.g. acknowledgement was lost before any durable prompt ID reached the client), **do not claim saved or failed** and do not auto-dismiss/unlock based on message appearance. Keep safe unknown-state protection, preserve both submitted and newer drafts, and offer clear human review/Close guidance that distinguishes dismissing a notice from confirming the request failed. In particular do not present an unqualified `Try again` as safe just because the user refreshed; if an existing explicit acknowledgment/retry escape remains, it must clearly disclose duplicate risk and remain governed by current backend guards.
- On tab visibility/focus changes, never create a new POST or misidentify a stale response from an earlier attempt. Any automatic checks are foreground-only, finite, abortable and read-only. Ignore late asynchronous replies after logout, navigation, conversation switch, or request replacement.
- Preserve UI_09 **first-New-Chat receipt** flow, 5-second presentation-only alert, Start fresh, safe auto-open/link behavior, legacy unknown records, storage checks and unknown-outcome Send/Retry/Auto Repeat blocking. Do not extend the first-New-Chat receipt to existing-chat sends by guesswork. Do not change existing prompt/AI content or ownership rules.
- If the exact-identity requirement for fully automatic existing-chat recovery **cannot** be implemented safely with current schema, **STOP that portion and report the precise missing schema/contract and a separately reviewable additive migration proposal**. Implement only the separately approved five front-end refinements and any safe, minimal wording/guarding correction supported by evidence; label recovery as **PARTIAL/UNVERIFIED**. No new SQL file, database migration or permissive shortcut is authorized by this handoff. A further schema approval is required. Do not claim the reported stale-recovery bug fully fixed if safe proof is impossible.
- No destructive queries, matching across users, content logging, background provider cancellation, automatic generation retry, or retroactive data rewrite.

**Evidence nuance:** The live schema inspected during handoff preparation contains `messages.id`, `messages.status`, `messages.reply_to_message_id` and `conversations.new_chat_request_*`, but no general existing-conversation `messages.request_id` column. This is a design constraint, not license to correlate by content or add a new migration without permission.

## 8. Scoped source paths (Acceptance C)

Review latest HEAD/diffs and edit ONLY directly required locations. Expected:
1. `templates/index.html` — slider icon markup, accessible disclosure/hint and backup handle markup.
2. `static/prompt_automation.css` — Tools drawer, summary alignment, compact drag cards and Save states.
3. `static/style.css` — only if needed for toolbar button styling or existing recovery notice.
4. `static/chat_page.js` — staged reorder, feedback/warning/dirty states and narrowly scoped existing-chat recovery logic.
5. `static/prompt_automation.js` — only if necessary for Tools toggle semantics/focus; no Quick Prompt or Auto Repeat feature edits.
6. `app.py` — ONLY if verified safe, narrowly scoped authenticated read-only existing-chat status is necessary and feasible with existing schema and existing security contracts; never change provider execution, insert/complete, ownership, routing or retries.
7. `new_chat_recovery.py` — only a narrowly useful reusable read-only helper if it does not alter the existing first-send contract.
8. Direct browser tests `tests/browser/mixed_fallback.cjs`, `tests/browser/new_chat.cjs`, `tests/browser/smoke.cjs`, `tests/browser/message_appearance.cjs` and one focused recovery test if helpful. Related Python tests only if new read-only endpoint/helper is approved and actually implemented.
9. Short directly related notes in `docs/model-fallback.md` and `docs/reliability-error-recovery.md`, reflecting actual verified outcomes and any limitation.

No new dependencies, framework, provider integrations, model IDs, priority changes, Gemini Auto route, database writes/DDL/migrations, secret or env changes, other UI redesign, or unrelated file changes. If broader changes are required, STOP for explicit approval.

## 9. Acceptance and verification matrix (Acceptance D)

**Tools visual/functionality**
- T1. Slider icon-only Tools opens/closes original drawer, tooltip `Tools`, aria expanded/controls, keyboard focus and touch targets; sidebar/header remain aligned.
- T2. Five summary rows' triangle/baseline/left edge/dividers consistent in collapsed/expanded states; `Export Conversation` special styling no longer drifts.
- T3. Automatic 3/6 shows unchanged authoritative eligible non-Gemini order and effective primary. Compact visible cross-provider/upstream warning as relevant; full policies and recipients available in existing disclosure, keyboard and screen-reader names.
- T4. Custom primary+Backup 1+optional backups remain valid. Drag handle reorders accurately in both directions with pointer and touch; keyboard equivalent works; no accidental reorder via select/scroll/Remove; no extra POST from dragging.
- T5. Drag/drop/Remove/Add/6→3/duplicate/ineligible models update staged preview and dirty status; cancelled/unsaved changes never persist; actual Save persists exact order and scope after reload.
- T6. Valid dirty state highlights `Save global settings`; confirmed clean reads `Saved globally`; pending/review/stale/invalid/failed state truthful; no automatic save or hidden button; conservative guards and CAS intact.
- T7. Seven themes (tarvx/dark/light/espresso/aqua/forest/plum), desktop 1366/1648, mobile 320/390; both toolbars, no clipping/horizontal overflow; touch/keyboard focus and reduced motion.

**Recovery / no duplicate requests**
- R1. Reproduce lost acknowledgment for an **existing** conversation after the server has saved the original linked prompt and AI reply; emulate background tab and return; compare a single original POST, canonical IDs/status, and UI notice.
- R2. If exact request identity available: trustworthy read-only check resolves same saved response and stale warning; no second POST, no duplicate exchange, draft retained.
- R3. If identity unavailable or conflicting: never auto-clear as `saved`/`failed`; do not offer misleading safe resend; preserve unknown lock and an understandable human review action, including after refresh.
- R4. Pending, definite failure, lost GET, wrong owner, tampered ID, missing reply linkage, newer unrelated reply, duplicate prompt text, changed conversation, logout and stale tab return all fail closed.
- R5. Check distinct newer typed draft and original submitted text; no silent overwrite, and existing known-failure Retry still behaves safely.
- R6. Regression: New Chat receipt first-send success/lost-response recovery, 5-second alert and compact notice, pristine/edited starters, Start fresh, known failed Retry, modal safety, global 3/6/Off and provider consent all unchanged.

**Execution guidance:** Run `node --check` on modified JS; relevant Playwright suites (`mixed_fallback.cjs`, `new_chat.cjs`, `smoke.cjs`, `message_appearance.cjs` plus recovery-specific tests) and focused Python suites when backend changed. Browser tests that cannot launch must be marked **NOT RUN**, not passed. Mocked service tests do not establish live Supabase/Groq/OpenRouter/Gemini or manual visual acceptance. Do not perform uncontrolled live-provider retries to reproduce the failure.

## 10. Work permissions and required report

Work starts only after the user's **explicit accompanying Work prompt**. On existing `feature/ui_fine_tuning`, user authorizes the specified implementation, focused tests, a single commit with EXACT message:

`polish tools controls and chat recovery`

Push ONLY to `feature/ui_fine_tuning`. Do NOT create/delete branches, change `main`, merge, rebase/reset, force-push, alter GitHub history, apply migrations, execute database writes, handle secrets or add dependencies.

Return: starting and final branch HEAD/commit SHAs; changed paths and short explanations; acceptance A1–A5 and B/C/D status individually (PASS/PARTIAL/FAIL/NOT RUN); actual commands and passing/failing/not-run tests; limitations (especially whether existing-chat request identity can be reliably established); whether browser/native touch/live-service checks were executed; and push confirmation. Stop after this one authorized cycle. User will inspect TARVX locally and decide whether further refinements/schema review are necessary.
