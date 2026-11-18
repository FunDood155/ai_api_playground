# TARVX — UI_11: Conversation Search Styling & Search-Result Scroll Restoration

**Worksheet feature:** **9 — Conversation search, highlights & jumping** (NOT worksheet Feature 11).
**Status:** User-approved discussion and handoff creation. Work implements only after the accompanying explicit Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing branch:** `feature/ui_fine_tuning`
**Inspected baseline HEAD:** `9be5de8d817db6dada368ab6a6a8cdd013d55736` — `hide routine response status checks`
**Implementation commit message (EXACT):** `polish conversation search and preserve result scroll`
**Cadence:** ONE small UI_11 implementation cycle for the two approved Feature 9 refinements. No other worksheet features, backend changes or unrelated redesign.

## 1. Local feedback and existing functionality to preserve

The user reviewed TARVX Stealth in a local browser. Search works correctly: title/message results, All/You/AI role filters, highlighted words, and jumping to the exact saved message. **Do not change the search algorithm, search API, hit selection, main-chat navigation or highlight behavior.**

Two improvements approved:

**A — Search appearance:** New Chat and Archived Conversations use restrained, consistent sidebar controls, whereas the Search Conversations input has a conspicuous filled box/border. Make the search control visually follow the same minimal theme and alignment: transparent or subdued surface when idle, no heavy always-on border, subtle hover and clearly visible focus state. Preserve the magnifier, input semantics, placeholder, built-in clear ×, keyboard shortcut, the All/You/AI filters and their existing selected states.

**B — Search-results scroll:** With a query such as `gr` giving enough results to scroll, the user scrolls the **sidebar's results list** down, clicks a matching conversation or message excerpt, and sees the correct conversation/message opened but the **sidebar search-list scrollbar jumps back to the top**. Keep the sidebar results scrolled to approximately the same vertical offset after the navigation (clamped to the new list length), while the **main chat** still jumps to the matched message. This should work repeatedly on later search-result clicks and must not globally persist scroll after an unrelated navigation/reload.

## 2. Verified implementation baseline and likely cause

Read latest branch HEAD before coding; compare against these verified paths:
- `templates/index.html`: sidebar contains `.new-chat`, `.archive-navigation`, `.sidebar-search`, `.sidebar-search-field`, native `#conversation-search`, `.sidebar-search-icon`, role-filter buttons and a separate scrollable `.conversation-list`.
- `static/style.css` around sidebar navigation/search: `.conversation-menu > .new-chat` uses compact sidebar alignment; `#conversation-search` currently uses `background:var(--panel-raised)`, border, radius 9px and focus outline. Search preview/highlight and role-filter CSS are independent; preserve those.
- `static/chat_page.js` (search section ~916–1365): query/role/results live in sessionStorage keys scoped to user and archived view; `updateConversationSearch` displays cached matches first, asynchronously loads current matching messages, and dispatches `sidebar-search-settled` on settle. `displaySearchResults` adds preview `a.search-match-preview` links with `jump_message_id` and `jump_query`; it also rebuilds visible search results and project display.
- `static/conversation_actions.js`: one-shot sidebar scroll preservation for ordinary conversation links via a short-lived sessionStorage bridge. Existing logic explicitly excludes links with `jump_message_id` and only tracks `.conversation-row > a`. Restore logic waits for projects/search results to settle before applying a saved position; avoid breaking this existing behavior, including pin/archive actions and the user-interaction cancel safeguard.
- `static/sidebar_projects.js` can rebuild project folders asynchronously and already attempts to preserve `.conversation-list` scroll during updates.
- `static/sidebar_scroll.js` only reveals the scrollbar after scrolling; do not add global scroll interception or replace its behavior.
- `tests/browser/sidebar.cjs` already covers search/filter/navigation, sidebar scroll during normal conversation and action flows; `tests/browser/sidebar_projects.cjs` covers project-search preview navigation.

The likely navigation-state gap is that message-preview navigation isn't eligible for the existing scroll bridge. **Treat this as a code-based hypothesis, not a browser-reproduced root-cause claim.** Work must confirm with targeted browser verification.

## 3. Acceptance A — compact search visual styling

1. Match the **general aesthetic, horizontal alignment, approximate vertical rhythm and quiet default state** of New Chat / Archived Conversations without turning the input into a link or hiding its purpose.
2. At rest, input uses transparent or restrained background and a subtle/no heavy border. Hover uses existing theme token. `:focus-visible`/keyboard focus remains clearly contrasted. Focus/active outline must not shift the search panel or resize adjacent controls.
3. Keep magnifier positioned consistently, readable placeholder and typed text, native `type=search` clear control (×), sufficient click/touch target and a perceivable input boundary/focus when necessary for usability. Do not strip all affordance or rely exclusively on placeholder text.
4. Preserve All/You/AI sender filters, selected/hover/focus styling, clear-Search and Esc behaviors, and the existing search preview cards. Do not redesign New Chat or Archived Conversations themselves.
5. Respect all seven TARVX themes using existing semantic CSS variables rather than fixed dark colors; widths 1648/1366/390/320 with no overflow or cropping.

## 4. Acceptance B — preserve search-results scroll after clicking result

1. When a query has a **scrollable results list**, click a matching **message preview** at a nonzero `.conversation-list.scrollTop`. After same-tab navigation and restoration of matching results, restore the sidebar list position (within ~2px when feasible, clamped to maximum available scroll) without scrolling the sidebar back to zero.
2. Apply the same behavior when clicking the **conversation title row** *while search is active* and matching results are shown. Do not regress ordinary conversation title link handling while no search is active.
3. The main conversation must still open the correct owned conversation. Preview `jump_message_id` and `jump_query` must be passed unchanged and continue to scroll/highlight the **correct message in the main chat**, independent from sidebar restoration.
4. Support `All`, `You` and `AI` role filters; project/pinned/recent results and archive results. A saved search-scroll snapshot must be scoped to **user/account, current sidebar view (regular vs archived), normalized query, selected role, destination and short lifetime**. Never replay a stale position for another user/query/role/view, a different/new chat, a normal refresh, Back/Forward, cleared search, or unrelated URL entry.
5. Restore **once**, after the relevant search result set and project grouping have settled, not too early on the unfiltered DOM. Account for cached result pass then asynchronous update. If results changed and the prior position no longer exists, clamp safely; no infinite polling, scroll racing or visible jump to top-then-back.
6. Yield to **new deliberate user input** (wheel/touch/key/pointer) so restoration never fights manual scrolling. Do not steal focus or force a click target into view unnecessarily. Keep existing action-scroll bridge semantics working; a search snapshot must not overwrite or be confused with pin/archive/unarchive action scroll restoration.
7. Store only small UI metadata in existing account/tab-safe sessionStorage (or equivalent already established route-state pattern); never persist conversation content or search preview text for this feature. Storage denied/unavailable must degrade gracefully to ordinary navigation without errors/locks. Ensure the one-shot snapshot is consumed/expired.
8. A navigation canceled due to unsent drafts must **not** later replay stale scroll restoration. Browser-native new-tab, Ctrl/Cmd-click, middle-click and external destinations must not corrupt current-page scroll or interfere with browser behavior.
9. Preserve independent current `conversation-list` scrollbar presentation and sidebar scroll position during normal typing/filter changes **unless the result set genuinely reduces**. Do not change global page scroll, user-prompt navigation, sticky header or main composer position.

## 5. Allowed files / strict boundaries (Acceptance C)

Expected direct changes:
- `static/style.css` — restrained search field visuals, all-theme focus/hover/responsive consistency.
- `static/conversation_actions.js` — minimal same-tab navigation/scroll bridge adjustment; prefer adapting the existing tested one-shot mechanism rather than inventing parallel global listeners or storage conventions.
- `static/chat_page.js` — only as needed to coordinate search restoration once after cached/async match display/settle; avoid rewriting search results/query or API logic.
- `tests/browser/sidebar.cjs` — visual assertions, search preview/title navigation at nonzero scroll, restoration after async results, normal-scroll regressions.
- `tests/browser/sidebar_projects.cjs` — only directly related search/jump + project group regression if needed.
- `templates/index.html` — only if truly necessary for styling/accessibility markup; avoid otherwise.
- Short focused `docs` note only if the existing docs need updating. No new handoff or broad docs reorganization.

**No backend changes, search endpoint/API changes, SQL/migrations, dependencies, authentication or ownership changes, project management data changes, account/session isolation changes, drafts, composer, regeneration, message persistence, theme architecture, model/fallback, new features or UI_10 status-check changes.** Do not remove or weaken security checks. Do not change `main`.

## 6. Test and acceptance matrix (Acceptance D)

Use the project's existing **offline browser/fake-server harness** for reproducibility, not live provider/database calls:

- **T1** Search style at rest, hover, focus, text entry, native clear and keyboard access across all seven themes; compare visually to New Chat/Archived. Verify width/alignments at 320, 390, 1366 and 1648.
- **T2** Query ≥2 chars (e.g. `gr`/synthetic `scrollmatch`) with many search results. Scroll sidebar to a substantial offset, click a **matching message preview**, verify destination query (`conversation_id`, `jump_message_id`, `jump_query`), actual main-message highlight/scroll and sidebar scroll ≈ recorded offset after result stabilization.
- **T3** Repeat after clicking another result farther down: preservation must work on each click. Test title click under active search separately.
- **T4** Repeat All/You/AI, pinned, project, recent and archived views where supported. Verify no cross-role/cross-view/cross-user scroll leakage; result rebuild does not unexpectedly reset the offset.
- **T5** Clearing query, changing role/query, normal refresh, Back/Forward, opening a different sidebar view or New Chat must NOT replay an old search offset. Ordinary conversation navigation and pin/archive scroll preservation remain as before.
- **T6** Delayed search GET, missing cache on destination, empty/shortened list, failed search, storage unavailable, canceled navigation and immediate user wheel/touch: no exception, early restore, duplicate restoration, focus loss or user-scroll fight. No permanent spinner or hidden list.
- **T7** Search highlighting and jump-to-message remain exact, including source marks and target offset below sticky header; existing project folders, tooltips, scrollbars and bottom composer unaffected.
- **T8** Run `node --check` on edited JS, `tests/browser/sidebar.cjs`, `tests/browser/sidebar_projects.cjs` (when changed) and other focused applicable tests. Report actual commands/pass/fail/NOT RUN. Browser checks that cannot launch are **NOT RUN**; code review alone is not manual acceptance.

## 7. GitHub permissions and Work completion report

On explicit Work prompt, verify latest branch HEAD, inspect current paths, implement only A–D/C scope, run checks, then commit EXACT:

`polish conversation search and preserve result scroll`

Push ONLY to existing `feature/ui_fine_tuning`. Do not create/delete branches, modify `main`, merge, rebase/reset, force-push, run migrations or modify database data, handle secrets, or change unrelated code.

Report starting and final commit SHAs, changed files and why, Acceptance A/B/C/D status, focused tests with counts, browser tests actually run vs NOT RUN, any limitations (especially delayed restoration/storage denial/mobile), and push confirmation. Stop after one implementation cycle. User will review real TARVX locally and decide final approval before Feature 10 discussion.
