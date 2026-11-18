# TARVX — ADMIN_03: Simplified Admin Dashboard

**Status:** Implementation plan approved for Work handoff; Work acts ONLY after the user sends the accompanying explicit Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing authorized branch:** feature/ui_fine_tuning
**Inspected branch HEAD:** f83fed2dc5abac6c638f98bf805add5367d25f0b (polish admin control panel ui)
**Exact implementation commit message:** simplify admin dashboard layout
**Type:** One focused **frontend-only presentation/information-abstraction** refinement of the existing read-only Admin view. NOT a functional rewrite or new admin feature.

## 1. User goal / latest screenshot feedback

After reviewing ADMIN_02 in the real local TARVX app, the user likes the clean, compact **regular Dashboard Analytics** tab more than the long Admin view. The user asks:
1. On the Admin tab, **remove the ordinary Dashboard header/title (“Dashboard”, welcome text) and ordinary Dashboard tabs (Overview, Analytics, Activity, Profile, Admin)**. Keep one small **Back to Chat** button and a dedicated **Admin Control Panel** heading. The Admin view itself continues to have its **five** same-page Overview/Users/Activity/Support/Reviews section links.
2. The Admin **Activity** area is too tall because a 30-day table is open by default. Display polished graphs first, matching regular Analytics visual density, and collapse the full daily/weekly tables behind an explicit “View detailed activity” disclosure.
3. The Admin **Support** feed is too long. Display only the **four most recent submissions on the current filtered/paginated support page** by default; offer an accessible **View all submissions on this page** native disclosure for remaining page items. Do NOT remove, mutate, truncate or conceal the ability to access original records.
4. Reduce visual noise, keep existing metric tiles/users/review summary attractive and functional, and preserve all counts, filters, pagination, support-details access and server security. The user will review the real local UI again and choose final approval / individual enhancements.

This task changes what is *initially visible*, not which data exist, who can view them, how they are calculated, or how admin filters work. **Do not implement new features or management actions.**

## 2. Verified existing code / important constraints

- templates/dashboard.html renders the shared <header class="header">, Back to Chat button, shared <nav class="tabs">, and conditionally includes templates/_admin_panel.html ONLY when `active_tab == 'Admin' and admin_verified`. Preserve server's authorization, Dashboard ordinary tabs, and private/no-store headers.
- templates/_admin_panel.html contains title/identifier, five .admin-jump anchors targeting existing #admin-* sections; .admin-summary and six actual metric values; GET admin_range (7/30) and support_kind filters; users/support/reviews pagination; native daily open / weekly closed details; and a per-submission <details> showing full text and consent-limited diagnostics.
- admin_dashboard.py::activity_rows produces **admin.activity.daily** (7 or 30 rows, currently reverse chronological) and **admin.activity.weekly** (8 ISO weeks, also reverse chronological). Each row includes date, end for weekly, prompts, responses, active, failed, pending, new_users. Daily .summary is a unique-users period aggregate; weekly row .active is the distinct active user count for THAT week, not a sum across days. Use exactly these current computed values; no changes in Python.
- Current public regular Dashboard Analytics charts are in static/dashboard.js (SVG helpers plotSeries/plotOverviewRequests) and corresponding admin-independent CSS in static/dashboard.css. Use them for stylistic inspiration. Do NOT call the existing chart functions with an incompatible shape or disturb Analytics charts.
- Current support list comes from admin.support.rows (at most existing page size, sorted newest first; filter/paging completed server-side); admin.support.total/page/pages retained. The four visible cards must be chosen from this **already-authorized, already-paginated** array, not from all 20/metadata-only rows. The next pages remain linked and are independent of the new disclosure.
- docs/admin-dashboard.md documents exact read-only authorization, recording definitions, 20K reporting limits, no live queries, and ADMIN_01/02 test status; preserve all of it.
- tests/browser/admin_dashboard.cjs currently asserts ordinary Admin tab plus five inner anchors, Daily details **open**, Weekly **closed**, that no <script> inside admin panel exists, all existing 20 support cards on a page, all theme viewports (1648/1366/390/320) and script-disabled behavior. Update affected tests for the newly authorized UI while preserving original security and functioning filters/paging checks.

## 3. Dedicated Admin header / navigation (Acceptance A)

- When and ONLY when the server-rendered authorized `active_tab == 'Admin'`, do NOT render the regular Dashboard branding/header/title/welcome row or ordinary Dashboard tab list. Instead show a dedicated, compact Admin header with TARVX identity, **Admin Control Panel** as clear top-level title, subtle "Administrator · read-only" and concise description, and the existing functional Back to Chat link/button to `url_for('home')`. Don't show duplicate Dashboard navigation.
- On every non-Admin tab, the shared header and tab list must remain exactly as previously, including existing conditional Admin tab shown only to the verified administrator. On ordinary tabs, the dk administrator can still click Admin to enter it; normal users must never see that entry.
- Keep one set of visible internal Admin same-page links: Overview, Users, Activity, Support, Reviews, with their existing #admin-* targets; no new JS tabs, extra control bar, duplicated labels, router, auto-scrolling hacks, or hidden sections.
- Keep existing private read timestamp / independent non-atomic/deleted-history caveat accessible and readable, but visually low emphasis.
- No modifications to Flask server-side `admin_verified` logic, configuration, identity check, URL route or access controls. Missing/unavailable admin data uses the existing safe fallback within the dedicated header.
- Keep the global Dashboard CSS unmodified for normal tabs. If necessary, add scoped class on Admin body/main in Jinja; design changes must not leak into standard Overview/Analytics/Activity/Profile.

## 4. Graph-first Activity section (Acceptance B)

- Replace the **always-expanded 7/30-row daily table** with an Admin-appropriate graph-first layout visually inspired by regular Analytics:
  1. **Daily prompts and AI responses** over currently selected 7/30 UTC days. Two clearly distinct, labeled series and a legend. Handle actual exact zeros, empty series and partial current day transparently.
  2. **Weekly active users** for the existing last eight ISO Monday–Sunday UTC weeks, with one plotted point/bar per week and clear dates. Weekly active figures are week-distinct users, not summed daily active users; the daily window selector does not change the existing independent 8-week coverage.
- Use values passed to the verified-admin template (`admin.activity.daily`, `admin.activity.weekly`). Preserve chronological axis direction (convert reverse-chronological rows for visual left-to-right dates, WITHOUT changing backend array order or table order). Support small datasets and all-zero charts without fabricated activity or division by zero.
- Charts should have a polished restrained SVG/HTML implementation (no new library), with proper series labels, axis/date labels, value tooltips or accessible point descriptions where feasible, and a concise empty/error fallback. Use current Analytics colors/theme variables and consistent card heights, not excessive empty space. At 320/390px stack them; 1366/1648px place side-by-side if legible. No horizontal page overflow.
- Read-only data delivery: a safe, Jinja-escaped `tojson` JSON script payload **only within the authorized Admin rendering branch** is acceptable; JS may read the data but must NEVER fetch admin data separately or store it in browser storage. Include only the existing relevant chart values/date labels (no users list, support text or private details). Ensure scripts-disabled behavior remains usable, and no new external JS/CSS dependency. If a chart render fails, show explanatory placeholder and keep detailed tables accessible.
- Below charts, use ONE native `<details>` wrapper initially **closed** with summary e.g. "View detailed activity". Inside it preserve **both original daily and weekly tables**, their ALL columns/captions, scroll/focus semantics and full currently selected rows. The two existing inner daily/weekly native disclosures may be preserved or simplified so long as both tables are reachable without JavaScript and the information is unchanged.
- Keep the existing activity explanation/unknown timestamp & registration caveats, but move long definitions into a quiet note or native info disclosure while preserving accessibility and complete meaning. Never delete warnings about missing data.

## 5. Condensed Support feed (Acceptance C)

- Keep the current GET `admin-support-kind` filter, hidden `tab`/`admin_range` fields, button labels, exact query keys/fragment and support pagination.
- On each current support page, show at most its **four newest records by default** (the initial four of `admin.support.rows`, which is already sorted newest-first). Preserve existing compact Support card markup, category and status badges, author/time, all submitted data fields and per-record native Details behavior.
- If the current page has more than four records, put ALL remaining rows (5 onwards) inside an obvious native <details> with summary "View all submissions on this page" or "View remaining N submissions". Collapsed initially. When opened, show real full card content, in the existing order, with all row fields, diagnostics and per-record details available. Do not permanently limit queries to four, and do not confuse paging with the disclosure.
- For 0–4 rows: no pointless empty disclosure. Keep current "No saved submissions for this filter" empty state.
- Preserve total record count and page navigation below the feed, visible even while remaining cards are collapsed, so users can reach other pages. If changing filter or page, allow native page load to reset the disclosure; no surprise automatic expand.
- For support title/receipt length and untrusted descriptions, preserve Jinja automatic escaping, line breaks, no string-based `innerHTML`, and browser/screen-reader access.
- Do not change Reviews in this scope beyond harmonizing necessary spacing. Keep full rating summary, distribution and records with existing paging. Do not implement new tickets, replies, status changes, exports or data retrieval.

## 6. Visual density and accessibility (Acceptance D)

- Match existing Analytics tab's modern, compact section heading / metrics / chart card rhythm. No need to copy every Analytics widget or enlarge the Admin page.
- Preserve all six overview stat cards and four support count chips, users table, filters and reviews; refine excessive explanatory text density by *presentation*, not by suppressing important qualifiers.
- Apply styling scoped to Admin HTML via class/ancestor selectors and existing seven TARVX themes: tarvx, dark, light, espresso, aqua, forest, plum. Use theme tokens; no hardcoded light-on-dark colors, new frameworks or extensive animations. Respect prefers-reduced-motion.
- Charts must not introduce inaccessible color-only distinction: add labels/legend. All native summaries/filters/paging/anchors keyboard accessible and focus-visible. 320px/390px mobile and ~1366px/1648px desktop without document overflow. Table horizontal scrolling contained in existing regions.
- Avoid changing the composer/chat backgrounds, regular Dashboard metrics, existing Analytics charts, sidebar, Support page, or standard Dashboard tabs.

## 7. Strict no-functional-change / security boundaries (Acceptance E)

- No edits to app.py, admin_dashboard.py, feedback_support.py, dashboard_metrics.py or any Flask backend file; no DB queries/RPC/migrations, Supabase permissions/RLS/auth/session/role changes, .env/config, user-data mutations or secrets.
- No changes to existing `dk`-only admin access verification, unauthorized 403, caching restrictions, support privacy isolation, data pagination/sorting, 7/30 filtering, request shapes, calculated metrics or count definitions.
- Do NOT add any new admin API endpoint, AJAX call, data mutation, chart tracking, analytics event collection or account-level browsing of conversations.
- Do not replace GET pagination with JS pagination, and do not replace native disclosures with hidden JS-only content.
- Preserve template automatic escaping and do not leak admin chart JSON to ordinary Dashboard tabs or unauthenticated users. Never put detailed support records or usernames in chart JSON.

## 8. Expected files and allowed changes (Acceptance F)

Work may modify ONLY these files on `feature/ui_fine_tuning`:
1. `templates/dashboard.html` — conditionally render dedicated Admin header rather than ordinary Dashboard header/tab strip on verified Admin view; no changes to ordinary tab presentation or security conditions.
2. `templates/_admin_panel.html` — Admin internal header/nav/graph containers and safe chart data; one closed detailed activity region; four-first Support with view-all disclosure. Preserve all data and forms.
3. `static/dashboard.css` — only Admin-scoped responsive card/chart/disclosure styles. Do not restyle global or regular Analytics rules.
4. `static/dashboard.js` — minimal separate Admin SVG chart rendering using existing DOM-safe SVG techniques; do not change existing Analytics renderers or form behavior.
5. `tests/browser/admin_dashboard.cjs` — update and expand access/UI/graph/7+30 days/filters/paging/disclosure/narrow viewport/theme/script-disabled checks. Adjust assertions that assumed shared Admin nav, Daily open and all 20 support records immediately visible.
6. `tests/test_admin_dashboard.py` — ONLY if template/UI assertions need updating; keep auth and data tests intact.
7. `docs/admin-dashboard.md` — short ADMIN_03 UI rationale and verification notes, preserving original privacy/security/spec and earlier implementation history.

Do not modify other files. If a genuine blocker requires any backend/schema/dependency/unlisted-file changes, STOP and report first; don't broaden scope.

## 9. Tests / acceptance matrix

A. Admin-only view: verified dk sees independent Admin header and exactly one Back to Chat; ordinary Dashboard heading/tabs absent ONLY while admin view is active; the other four normal dashboard tabs have original navigation and existing Admin entry for dk; non-admin Admin remains hidden, 403 for direct requests, unauthenticated login redirect; no unauthorized chart payload.
B. Graph accuracy: daily graph reflects existing precise date/value tuples for prompts and responses, weekly graph uses EXACT distinct weekly active values; chronological rendering, 7 and 30 UTC days, 8 ISO weeks, dates with zero activity, current partial day/week, no invented/summed users or source changes; empty/error fallback and safe zero-value scale.
C. Activity detail: initially closed "View detailed activity" disclosure; both original complete daily and weekly tables reachable and keyboard operable even when scripts disabled; all original columns, captions, explanatory notes and real data retained.
D. Support compact: 0, 1, 4, 5, 20 and later-page counts; first four visible, rest within closed native disclosure, all become visible when opened; existing details work for every card, escape unsafe user strings, filter and page links preserve params/fragments, same support totals, all records available without JS.
E. Visual/accessibility: themes tarvx/dark/light/espresso/aqua/forest/plum, 1648/1366/390/320 px, no page overflow; clear graph labels and accessible point value text, focus/tab, native disclosures, optional chart error state; no JS exceptions.
F. Non-regression: user/account auth, read-only admin, no other user's Admin access, ordinary Dashboard Analytics and its charts, user Profile, Support submission, regular dashboard loading and navigation; no backend/SQL/database writes.

Suggested commands (only if existing runtimes available):
- `python -m unittest discover -s tests -p "test_admin_dashboard.py"`
- `python -m unittest discover -s tests -p "test_dashboard.py"`
- `python -m unittest discover -s tests -p "test_feedback_support.py"`
- `node --check static/dashboard.js`
- `node tests/browser/admin_dashboard.cjs`
- `node tests/browser/dashboard_loading.cjs`
Mocked test passes do not prove live Supabase correctness or user-reviewed visual quality. If browser/Chromium missing, report NOT RUN (do not claim pass). User will test real local UI and report approval or refinement.

## 10. GitHub and scope authorization

Work starts ONLY after explicit copy-paste Work prompt from the user. On the existing `feature/ui_fine_tuning` branch Work may read latest GitHub code, edit ONLY the 7 authorized files, run relevant tests, commit the EXACT message:

`simplify admin dashboard layout`

Push ONLY to `feature/ui_fine_tuning`. No branch creation/deletion, main write, merge, force push, history reset, unrelated refactors, dependencies, or live database queries/mutations.

Report changed files, starting/final SHA, acceptance A–F outcomes, tests with actual results and NOT RUN reasons, push confirmation, and concise local UI review instructions. STOP after ADMIN_03. Do not claim user-approved completion in Work. Feature 4B main-chat visual polish remains on hold.
