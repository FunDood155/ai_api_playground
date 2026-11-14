# User prompt navigation

The compact Previous/Next stack sits at the far right of the viewport beside
the scrollbar, vertically centered. It appears in an existing conversation with
at least two visible user prompts. The counter follows rendered DOM order;
AI replies and hidden prompts are excluded, while visible pending/failed user
prompts count normally. The first/last arrow is disabled at its boundary; there
is no wrapping.

The current prompt is the one nearest the reading anchor (one quarter of the
visible viewport height, capped at 160px from its top). Manual scrolling updates
the counter. Clicking an arrow aligns the adjacent prompt with that anchor,
scrolls smoothly unless reduced motion is requested, and outlines it for 1.6
seconds. A short page can prevent alignment at its scroll boundary: the explicit
destination remains selected there until fresh manual interaction or a layout /
history change. Observers, page loading, resizing and history updates never
initiate navigation scrolling.

Controls use native buttons with accessible labels, focus indication and
Enter/Space activation. No keyboard shortcut was added. The highlight has its
own class and does not remove search-result marks. Jump to Latest remains a
separate control. Appended, edited, deleted and replaced history is read afresh.

On small screens the stack narrows and respects the visible viewport/safe area.
It suspends while the mobile sidebar, dialogs, guided tour, export menu,
conversation menu or prompt suggestions are open. It also suspends where it
would cover the composer, Jump to Latest, message controls or painted message
text. Consequently, long text reaching the right edge on a cramped screen can
temporarily hide the stack; scrolling to clear space restores it. No timeline
padding, composer placement or existing layout is changed to make room.

## Scope and branch base

At the user's explicit direction this feature was built on
`feature/prompt_assistance` at
`1ab9c9fe467e0a2286175e4fbad1f62e96739670`, rather than directly on `main`.
The new `feature/user_prompt_navigation` branch therefore inherits that branch's
Features 5/9 implementation and refinement.

The feature reads the existing conversation identifier and rendered messages.
It makes no network requests, storage writes, message mutations or model/draft
changes. Authentication, ownership checks, backend and database files remain
unchanged. No migration or new dependency is required. Feature 8 is out of scope.

## Verification — 2026-11-14

| Check | Result |
| --- | --- |
| `python tools/run_tests.py` | 273 passed |
| `node tests/browser/user_prompt_navigation.cjs` | 35 passed |
| Existing New Chat / sidebar / keyboard suites | 36 / 14 / 11 passed |
| Existing exchanges / regeneration suites | 9 / 12 passed |
| Existing walkthrough / prompt assistance suites | 41 / 42 passed |
| Existing browser smoke suite | 7 passed |

All 207 browser scenarios passed with the existing offline fake server and
Playwright harness. The new suite covers all seven themes at 1366, 320 and 390px,
actual search-result URL landing, viewport tracking, clamped short conversations,
three-digit counters, native keyboard controls, reduced motion, dynamic history,
normal Send, overlay suspension and collisions. Rendered desktop and mobile
screenshots were reviewed. JavaScript syntax and changed-file whitespace checks
passed. Browser runtime prerequisites match `tests/browser/smoke.cjs`; no
repository dependencies were added.

These results do not establish live Gemini/Supabase integration or local Chrome
acceptance. The user should check a real long conversation, search-result jumps,
manual scrolling, both boundary arrows, a small viewport with dense text, and
normal composer/Jump to Latest interactions before approving a merge.
