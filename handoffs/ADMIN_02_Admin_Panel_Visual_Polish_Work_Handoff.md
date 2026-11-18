# TARVX — ADMIN_02: Admin Panel Visual Polish (UI-only)

**Status:** Approved for creating this Work handoff; implementation is authorized only when the user sends the accompanying Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing authorized implementation branch:** feature/ui_fine_tuning
**Baseline GitHub HEAD inspected:** 83fe0f494f2ec76274d60e4f5c75f203c1f82ff9 — add read-only admin control panel
**Exact implementation commit message:** polish admin control panel ui
**Type:** ONE focused presentation-only refinement of the existing protected Admin tab. Absolutely no functionality or database changes. The user will inspect the final layout in the real local TARVX app.

## 1. Goal and user-supplied screenshots

The user supplied three 1648px-wide local Chrome screenshots of the live Admin tab at /dashboard?tab=admin, showing:
- Overview summary tiles with real users, chats, prompts, active users, AI responses and new users.
- A dense Users table and Daily/Weekly activity sections.
- A long Support list of repetitive large outlined ticket cards with tiny title/status/receipt information.
- Reviews showing aggregate average and rating distribution, followed by similar cards.

The system functions; the user wants it to look like a polished product, not raw database rows. Improve hierarchy, spacing, typography, navigation, support/review presentation and compact responsive behavior, using the existing TARVX design tokens. Keep it visually mature, restrained, clear and information-dense rather than oversized or flashy. Screenshot content is only visual evidence; do not hardcode any shown counts, usernames, dates or receipts.

## 2. Verified frontend baseline

Read current branch HEAD and these files before editing:
- templates/_admin_panel.html (108 lines at baseline): all Admin UI markup, section IDs #admin-overview, #admin-users, #admin-activity, #admin-support, #admin-reviews, .admin-jump, .admin-summary, .admin-table-scroll/.admin-table, .admin-submission, native details/summary, .admin-rating-distribution, .admin-pagination, and GET filters.
- static/dashboard.css: existing global dashboard rules; admin-only CSS near end of file (roughly lines 391–434).
- templates/dashboard.html: global Dashboard header/tabs and `{% elif active_tab == 'Admin' and admin_verified %}` include. DO NOT change the global Dashboard layout or security gate.
- tests/browser/admin_dashboard.cjs: existing checks for admin vs nonadmin, GET-only filters, native disclosures, all seven themes, 320/390/1366 responsive layout and paging.
- docs/admin-dashboard.md: original read-only feature behavior/security; may add a brief UI update without rewriting access/security docs.

No new screen/page, no CSS framework, and no JS is required.

## 3. Required design improvements (Acceptance A — header and navigation)

- Present the existing Admin Control Panel heading and subtitle as a clear compact title block, with a subtle Administrator/read-only identifier, deliberate typography and spacing.
- Make the five existing same-page anchor links Overview, Users, Activity, Support, Reviews look like intentional segmented tabs or low-profile pill links with hover/focus and clear grouping. Preserve real href targets, anchor focus, keyboard navigation and browser history/fragment behavior. Do NOT convert them into JS tabs, hide inactive sections, or introduce a router.
- Keep the existing timestamp/caveat (independent, non-atomic reads, deleted history excluded) legible as subtle supporting text, not a giant warning. Never drop or alter its meaning.
- A sticky same-page nav is optional ONLY if it causes no overlap, broken anchors, modal interference, or viewport clipping. Prefer a simple nonsticky nav if unsure; appearance matters more than animation.
- Scope changes to .admin-panel; no redesign of global Dashboard tabs, user Profile or main chat.

## 4. Overview and Users visuals (Acceptance B)

- Give the six existing summary metrics a more refined card grid: consistent card heights, restrained contrast, clearer labels, prominent tabular numbers, good gaps and responsive 3/2/1-column behavior as space allows.
- Keep every existing metric, label, window qualifier and real value. Preserve the exact 7/30-day GET filter; place controls neatly without changing method, names, values or logic.
- Group the four existing Support counts visually as compact chips or a small subordinate row. Preserve all counts and labels. Never hardcode icon/number data or invent statistics.
- Improve Users table header emphasis, row rhythm, zebra or soft hover affordance (non-clickable), column alignment and number readability. Make username prominent; place the Administrator badge neatly next to the existing admin identity.
- Keep all seven columns, caption, all values, tabular numeric/date readability, stable ordering, pagination anchors, and genuine horizontal scroll region with keyboard accessibility. Never introduce fake account links or clickable rows.
- Long usernames and receipts must wrap safely without pushing the entire page horizontally.

## 5. Activity presentation (Acceptance C)

- Keep daily and weekly native <details><summary> disclosures and their current default open/closed states. Style summary rows as compact clean accordions with visual disclosure indicator, clear typography, focus and proper padding.
- Improve the activity table density, headers, scrolling frame, numeric alignment and spacing. Keep all columns, exact timestamps, UTC notes, missing-data statements and recorded-value semantics unchanged.
- Do not introduce charts, recompute metrics, rewrite data, or change date filtering/query logic. Retain accessible scroll regions and keyboard focus.
- No automatic expand/collapse, JS handlers, animation that disrupts scrolling, or removal of existing help text.

## 6. Support and Reviews — highest visual priority (Acceptance D)

- Redesign each saved Support entry into a compact, readable, polished record card. Use a strong title, a subtle existing status badge, a distinct type/kind badge (Error report, General feedback, Feature suggestion), legible author and UTC time metadata, receipt UUID in a quieter but still accessible position, and affected feature where present.
- Remove the separate repetitive plain-text kind paragraph ABOVE each Support card by moving the same kind information into its card; do not lose it. Refactor the existing Jinja submission macro conservatively so the Reviews records can reuse the visual structure.
- Keep the existing submitted/reviewed/closed statuses as they truly exist. Colored kind/status accents may use only existing theme tokens (var(--accent), var(--danger), etc.) with restrained fallback; don't invent urgency or new statuses. Do not use status badges that imply an administrator has taken action unless stored status says so.
- Preserve all the full text submitted by the user (including title, optional details), receipt UUID, username/user ID, created timestamp, optional affected feature, consent-limited diagnostics (when present), and the existing native <details><summary> reveal/keyboard behavior. Details can remain collapsed by default and must preserve multiline formatting, safe HTML escaping and long-word wrapping. Do not truncate real submission details.
- Handle very long titles, usernames and UUIDs gracefully; avoid giant blank gaps and show at least an obvious “Submission details” affordance. If adding decorative icons, prefer CSS/inline SVG with aria-hidden, no new icon package.
- Reviews: create a concise rating summary with the actual computed average, valid-ratings count and all existing 1–5-star distribution counts. Make each item's ACTUAL saved star rating and title more scannable without changing semantics or numerical calculations. Don't introduce feedback/reply/rating modification actions.
- Keep empty state, 0 valid ratings, missing/invalid rating note, existing page links and filters accurate and usable.
- Cards must remain READ-ONLY and must not show pseudo-action buttons that imply ticket editing, assigning, closing, replying or deleting.

## 7. Consistent visual polish and responsive/accessibility requirements (Acceptance E)

- Improve overall spacing rhythm: clear section boundaries; slightly more breathing room BETWEEN sections and less repetitive empty padding INSIDE each support/review record. Consistent border radius, restrained elevation, muted metadata and typography hierarchy.
- Use only existing CSS variables/theme tokens. Verify all seven themes: tarvx, dark, light, espresso, aqua, forest, plum. No hardcoded palette that becomes unreadable in light theme. Respect reduced motion.
- Desktop roughly 1366/1648px; mobile 390px and 320px. No document horizontal overflow or clipped cards/controls. Wide Users/Activity data tables can scroll INSIDE their own regions, preserving visible region label/focus; do not force 7-column table onto 320px.
- Do not alter the shared .dashboard maximum width or the global header/sidebar/chat background purely to fill the screenshot's desktop sides. This task is ADMIN-only.
- Keep semantic headings, captions, table header scopes, native details/summary, keyboard focus visibility, visible link focus, label/select associations, GET form behavior and touch target sizes. Do not hide elements only visually without considering screen-reader text.
- The page must work with scripts disabled aside from existing dashboard design; no new JS interaction introduced.

## 8. Absolutely preserve functionality and security (Acceptance F)

**No changes** to:
- app.py, admin_dashboard.py, feedback_support.py, dashboard_metrics.py or any other Python/Flask route/helper;
- Supabase database, SQL migrations, permissions, RLS, configuration, environment variables, account/admin authorization, session behavior, role checks or data queries;
- daily/weekly activity calculations, support and review counts, date filters, pagination query parameters, sorting, record contents or existing action links;
- read-only model (no POST forms, new endpoints, admin mutations, export, replies, user management, status changes);
- ordinary Dashboard tabs, Voice Input, Project Delete, sidebar, composer, Feature 4B, UI_07 starter snippets or other features.

Preserve current fragment IDs, filter field names, forms method=GET, hrefs and accessibility semantics. Existing admin tab hidden for nonadmin and direct 403 checks must remain unchanged. Style changes must not expose information to other users or bypass admin-only conditional rendering.

## 9. Scope and expected files

Authorized minimal paths:
1. templates/_admin_panel.html — small, conservative Admin-only markup/class changes to implement the design; preserve data loops, backend fields, IDs, forms, macros, and semantic HTML.
2. static/dashboard.css — Admin-scoped CSS only; keep ordinary Dashboard CSS unaffected.
3. tests/browser/admin_dashboard.cjs — strengthen visual/markup/responsive invariants, no replacement of authorization checks. Prefer a few focused assertions rather than a huge test expansion.
4. docs/admin-dashboard.md — brief updated visual description and how the user should review it.

Do not edit templates/dashboard.html, static/dashboard.js, Python modules, migrations, other template files or tests outside these paths unless a genuine blocker arises; STOP and report for separate authorization before widening scope.

## 10. Verification checklist

Execute available relevant checks and report exact results, NOT RUN when unavailable:
- Browser admin tests: `node tests/browser/admin_dashboard.cjs` if existing Playwright/Chromium available.
- Existing Python admin tests: `python -m unittest discover -s tests -p "test_admin_dashboard.py"` or equivalent existing harness.
- Adjacent read-only dashboard/support regressions where practical.
- Verify admin authorization tests (dk vs normal user; direct GET 403) remain untouched/passing.
- Verify anchors, 7/30-day GET filter, Support kind filter, users/support/reviews pagination and native disclosure keyboard events with no changed requests.
- Verify all seven themes at 1366, 390 and 320px and no outer horizontal overflow; validate tabs, support/review details, long content, table scrolling and focus.
- No changed factual metrics, user IDs, receipt IDs, labels or security attributes. No inserted fake statuses, chart data or new backend work.
- If screenshots/browser runs are unavailable in Work, report limitation; do not claim visually verified by the user's browser. The user will inspect the real local app and decide any further one-by-one tweaks.

## 11. GitHub authorization and Work completion report

Only after the user sends the matching Work prompt, Work MAY inspect latest branch, modify the authorized 4 files on existing `feature/ui_fine_tuning`, run tests, commit EXACT message:

`polish admin control panel ui`

Push ONLY to `feature/ui_fine_tuning`. No branch create/delete, main change, merge, force push, reset, unrelated refactor, dependencies, live database queries/writes or migrations.

Return branch/start/final SHA, changed files, acceptance criteria A–F, exact test results and NOT RUN details, commitment/push verification, and a concise local UI inspection checklist for the user. STOP after ADMIN_02; user/Main Chat will inspect screenshots/real app and decide if a further tweak is needed.
