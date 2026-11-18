# TARVX — UI_08: Minimal User Messages, Consistent AI Actions and Chat Header

**Work status:** Approved UI scope; Work implementation starts ONLY after explicit user Work prompt and AFTER MODEL_01 global fallback implementation has been committed to the existing branch. No concurrent edits with MODEL_01.
**Repository:** FunDood155/ai_api_playground
**Target existing branch:** feature/ui_fine_tuning
**Handoff baseline inspected:** 56831020b65425dbadfbe56ef79fedde235b046a — docs: add global fallback redesign work handoff
**Implementation commit message (EXACT):** `polish message appearance and action icons`
**Cadence:** ONE complete focused Work implementation/commit/push, then real local UI review and user approval/refinement. No splitting into A/B/C Work tasks.
**Feature:** Roadmap "Message appearance — user & AI responses." The user already approved the scope plus explanatory icon tooltips. This is a visual/semantic UI refinement ONLY.

## 1. Visual evidence and intent

User provided three local TARVX Stealth screenshots of a real, long market-news conversation (desktop 1648px). They show:
- Existing user prompts as compact, right-aligned blue framed TARVX bubbles, with You/time and outside Copy/Edit/Delete row.
- Existing assistant replies as clean, left-aligned document-like Markdown with AI/time, current model label and TARVX mark; user explicitly LIKES AI typography/headers and wants to retain them.
- AI action row showing minimal Copy but text-heavy Regenerate, Save to… and Read aloud. User asks for four consistent icon-only controls, with self-explanatory hover text (e.g. Copy, Regenerate Response) plus accessible labels.
- A minor chat top toolbar alignment/overlay problem: sidebar toggle, TARVX brand and right Tools button lack polish; scrolled AI text appears faintly through/above header.

**Approved design:** Make user prompts more similar in restraint to AI messages by removing their bubble/frame, while KEEPING user content on the RIGHT. Keep assistant Markdown presentation and role headers unchanged. One cohesive implementation.

## 2. Baseline code and dependency gate

Existing implementation inspected:
- `templates/index.html`: `.chat-toolbar` with `#sidebar-toggle`, TARVX brand and `#tools-toggle`; saved messages use `.message.user-message`, `.message.ai-message` and stable IDs/timestamps; AI metadata and Markdown stay as-is.
- `static/style.css`: base message CSS at beginning, outside user-message absolute action row around ~2574, AI action geometry around ~2504, toolbar sticky CSS near ~811.
- `static/tarvx.css`: TARVX Stealth user card gradient + frame SVG (around ~114), AI avatar mark and opaque-ish toolbar background (around ~108–155). Other six themes mostly use shared CSS.
- `static/chat_page.js`: new/saved user and AI DOM creation; exact text Copy action, successful/failed clipboard feedback, scrolling and model/consent behavior.
- `static/response_regeneration.js`: user Edit/Delete icon SVGs and labels; AI Regenerate text button, version navigation, disabled reason if Gemini-only.
- `static/workspaces.js`: `.workspace-save-response` button text "Save to…" opens existing Save selected response destination dialog; do NOT confuse Save to with a pin action.
- `static/read_aloud.js`: Read aloud audio icon plus label, ongoing pause/stop/status panel; disabled/playing/quotas preserved.
- `static/read_aloud.css`: action and playback status visibility/focus; may require minimal adjustment.
- Browser tests `tests/browser/regeneration.cjs`, `tests/browser/workspaces.cjs`, `tests/browser/read_aloud.cjs`, `tests/browser/new_chat.cjs`, `tests/browser/user_prompt_navigation.cjs` check action layout, touch/desktop, themes, scrolling and interaction.

**Critical dependency:** Work must FIRST verify that preceding global fallback feature (`MODEL_01_Global_Fallback_Redesign_Work_Handoff.md`) has been implemented and committed on `feature/ui_fine_tuning` with exact implementation message `fallback feature redesigning`. If NOT committed, STOP and tell the user to return after it finishes; do NOT work concurrently or edit code based on the pre-fallback chat UI. After it lands, re-read newest HEAD and updated message/action/toolbar files; adapt the exact minimal implementation to the latest layout while preserving that feature. Do not re-implement MODEL_01.

## 3. Borderless user message presentation (Acceptance A)

- For TARVX Stealth AND all other six account themes, render user prompts with NO background bubble/card/frame, no border or fake gradient/box shadow/pseudo-frame. Keep the **right-aligned** identity, You label, original timestamp, plain-text prompt and existing action controls. Do not turn user prompts into left-aligned AI-style copies; distinct alignment preserves role recognition.
- Keep user text visually readable with sane max width (current cap ~31rem can be retained or modestly tuned), appropriate line height and text padding; compact short prompts, graceful line wrapping for long/multiline/newline/URLs/code snippets; avoid text alignment right making multi-line paragraphs uncomfortable: prefer natural left-aligned text inside a right-aligned constrained group, with metadata/right edge visually coherent.
- Preserve all `id="message-..."`, `.message.user-message`, `<p>` or equivalent stable content selectors, `<time>`, prompt edit/delete lifecycle, failed/pending notices and Retry. Stable anchors/highlights/prompt-navigation observers must still work.
- Preserve outside Copy/Edit/Delete row directly beneath user text; remove absolute positioning math that depends on old bubble border and awkward reserved card margin if necessary. Do not let actions float overlap the next AI response or far right screen edge. Desktop hover/focus availability; always visible on touch.
- Existing/saved, newly appended and edited/previewed prompt rows must look THE SAME. No text content modification or storage change.

## 4. Minimal, self-explanatory AI actions (Acceptance B)

- Make the 4 primary AI reply actions one consistent **icon-only** row (no visible permanent text): `Copy` (two-page copy), `Regenerate Response` (circular arrow), `Save to…` (bookmark-plus/save glyph, NOT a pin or archive), and `Read Aloud` (speaker). The user explicitly wants natural-language tooltips on mouse hover. No icon fonts/packages; use existing inline SVG or small safe DOM-created SVGs.
- Every icon button MUST have matching accessible `aria-label` and native `title` tooltip such as **Copy response**, **Regenerate Response**, **Save response to…**, **Read Aloud**. On hover native titles show the action; on keyboard focus the accessible name and focus ring clearly communicate it. Tooltip text MUST be precise: Save to opens a destination dialog, it does NOT pin the response. Do not create custom tooltip frameworks/popovers unless absolutely necessary.
- Consistent spacing, height, icon size, hover background and focus ring; minimal icons rather than wide text-heavy pills. Reuse existing `.ai-message-actions` row and order; do NOT duplicate controls or add new save/regen endpoints.
- Keep Regenerate's existing provider restriction/disabled semantics and informative reason when the operation is not allowed (especially current Gemini-only safeguard). When unavailable, title should explain why rather than falsely promising functionality; accessible reason should remain discoverable. Preserve regeneration version previous/next/count controls and status text as text; these controls are NOT in the icon-only quartet.
- Keep `Save to…` workflow, destination picker, private scope, preview/consent and dialog opening exactly as before. Do not change to pinning/saving silently.
- Keep Read Aloud status, Pause/Stop and recovery buttons with clear text where appropriate, including active/disabled state and accessibility. Only the initial Read Aloud launch becomes icon-only.
- Copy icons, successful Copied feedback and failure feedback remain functional; concise tooltip/aria-live behavior, no clipboard regression. Do not use ambiguous icons without accessible labels.
- Preserve existing AI header (AI label, timestamp and current model/fallback line), role avatar/mark, Markdown renderer, links, tables, code block copy, text typography, headings and lists exactly as-is apart from safe local spacing if new action row needs it.

## 5. Chat toolbar polish / scroll overlay (Acceptance C)

- Clean only the existing `.chat-toolbar`: align left sidebar toggle, centered-in-group TARVX wordmark/subtitle, and right Tools launch button; balanced gaps/padding and consistent control heights. Retain brand SVG/assets, exact click handlers, aria attributes and IDs. Do not invent a new global navbar, add duplicate left/right sidebar buttons, or move the toolbar outside the chat's scrolling context.
- Fix AI text faintly visible through or above sticky TARVX header while scrolling: ensure actual opaque thematic header surface/appropriate stacking and safe sticky top coverage (including top gap) on TARVX Stealth; use theme tokens in other themes. Avoid huge overlays, content clipping and scroll-jump/anchor regressions. Maintain working sidebar and Tools overlays on desktop/mobile.
- Clean responsive widths 1648/1366/390/320px, long brand/subtitle, sidebar expanded/collapsed, Tools drawer open/closed, sticky alignment and scrolling. Keep regular chat content maximum width and composer position unchanged.
- Prefer small CSS refinements; no broad layout redesign, animation or new background assets.

## 6. Strict preservation and security (Acceptance D)

- Visual UI only: NO Flask/Python backend edits, Supabase/SQL/migration, account permissions, model fallback logic, API/provider behavior, project ownership, data model, chat persistence, history versions or external dependencies.
- Especially preserve **new global model/fallback work from MODEL_01**: primary selector, right Tools drawer, model recipient disclosure, cross-provider consent, 3/6 controls, unsent drafts, pending/unknown outcomes, auto repeat and locked controls. Do not resurrect old in-composer fallback UI.
- Preserve working user prompt actions Copy/Edit/Delete, AI Copy/Regenerate/Save to/Read Aloud, version controls, keyboard shortcuts, native file dialogs, clipboard feedback, focus and disabled behavior.
- Preserve message IDs and DOM hooks used by navigation/search, scroll-to-latest, response highlighting, version selection, Retry, prompt automation and responsive UI.
- Keep all seven themes: tarvx, dark, light, espresso, aqua, forest, plum. No inaccessible low-contrast labels. No status icon disguising operation state.
- No automatic message deletion, code rewrite, prompt analysis, new messages, request sending or model calls introduced.

## 7. Authorized source paths (Acceptance E)

Work may edit only DIRECTLY NEEDED files, rechecking latest HEAD after MODEL_01:
1. `static/style.css` — shared user-message layout, user/AI actions, chat toolbar scoped CSS.
2. `static/tarvx.css` — TARVX-specific user bubble/frame removal and toolbar background/brand consistency.
3. `static/chat_page.js` — only if necessary for Copy tooltip/visibility or rendering consistency. Never change model routing.
4. `static/response_regeneration.js` — icon-only Regenerate, labels/disabled reason and existing Edit/Delete label consistency.
5. `static/workspaces.js` — icon-only Save to…, its existing dialog handler, title/aria; nothing else.
6. `static/read_aloud.js` and optional `static/read_aloud.css` — icon-only launch and preserve audio status/actions.
7. `templates/index.html` — only minor toolbar or message presentation markup if CSS alone insufficient; no composer/model controls.
8. Existing browser tests `tests/browser/regeneration.cjs`, `tests/browser/workspaces.cjs`, `tests/browser/read_aloud.cjs`, `tests/browser/new_chat.cjs`, `tests/browser/user_prompt_navigation.cjs` and optionally ONE focused new `tests/browser/message_appearance.cjs`.
9. A short directly-related UI note in `docs/README.md` or equivalent EXISTING documentation only if valuable; no unrelated docs rewrite.

If MODEL_01 significantly moves a relevant UI control into a DIFFERENT file, Work must report the new path and limit edits to the equivalent UI function. If broader files/backend are required, STOP and ask for separate approval. Keep CSS/JS compatible with existing runtime. No files outside narrowly approved feature.

## 8. Verification (Acceptance F)

- Static/DOM checks: test saved messages from server, newly appended prompt+response, short/multiline/long user text, pending/failed user notices, edited prompt/revision preview, regenerated response versions, current model/fallback badge unchanged.
- Both user and AI actions: Copy, Edit, Delete, Regenerate, Save to dialog, Read Aloud start/pause/stop; verify their exact existing functionality persists. Icon-only primary AI row, no permanent visible text; hover native tooltips and exact aria-labels; keyboard focus labels/focus-visible and touch 44px targets; disabled reason accessible. Response version navigation remains legible.
- Layout: TARVX Stealth and all 6 other themes, desktop 1366/1648, mobile 390/320, sidebar open/closed, Tools drawer, long exchanges, long URLs, no horizontal overflow or unintended empty gap. AI document text remains unchanged. Sticky toolbar opaque and text doesn't bleed through, with no jump-to-message/header occlusion.
- Regression: prompt navigation/highlight, composer scroll and fixed position, pending/retry/unknown/outcome safety, fallback 3/6 route UI, workspace one-send Save dialog and consent unaffected.
- Run `node --check` on modified JS; run relevant Playwright browser scripts if available, e.g. `node tests/browser/regeneration.cjs`, `node tests/browser/workspaces.cjs`, `node tests/browser/read_aloud.cjs`, `node tests/browser/new_chat.cjs`, `node tests/browser/user_prompt_navigation.cjs`. Python tests only as relevant for unchanged user-facing workflows. Prefer lean focused checks + main regression, no unsupported PASS claims.
- Mock tests do not establish real app visual approval. Report PASS/FAIL/NOT RUN exactly; user will review TARVX locally with their screenshots and decide approval/refinement.

## 9. GitHub permissions and deliverables

**Work is authorized only after user forwards explicit corresponding Work prompt AND after MODEL_01 implementation is committed**. On existing `feature/ui_fine_tuning` Work may inspect latest branch, edit only UI_08-approved paths and related tests, run available checks, commit with EXACT message:

`polish message appearance and action icons`

Push ONLY to `feature/ui_fine_tuning`. No new/deleted branches, changes to main, merge, forced pushes, reset/rebase/history rewrite, live SQL/migration, provider calls, secrets, dependency additions or unrelated refactors.

Report starting/latest HEAD, final commit SHA, changed files, Acceptance A–F, test commands/outcomes, commit/push verification, and a short local UI inspection plan. STOP after one UI_08 implementation. Main Chat and user will review and authorize any later refinement.
