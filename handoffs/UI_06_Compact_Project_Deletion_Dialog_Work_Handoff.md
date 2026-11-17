# TARVX — UI_06: Compact Project Deletion Dialog
**Status:** PREPARED FOR WORK — frontend refinement only
**Repository:** `FunDood155/ai_api_playground`
**Target branch:** `feature/ui_fine_tuning`
**Reviewed starting HEAD (2026-11-17):** `d68ac47ce93523e2694c17b3faecb816b0fe8b41`
**Suggested implementation commit message:** `polish compact project deletion dialog`

## 1. Objective and verified context
Refine the working Project Delete popup to a modern, compact, uncluttered TARVX dialog. The user explicitly approved only this visual/copy/feedback adjustment, not deletion logic changes.

Confirmed during the main development chat:
- Original migration `20261117060000_safe_project_deletion.sql` was applied manually.
- BUG_05 forward SQL patch `20261117080000_fix_project_delete_finalize_alias.sql` was applied manually.
- One previously stuck keep-conversations deletion (`test-delete-proj`) subsequently completed; read-only live DB verification confirmed `state=complete`, project gone, original conversation retained.
- This confirms that specific recovery scenario, **not** comprehensive validation of all destructive flows. Do not claim complete integration coverage.
- Latest reviewed GitHub HEAD is `d68ac47c`; recheck HEAD/current relevant files before editing.

## 2. Current files to inspect
- `templates/index.html` — `#project-delete-dialog`, form, warning, checkbox, outcome, status, action buttons, ARIA relationships
- `static/project_deletion.js` — `render()`, `open()`, `say()`, `complete()`, preview/submit/status/resume/close handlers
- `static/workspaces.css` — existing `#project-delete-dialog` scoped rules (around the Project Delete section); use established theme variables
- `tests/browser/project_deletion.cjs` — mocked UI/interaction/recovery/theme tests
- `docs/project-deletion.md` — describe final UI and tests
- Read `static/sidebar_projects.js` or related support files only if needed to preserve invoker/focus behavior.

No dedicated `static/project_deletion.css` exists. Prefer updating the existing scoped rules in `static/workspaces.css` instead of adding a stylesheet or new dependency.

## 3. Required UI: ordinary confirmation
A. **Compact, unmistakable dialog.**
- Use a short header such as **Delete project?**.
- Display the actual project name safely as text (never `innerHTML`), wrapping long names without overflow. Clearly identify which project is affected.
- One concise warning: Project Memory and **Project Dropbox files** are permanently deleted. Other projects and **Common Dropbox** are not affected.
- Avoid multiple repeating explanations of retained messages and deletion consequences.
- One short, readable irreversible-action note. Avoid a large permanent danger paragraph or extra modal.
- Keep the dialog a modest, content-sized card; no unnecessarily tall blank status paragraph in normal ready state. Do not introduce a second confirmation click/step.

B. **Conversation deletion checkbox.**
- Checkbox label: **Also delete project conversations** (or equivalently short and clear).
- **Unchecked by default every fresh open** (including Cancel/Escape/reopen); regular deletion keeps conversations, messages, Chat Memory, pin/archive state and history, removing only project membership plus project-specific resources.
- When unchecked, show a compact helper explaining that conversations and their history are kept. When checked, clearly warn that those project conversations, their messages and Chat Memory will also be permanently deleted. No ambiguous scope.
- Changes in checkbox state must update the helper and the destructive button label. Retain the unambiguous **Delete project & chats**/equivalent checked-state button label; never misrepresent the broader deletion as ordinary project-only deletion.
- The choice remains immutable after Begin and must not reset or become editable in a recovered active operation.

C. **Buttons and layout.**
- Right-aligned **Cancel** + visually emphasized destructive **Delete project** (and explicit checked-state counterpart).
- Maintain disabled/loading states preventing accidental/duplicate submissions.
- Respect visual hierarchy, neat spacing, accessible contrast, keyboard focus indicators, touch targets, and narrow viewport scrolling.
- Use only established TARVX palette tokens; preserve all seven themes (TARVX, dark, light, espresso, aqua, forest, plum).
- Scope CSS to `#project-delete-dialog`; do not change global dialogs, the sidebar or composer.

## 4. Required exceptional and recovery behavior
D. **Status is contextual, not permanent filler.**
- During initial preview show a short loading message; once ready, keep the status area empty/collapsed or a small resource count only if useful (e.g. `2 conversations · 0 files`).
- During deletion show concise progress (e.g. `Deleting project…` or `Removing project files… 2 left`).
- Preserve *readable, discoverable* errors, including failed activation, stale confirmation, blocked pending work and unknown response. Do not hide specific server errors or claim completion before confirmation.
- For an uncertain outcome, explain briefly that its result is not confirmed and that the user must **Check deletion status** before resuming. Avoid long repeated instructions but do not remove essential caveats about non-retry and persistence.
- If deletion has already begun, compactly and explicitly state the original fixed choice (chats kept or chats deleted), and that closing does not cancel ongoing server work. Hide the now-immutable checkbox.
- Preserve the **separate explicit actions**: `Check deletion status` is read-only, then `Resume deletion` is user-initiated. No automatic retry/resume or repeat `begin` after unknown responses.
- Preserve the existing safe page reload/home navigation on confirmed completion and no premature success state.

E. **Accessibility and interaction.**
- Retain native `<dialog>`, labeled title, correct and updated `aria-describedby` associations, role/status live announcements, focus inside dialog, Escape/Cancel before Begin, and return focus to the invoking project menu or suitable fallback on close.
- While work is in-flight, Escape and Cancel remain blocked as currently designed. After Begin, Close must not cancel/delete operation metadata.
- Ensure safe names containing quotes, HTML-like text or Unicode remain literal text.
- No horizontal clipping for long names/text; target 1440px, 390px and 320px widths and all seven themes.

## 5. Strict preserve / forbidden scope
Do not edit or alter:
- `project_deletion.py`, `workspace_routes.py`, `workspace_service.py`, Flask ownership/CSRF/auth checks, deletion state machine, single-use confirmations, timeout policy, grant handling, other backend logic.
- Either installed SQL migration or any new SQL; Supabase state, Storage, .env, activation switches, live data or the completed historical operation.
- Voice Input V2, Read Aloud, chat model controls, sidebar behavior, other dialogs/themes, exports, prompts, draft persistence, pinned/archive history.
- External frameworks/dependencies or unrelated refactors.

This task is **UI-only**; the mocked browser suite does not prove real deletion or Storage safety.

## 6. Acceptance criteria
**A. Compact default:** real project name + one clear project-specific warning + concise scope note; no repeated paragraph stack, unnecessary height or layout overflow.
**B. Checkbox semantics:** default off; clear unchecked/checked consequences; dynamic label; resets on fresh open, fixed after Begin; no new confirmation.
**C. Routine/exception states:** loading/progress compact; errors visible; inactive submission disabled; no false success.
**D. Recovery:** existing unknown-status → read-only Check → deliberate Resume sequence; no duplicate Begin, no automatic upload/file retry, recovery choice immutable.
**E. Accessibility/responsiveness:** modal focus, Escape, focus return, live status, literal names, small screens, all seven themes.
**F. Regression:** ordinary kept-chats deletion and explicit delete-chats path preserve requests/behavior; unrelated UI untouched.

## 7. Implementation and test expectations
- Modify only `templates/index.html`, `static/project_deletion.js`, `static/workspaces.css`, `tests/browser/project_deletion.cjs`, `docs/project-deletion.md` as strictly necessary.
- Update existing browser assertions to the new text and behavior. Test checked/unchecked states, cancellation, inactive mode, stale/unknown responses, status→resume, double-submit guards, focus, special-character names, and the theme/viewport matrix. Preserve existing mocked request semantics.
- If available, run `node tests/browser/project_deletion.cjs` and closely related browser regressions; run a quick JS syntax check and focused Python tests only if relevant.
- If no browser/runtime is available, report **NOT RUN**, not PASS. Code inspection alone isn't visual confirmation.
- Do not attempt real project deletion as a Work test. Main Chat + user will test UI locally after Work reports.

## 8. Work GitHub permissions and report
The user authorizes **only** scoped UI_06 application edits on the existing `feature/ui_fine_tuning` branch, focused tests/documentation, and (upon sending the corresponding Work prompt) a commit with message:
`polish compact project deletion dialog`
Push **only** to `feature/ui_fine_tuning`.

Do not create/delete branches; do not merge, force-push, reset, or touch `main`; no live Supabase operations.

Report changed paths, what each changed, acceptance A–F, tests run/not run and results, final commit SHA, and push status. Stop if the branch has diverged in ways that would require unrelated changes; report rather than widen scope.
