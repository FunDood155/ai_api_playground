# First-time guided tour

Custom Feature 11 adds a guided tour to the chat page. It is independent of
Custom Feature 6 and uses no welcome-message or response-tone fields or modules.
The implementation branch starts from main `9c3b1fe7a725f519794df2d6e90080ee27be8ab4`.

## Activation and durable account state

Review and manually apply `migrations/20261113180926_first_time_walkthrough.sql`
in the intended Supabase project. **Work has not applied this migration.** It
requires only the existing `public.users` table, with the application's existing
server-owned account access. It adds one nullable `tour_status` text column,
then sets a default of `pending` for subsequent inserts. Adding the column and
setting its default are deliberately separate statements in one transaction.

| State | Meaning |
| --- | --- |
| NULL | Historical/exempt account; manual tours remain available |
| `pending` | Registered after activation; eligible for the first-time invitation |
| `started` | Start consumed the automatic invitation, including unfinished tours |
| `skipped` | Skip confirmed; automatic invitation stays off |
| `completed` | Done confirmed; automatic invitation stays off |

There is no historical-user backfill, inferred eligibility from conversation
counts, content-version reset, new RPC or privilege/RLS change. Registration
continues inserting its existing account fields and redirecting to login. The
PostgreSQL default assigns pending after activation, so registration never needs
to name an optional tour column. Accounts created before applying SQL remain
legacy/exempt, even if the application code was deployed earlier.

GET `/walkthrough` reads only the signed-in account's readiness and status.
CSRF-protected POST accepts exactly one `action` (`start`, `skip`, `complete`).
Conditional owner-and-current-status updates prevent a racing tab from replacing
terminal history. Completion requires a successful Start. Exempt, skipped and
completed accounts retain that history through manual tours. Browser-submitted
account IDs, status values, resets and extra fields are rejected. All responses
are private/no-store; errors contain no database details or user content.

## Invitation, navigation and failure behavior

An eligible account receives the invitation on an empty New Chat after a fresh
status check. Existing conversations, composer drafts, active messages, open
edit/recovery UI, unsaved fallback settings and other dialogs defer the tour.
No account is deemed new merely because its chat list is empty.

Start persists `started` before presenting the steps. Refresh or later login
therefore does not automatically replay an unfinished tour. The explicit Skip action from either
invitation or a step opens a modal confirmation. Cancel returns to
the same invitation/step; Escape opens confirmation and Escape within confirmation
returns to the previous view. Outside clicks are ignored in all three modes; they never initiate Skip. Done/confirmed
Skip ends in ordinary New Chat without creating or sending anything.

Manual entry points are Help & About's **Take a guided tour** action and Profile's
**Start guided tour** link. Manual launch starts directly at Step 1 and never
renders the first-time invitation. The existing Start write still settles before
the steps open; an internal launch reservation prevents duplicate activation,
without adding a loading popup. Failed writes retain the existing truthful warning. Profile links to `/?tour=1`; the browser consumes that
flag without keeping it on reload. From an existing conversation, Help uses the
same New Chat entry, preserving normal per-conversation draft storage. Existing
started/skipped/completed/exempt history is never reset by relaunching.

Missing schema suppresses automatic invitations, while manual exploration works
with a clear migration notice. Unconfirmed writes leave a friendly dismissible
notification and allow the user to return to chat. Expired sessions prompt login.
Requests time out after eight seconds; an interrupted write may have committed,
so a later status read is authoritative. The client never claims a permanent
skip/completion from a failed response or automatically retries a write. A failed
Start may allow exploration, but completing that unsaved tour cannot falsely
advance a still-pending account. Reopen the tour after resolving persistence.

Two tabs share server state, not a browser-only eligibility flag. Auto invitation
preflight and focus checks re-read state. An already-started tour can stay open
in another tab, while server transitions preserve whichever terminal state won.
No localStorage or sessionStorage is needed for durable tour eligibility.

## Editable content and presentation

`static/walkthrough_steps.js` defines titles, concise text, target selectors,
sidebar disclosure and a named interaction policy for each step. The engine derives count, Back/Next and Done
from this list. The initial seven topics follow the handoff order: sidebar,
New Chat, search, composer, model selector, fallback toggle, account/help.
Fallback supports opening/closing the real panel and inspecting temporary choices;
its persisted settings and application save state are never changed.
Exports are mentioned contextually in the final card because they are unavailable
in an empty chat. No sample conversations are inserted.

The invitation and Skip confirmation use native modal dialogs. Active steps use
a nonmodal dialog, preserving the same spotlight/card design while allowing real
controls to receive input. Unrelated DOM branches are made inert. Read-only
inspection regions expose their text with disabled/unfocusable nested actions.
A focus cycle includes the card and allowed controls; capture guards block
unrelated pointer/keyboard actions, forms, navigation, Alt shortcuts, Enter sends
and menu activation. Closing the tour restores the original accessibility
attributes, sidebar scroll/menu state and focus.

| Step policy | Real interaction | Cleanup/protection |
| --- | --- | --- |
| Conversations | Wheel/touch/keyboard scroll in the conversation list | Nested links/actions stay inactive; original scroll restored |
| New Chat | Focus/click the actual link for a demo acknowledgement | Navigation and draft clearing blocked |
| Search | Focus/type, read undimmed matching rows/previews or empty feedback, and scroll the result list | Results cannot navigate; original query/role/scroll restored; demo cache writes suppressed |
| Composer | Type a retained draft, including Shift+Enter | Send, Enter, form submits and shortcuts cannot generate |
| Model | Focus/open the real selector and inspect temporary choices | Change handlers cannot persist; original value restored on step exit |
| Fallback | Open/close the real panel and inspect selectors | Save/availability actions blocked; temporary values/panel state restored |
| Account | Open the real menu and read its destinations | Links, Help, logout and forms blocked; original menu state restored |

The Help & About entry is now a compact **Take a guided tour** action aligned with
Getting started. Profile retains its existing relaunch link. Cards use existing
theme variables, viewport clamping and internal scrolling for short screens.
The positioning code prefers space beside/above/below the actual control and
uses tighter cards in short windows. Missing targets keep usable navigation.
The search spotlight includes only visible result content inside a temporarily
height-limited, scrollable list, keeping the card usable without lighting unrelated
chat areas. Leaving Search removes this layout limit.
Resize, scrolling and dynamically rendered search results update the spotlight
and access policy. Page exit removes guards/overlays and cancels pending work.
No tour library, dependency, schema or eligibility changes are introduced.

## Verification and local acceptance

Automated checks use synthetic accounts and providers. SQL was statically reviewed,
not executed or PL/pgSQL-compiled. They do not establish hosted Supabase behavior
or replace local Chrome acceptance.

1. Before migration, register/log in and manually launch from Help/Profile. Confirm
   existing settings/chat work and progress tracking gives the migration notice.
   Review and apply the whole additive SQL transaction manually when approved.
2. Confirm an existing account never auto-prompts. Register a new disposable
   account after activation, log in, and check invitation Skip → Cancel and
   Skip → Proceed with Skip. Reload and log in again to check persistence.
3. On another new account, Start, click outside to confirm it is ignored, use Next/Back, cancel a
   middle-step Skip, then finish with Done. Refresh mid-tour separately and verify Start consumed the
   invitation. Confirm no conversations/prompts were created by the tour.
4. Relaunch from Help and Profile with a composer draft. Check manual tours keep
   completed/skipped history, draft text, model/fallback values and sidebar state.
5. Test keyboard/Escape, touch, 320–390px and a short window in your themes.
   Scroll the real list, type in search and composer, inspect model/fallback and
   account controls. Confirm zero sends/saves/navigation, retained draft text,
   restored search/settings/scroll and normal chat behavior after exit.
6. Try two tabs and a temporary offline interruption. Confirm failures are truthful,
   notifications dismiss, chat remains accessible, and later status reflects the
   actual saved account state.

### Original implementation verification (historical)

| Command | Actual result |
| --- | --- |
| `python tools/run_tests.py` | 242 passed, 0 failed |
| `node tests/browser/walkthrough.cjs` | 23 passed, 0 failed, 0 skipped |
| `node tests/browser/new_chat.cjs` | 36 passed, 0 failed, 0 skipped |
| `node tests/browser/keyboard_shortcuts.cjs` | 11 passed, 0 failed, 0 skipped |
| `node tests/browser/auth_smoke.cjs` | 10 passed, 0 failed, 0 skipped |
| `node tests/browser/sidebar.cjs` | 14 passed, 0 failed, 0 skipped |
| `node tests/browser/smoke.cjs` | 7 passed, 0 failed, 0 skipped |
| `node tests/browser/exchanges.cjs` | 9 passed, 0 failed, 0 skipped |
| `node tests/browser/regeneration.cjs` | 12 passed, 0 failed, 0 skipped |
| `node tests/browser/dashboard_loading.cjs` | 18 passed, 0 failed, 0 skipped |
| `node tests/browser/final_regressions.cjs` | 19 passed, 0 failed, 0 skipped |

All **159 browser scenarios** passed with no uncaught page JavaScript errors.
Python compilation and JavaScript syntax checks passed. Added-line whitespace
checks passed. Invitation, desktop spotlight, short/mobile card and Skip
confirmation previews were visually inspected. The final positioning favors
placing a card beside a target when space permits; short screens clamp the card
and scroll its explanatory text while keeping navigation available.

Tests reused the existing temporary headless Chromium/Playwright runtime and
pinned Markdown/sanitizer assets through the existing harness environment options.
No packages or repository dependencies were added for this feature. The original
binary background assets were restored locally through base64 retrieval and
verified against their Git blob hashes. Auth layout diagnostics initially failed
while those files were absent; the auth suite then reran with all 10 scenarios
passing. Other diagnostic fixes corrected fixture target selectors and focus
expectations without weakening production guards or removing scenarios.

Live Supabase migration/transition behavior, local Chrome and real integration
remain unverified. Automated registration tests simulate the database default;
user acceptance must confirm it in the hosted database after manual SQL review.

### Historical Feature 6 merge review (before integration)

This branch imports no Feature 6 code and uses no Feature 6 migration. Read-only
three-way file checks against Feature 6 commit
`654d06888cb1cb1927c687daa794569657c8950e` found overlapping edits in `app.py`,
`templates/index.html`, `templates/dashboard.html`, `tests/test_security.py`,
`tests/browser/server.py` and `docs/README.md`. These need merge resolution and
combined regression review if both branches are integrated. No branch merge,
rebase, cherry-pick or change to Feature 6 was performed. Preserve both features'
independent controls/configuration, fixture flags and route audit entries during
that separately authorized integration.

### Guided tour interaction refinement verification

| Check | Actual result |
| --- | --- |
| `python tools/run_tests.py` | 242 passed, 0 failed |
| Walkthrough browser suite | 34 passed, 0 failed, 0 skipped |
| New Chat browser suite | 36 passed, 0 failed, 0 skipped |
| Keyboard shortcuts browser suite | 11 passed, 0 failed, 0 skipped |
| Sidebar browser suite | 14 passed, 0 failed, 0 skipped |
| Smoke browser suite | 7 passed, 0 failed, 0 skipped |
| JavaScript syntax checks | Passed for all changed scripts and the browser suite |

All **102 browser scenarios** passed. The focused suite covers ignored outside
clicks in each tour mode, real list wheel/keyboard/touch scrolling, demo New Chat,
search feedback and cache restoration, retained composer drafts with blocked
sends, temporary model/fallback inspection, account-menu restrictions, focus
cycling, seven themes, mobile taps and short viewports. Help launcher and mobile
previews were visually reviewed. The existing temporary Chromium/Playwright
runtime was reused; no dependencies were added.

This refinement adds no migration and changes no backend eligibility or account
status behavior. The original manual migration requirement above remains
unchanged; no SQL was executed. Local Chrome acceptance, hosted Supabase and real
provider behavior remain unverified. Very short windows use a scrollable compact
card; acceptance should include the user's actual window size and browser zoom.

### Search visibility and native model contrast refinement

Search now exposes the input and visible result titles/message previews (including
loading, unavailable and zero-match feedback) through the same spotlight. The list
remains read-only to navigation/actions, while wheel/touch scrolling works. The
spotlight follows asynchronous results, list scrolling and viewport changes; its
result viewport is capped at the smaller of 26dvh and 200px during this step only.
In windows at most 480px tall, inactive role filters and group headings are
temporarily hidden to leave room for the actual result text. This applies only
to Search; filters remain read-only during the tour as before.
Original query, role, list layout and scroll restore on leaving Search. The seven
steps, outside-click behavior and account lifecycle remain unchanged.

The permanent native `#model-selector` uses the active theme's `--scheme` plus
explicit option `--text`/`--panel` colors. This applies outside and inside the tour
without changing the native select, catalog, values, responsive size or model
handlers. No fallback selector rules were changed.

Native popup rendering depends on the browser and operating system. Computed
option styles and contrast checks are regression evidence, not proof of every
Chrome popup. Final Windows/local Chrome acceptance remains with the user in
Stealth/dark and Light, both outside and inside the tour. Check fallback controls
and ordinary sidebar search/jump navigation alongside the corrected visuals.

Refinement checks:

| Check | Actual result |
| --- | --- |
| `python tools/run_tests.py` | 242 passed, 0 failed |
| Walkthrough browser suite | 38 passed, 0 failed, 0 skipped |
| New Chat browser suite | 36 passed, 0 failed, 0 skipped |
| Sidebar browser suite | 14 passed, 0 failed, 0 skipped |
| Smoke browser suite | 7 passed, 0 failed, 0 skipped |
| Keyboard shortcuts browser suite | 11 passed, 0 failed, 0 skipped |
| Changed JavaScript syntax and added-line whitespace | Passed |

The 106 browser scenarios use synthetic accounts/services and check uncaught
page errors. Added cases cover delayed matching previews, zero matches, read-only
result clicks, scrolling, resize to 320×300, Next/Back/Skip restoration, and native
model styles/contrast in Stealth and Light. Existing New Chat tests exercise normal
sends; model checks also verify ordinary selection and temporary tour selection.
Rendered headless Chromium screenshots were reviewed for desktop/mobile search,
short search layout and real opened native model popups in both themes, outside
and inside the tour. These show readable option labels in this runtime; they do
not replace Windows Chrome acceptance. A scrolling regression fixture now waits
for native PageDown animation to settle before checking exit restoration.

Only existing pinned Python requirements and temporary browser test assets were
installed in the execution environment; repository dependencies were unchanged.
No migration, backend or Feature 6 changes were made. The branch remains based on
its pre-Feature-6 history. Current main also edits `static/style.css`, and the
previously documented overlapping files still need separately authorized
integration review; main was not merged, rebased or cherry-picked here.

## Feature 6 / Feature 11 integration verification

This section supersedes the earlier pre-integration overlap notes. The approved
merge combines main `f04550fbd210c5650d3eefa6fcb3870ea9202dd5` into walkthrough
HEAD `76e2d0c0ac7670421ebba396bb3ace6b59fbf4de`, preserving both histories with
walkthrough as the first parent and main as the second parent. Main is not changed
by this work; the later feature-to-main merge remains the user's decision.

Six files required conflict resolution:

| File | Combined behavior retained |
| --- | --- |
| `app.py` | Both imports, authenticated/no-store endpoints and template contexts; request-local tone capture for generation/edit/regeneration plus tour route registration |
| `templates/index.html` | Greeting heading/config/script alongside tour config, overlay, launcher and scripts |
| `templates/dashboard.html` | Compact Personalization plus Profile guided-tour relaunch |
| `tests/browser/server.py` | Independent fixture flags, combinable through named arguments |
| `tests/test_security.py` | Both POST endpoints in the route audit and malformed/missing-CSRF coverage |
| `docs/README.md` | Both feature guides and manual migration links |

`static/style.css` merged cleanly, retaining welcome wrapping and native model
option contrast. Feature-specific production modules, walkthrough assets and
both SQL files were verified against their parent Git blob hashes. No migration
was modified or executed, no provider code was redesigned, and no dependency was
added. The welcome/tone SQL and tour SQL remain independent manual instructions;
their actual applied status is unverified.

The personalization and walkthrough browser suites now enable both fixture flags.
Added combined checks verify both Profile sections and both index integrations,
autosaved tone, greeting/draft stability through tour relaunch, independent
account-scoped persistence, and independent missing-schema degradation. The
existing owner/CSRF, tone snapshot/fallback, recovery and cancellation tests remain
intact.

| Command / suite | Final result |
| --- | --- |
| `python tools/run_tests.py` | 261 passed, 0 failed |
| `node tests/browser/personalization.cjs` | 25 passed, 0 failed, 0 skipped |
| `node tests/browser/walkthrough.cjs` | 39 passed, 0 failed, 0 skipped |
| `node tests/browser/new_chat.cjs` | 36 passed, 0 failed, 0 skipped |
| `node tests/browser/keyboard_shortcuts.cjs` | 11 passed, 0 failed, 0 skipped |
| `node tests/browser/sidebar.cjs` | 14 passed, 0 failed, 0 skipped |
| `node tests/browser/exchanges.cjs` | 9 passed, 0 failed, 0 skipped |
| `node tests/browser/regeneration.cjs` | 12 passed, 0 failed, 0 skipped |
| `node tests/browser/smoke.cjs` | 7 passed, 0 failed, 0 skipped |
| `node tests/browser/final_regressions.cjs` | 19 passed, 0 failed, 0 skipped |
| Python compilation, related JavaScript syntax, conflict-marker and new-line whitespace checks | Passed |

All **172 browser scenarios** passed in the final runs with no uncaught page
errors. They reused the existing temporary Chromium/Playwright runtime and pinned
Markdown/sanitizer assets; none of the requested nine suites was skipped. These
are synthetic service tests, not live Gemini or Supabase verification.

The first keyboard run found an outdated exact-storage expectation: Feature 6
adds account-scoped greeting queues, while logout intentionally clears only the
active account's drafts/recovery. The assertion now explicitly includes both
greeting cache keys and checks their full contents, retaining the exact draft
cleanup assertions. No production storage cleanup behavior changed. A subsequent
run had one typing assertion (`gn?`) observe `gn`; it passed unchanged on the next
complete keyboard run. This intermittent runtime observation remains recorded
rather than removing the assertion.

User acceptance is still required in local Chrome: exercise Personalization
autosave/Edit/Delete/Restore defaults, greeting/draft behavior, normal and tour
model/fallback inspection, search preview visibility/read-only clicks, tour
relaunch/lifecycle and cancellation/recovery. Confirm real persistence only after
separately reviewing the intended database's migration status. No deployment or
feature-to-main merge was performed here.

### Manual launch popup regression verification

The regression test observed `showModal` followed by `show` before this fix,
confirming that the manual path rendered the invitation before opening Step 1.
Manual and automatic launch now branch before any dialog rendering; the automatic
Welcome/Start Tour/Skip invitation is unchanged.

Tests intercept actual dialog-opening methods and record `data-mode` transitions,
rather than only waiting for the invitation to disappear. Six repeated manual
launches cover both Help and Profile, saved drafts, historical/skipped/completed
accounts, and delayed Start responses. Automatic invitation choice/confirmation,
missing-schema and expired-session warnings are also checked. The new regression
failed on the original script and passed after the focused change.

| Check | Final result |
| --- | --- |
| `python tools/run_tests.py` | 261 passed, 0 failed |
| Walkthrough browser suite | 41 passed, 0 failed, 0 skipped |
| Personalization browser suite | 25 passed, 0 failed, 0 skipped |
| New Chat browser suite | 36 passed, 0 failed, 0 skipped |
| Keyboard shortcuts browser suite | 11 passed, 0 failed, 0 skipped |
| Smoke browser suite | 7 passed, 0 failed, 0 skipped |

JavaScript syntax and added-line whitespace checks passed. The 120 browser
scenarios reuse the existing headless Chromium runtime and synthetic services;
local Chrome and hosted Supabase/Gemini acceptance remain unverified. No schema,
Feature 6 code, migration or dependency change was needed.
