# TARVX — UI_13: Compact Jump to Latest Button

**Worksheet feature:** **Feature 12 — Jump to Latest & Previous/Next Prompt Navigation**. Worksheet **Feature 13 — Unsent Draft Preservation** was locally reviewed by the user and **requires no changes**; include only regression protection, not an implementation task.
**Status:** User has approved this tiny visual refinement and handoff preparation. Work may implement only after the separate explicit Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing branch:** `feature/ui_fine_tuning`
**Inspected baseline HEAD:** `453b29653ffce3a47366855e35454e68f0be65fd` — `docs: add UI_12 multi-provider regeneration and edit resend handoff`
**Implementation commit message (EXACT):** `shrink jump to latest button`
**Scope:** One tiny frontend visual adjustment, focused tests, one implementation commit/push. No feature 13 code changes. Do not start pending UI_12 implementation or alter its handoff.

## 1. User feedback and approved behavior

Two local TARVX Stealth screenshots show the existing small floating circular downward-arrow **Jump to Latest** control near the lower center of the chat, including a screenshot with the Tools drawer open. User says:
- The **Jump to Latest functionality and Previous/Next user-prompt navigation work perfectly**.
- The circular Jump to Latest button is slightly too big/bulky; **make it visually a little smaller**, no other redesign.
- The right-edge Previous/Next Prompt navigation **currently hides when Tools opens**; **keep that behavior**. Do not try to show it inside or over the open drawer.
- **Feature 13 — Unsent Draft Preservation** is satisfactory: only user-entered or meaningfully edited New Chat starter drafts persist. **No refinements requested**.

Do not bundle other feature work, backend edits or UI changes.

## 2. Exact code reference (verify latest HEAD before editing)

- `static/style.css`: `.jump-to-latest` is a fixed centered circular control, currently **44×44px**, with border, raised surface, shadow, 22px arrow and hover/focus rules.
- `static/chat_page.js`: `#jump-to-latest` visibility/position uses the chat column midpoint and a **44px vertical geometry assumption** (`bottom - 44` and `bottom - 44 >= topLimit`); clicks smoothly jump to document bottom, except reduced motion, and focus/visibility are managed. **Do not alter its scroll behavior.**
- `templates/index.html`: the current button contains an accessible `aria-label`/`title="Jump to latest message"` and a downward-arrow span.
- `static/user_prompt_navigation.js`: `blocked()` intentionally suppresses Previous/Next navigation whenever `body.tools-open` or other overlays are present, and the collision logic checks Jump to Latest. Leave this exactly as is.
- `tests/browser/user_prompt_navigation.cjs` covers jump functionality, button overlap, theme/mobile widths and Tools dismissal. `tests/browser/new_chat.cjs` covers draft preservation and starter behavior.

## 3. Acceptance A — compact visual without shrinking accessibility

1. Reduce **only the visible circle** of Jump to Latest to approximately **34–36px** (subtle, not dramatically small). Scale the arrow proportionally (roughly 18–19px) and reduce the visual weight of border/shadow appropriately using existing theme tokens. Keep it centered and harmonious with TARVX Stealth and the other six themes.
2. **Keep an effective at least 44×44px accessible hit/focus target**, including mobile/touch. A small circle inside the existing 44×44px button box (e.g. via CSS pseudo-element/inner visual treatment) is preferred so the user gets a smaller visual without sacrificing usability. Preserve `:focus-visible` outline, hover/pressed states, accessible name/title and click/keyboard activation.
3. Preserve the current chat-column horizontal centering and above-composer vertical alignment. Because JS currently assumes a 44px positioning box, **avoid changing its outer box geometry** if possible; don't introduce a mismatch or new scroll observer. No overlap with chat messages, composer, Previous/Next stack or Tools drawer.
4. No need to modify HTML or JS if existing markup + narrowly scoped CSS can satisfy the visual contract. No other action icons, arrow stacks, sidebar controls or buttons should change.

## 4. Acceptance B — navigation functionality unchanged

1. Jump to Latest still appears only when sufficiently away from the bottom; clicking/keyboard activation navigates to the latest message; it hides again at the bottom. Preserve reduced-motion behavior, keyboard focus return, shortcut `Alt+L` if enabled, pointer/touch, and visibility while overlays are open as currently established.
2. Previous/Next prompt stack remains at the right edge, preserves exact counters, arrows, scroll highlight and no-wrap rules, and **stays hidden whenever Tools is open**. Do not edit `static/user_prompt_navigation.js` or revise overlay policy.
3. Opening/closing Tools must not displace the smaller Jump to Latest button; it continues centering inside the usable chat column. Test with left sidebar expanded/collapsed and long AI messages.
4. Feature 13 remains unchanged: New Chat pristine starter snippets remain ephemeral; meaningfully edited/user-typed drafts persist through permitted conversation switching/refresh; no change to draft storage, recovery or retry behavior.

## 5. Scope, verification and boundaries (Acceptance C)

**Expected modified file:** `static/style.css` only.

**Allowed if justified:** focused browser regression assertions in `tests/browser/user_prompt_navigation.cjs` and a short relevant UI note. Do not modify other source files without a proven need; if CSS-only cannot deliver the requested visual/touch geometry safely, report the concrete reason before expanding scope.

**Tests:**
- T1. Inspect Jump to Latest visual circle ~34–36px while its hit target remains at least 44×44px. Check theme variables, tooltip, hover, focus and touch; no clipped focus ring.
- T2. Long chat: scroll away from bottom, button appears; click returns to latest and hides, including keyboard and reduced motion. Position stays above composer while resizing, changing viewport, opening Tools, or collapsing sidebar.
- T3. Seven themes; at minimum desktop 1366/1648px and mobile 320/390px. No horizontal scroll, displaced chat, overlap or out-of-viewport control.
- T4. Prompt Previous/Next stack behavior, counters and highlights unchanged; stack hides while Tools is open, reappears when eligible after closing. Verify no collision with latest button or message actions.
- T5. Quick non-mutating regression for Feature 13: text/edited starter draft remains preserved and pristine starter remains ephemeral; avoid real AI/provider calls.
- T6. Run `tests/browser/user_prompt_navigation.cjs` and any directly relevant browser tests. `node --check` only for edited JavaScript (not expected). Report PASS/FAIL/NOT RUN accurately. Browser tests unavailable due to runtime restrictions must be labelled **NOT RUN**, not passed.

**Strict preservation:** no backend/API/database/model routing, no migrations, no new dependencies, no editing/regeneration/version/copy actions, no message composer or scrolling redesign, no prompt navigation logic change, no unsolicited Feature 13 redesign, no Work on UI_12, no auth/ownership/persistence edits, no unrelated CSS refactor.

## 6. GitHub permissions and Work report

After explicit accompanying Work prompt, Work may modify only the authorized scope on **existing** `feature/ui_fine_tuning`, test, commit with exact message:

`shrink jump to latest button`

Push **only** to `feature/ui_fine_tuning`. Do not create/delete branches, modify `main`, merge, rebase/reset, force-push, execute database actions or edit secrets.

Return: starting and final commit SHA; changed files; exact size/target approach; Acceptance A–C and T1–T6 evidence; browser tests run/not run; known caveats; push confirmation. Stop and wait for the user's local approval. Worksheet Feature 13 is reviewed with **no changes** and must not be described as modified.
