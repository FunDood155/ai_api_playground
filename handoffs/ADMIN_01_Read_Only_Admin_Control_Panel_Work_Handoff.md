# TARVX — ADMIN_01: Read-Only Admin Control Panel (V1)

**Status:** Prepared for user-authorized Work implementation; this document itself does not authorize code edits.
**Repository:** FunDood155/ai_api_playground
**Existing target branch:** feature/ui_fine_tuning
**Last inspected code HEAD:** 5939a17bbea153ac5ed85fc4dd22e83e5038868a — add smart starter prompt snippets
**Exact implementation commit message:** add read-only admin control panel
**Scope:** ONE coordinated, read-only Admin Dashboard feature restricted to the existing database account whose username is exactly dk. Feature 4B visual polish remains on hold. No database migration or new infrastructure in V1.

## 1. Objective and code/database evidence

Replace the current Dashboard > Admin "Wrong door!" placeholder with a compact, dark-first, responsive read-only administrator interface for account list, daily/weekly activity, support submissions (error reports, feedback, suggestions) and app reviews.

Read-only reconnaissance (2026-11-17):
- The existing /dashboard GET route in app.py exposes tabs Overview, Analytics, Activity, Profile, Admin to ALL signed-in users. The current Admin branch in templates/dashboard.html is only a placeholder.
- Users are stored in public.users; the login flow validates a password, stores an authenticated numeric session user_id, and session username is also present. Registration enforces a unique username. Live read-only Supabase verification found exactly ONE account with exact username dk, and one unique constraint for users.username. Do NOT write identifying account IDs to GitHub.
- Individual user Dashboard metrics are in dashboard_metrics.py. Daily requests count recorded user-role messages; UTC timestamps and missing historical metadata are handled carefully.
- Feedback & Support is in feedback_support.py with an existing private public.support_submissions table and four kinds: error, feedback, suggestion, review. It has title, optional details, user_id, created_at, status (submitted/reviewed/closed), review rating (1–5 only for reviews), optional feature and consent-limited diagnostics. Read-only live verification confirmed the table exists. Existing private SELECT rights for the backend must be respected. The Support form has no public submission history endpoint.
- docs/feedback-support.md currently says submissions are only managed in the Supabase Dashboard. Update precisely to describe the NEW protected, read-only admin view; never expose a public read endpoint.
- This is a new admin feature, NOT permission to access private chat messages or private files.

## 2. Mandatory security and access boundary (Acceptance A — highest priority)

- The sole permitted administrator identity is the *existing* account with verified current database username **exactly** dk, bound to that account's **stable numeric users.id**. Never authorize from username supplied in URL, request body, JavaScript, display_name, client role, query parameter, or stale session username alone.
- Add one private backend configuration variable **TARVX_ADMIN_USER_ID**. It must be explicitly configured by the operator *outside GitHub* to the existing dk account's numeric ID. Do NOT hardcode the ID in source, docs, tests or commits; do NOT require an administrator password or expose any credentials. No schema migration required.
- For every request to the admin view or any data endpoint, read the authenticated session user_id and resolve/verify the corresponding database users row; require all of: valid authenticated numeric ID, configured valid positive numeric TARVX_ADMIN_USER_ID, equality of session ID and configured ID, equality of database account row ID with that ID, and exact case-sensitive username 'dk'. The database row must be authoritative.
- On missing, malformed, wrong or changed config, missing/deleted db user, changed username, ambiguous/missing database response or DB/authorization error: FAIL CLOSED. No admin UI or data; do not silently authorize by checking username alone.
- In normal user dashboards, remove the visible Admin tab for everyone else. Only the verified dk account sees it. If any unauthorized user sends GET /dashboard?tab=admin directly (including case variations), return 403, not the placeholder, admin metrics, partial data or a silent redirect to an apparently valid admin page. Unauthenticated users use the existing login redirect.
- Never call cross-user queries until access is confirmed server-side. Avoid exposing admin datasets in HTML/JSON/context variables to unauthorized users. Guard every potential admin-only endpoint independently even if tabs are hidden. Add private/no-store response headers, no debug errors or secret-bearing logs, and avoid leak through cache or browser history.
- Do NOT change ordinary login, registration, passwords, other Dashboard tabs, authorization rules for users, Flask sessions, user ownership, Supabase grants, RLS policies or auth providers.

## 3. Admin V1 navigation / UI (Acceptance B)

- Retain existing /dashboard and its Overview, Analytics, Activity, Profile tabs for all authenticated users. Verified dk additionally receives Admin tab. Prefer the existing Admin tab rather than a new global nav, link for everyone or a second dashboard.
- Replace only the Admin placeholder with a clean admin-only dashboard: compact summary cards and clear sections such as Overview, Users, Activity, Support, Reviews. Can be stacked/anchored on a single Admin tab; do not introduce a complicated multipage product.
- Use TARVX existing dashboard style/tokens and all seven themes (tarvx, dark, light, espresso, aqua, forest, plum). Readable at 320/390px mobile and desktop, no horizontal overflow; dense user/ticket tables must scroll within their own container or stack sensibly.
- Avoid decorative charts with invented values. Prefer simple HTML/CSS activity summaries, accessible data tables and small charts only where data are verifiably available. Do not introduce any new JS framework, chart library or dependency.
- Read-only everywhere: no Delete, Ban, Edit user, View chat, Reply, Assign, Close ticket, Mark reviewed, Set rating, export of other people's data, bulk selection or mutating actions. No new POST/PUT/PATCH/DELETE endpoints.

## 4. Users directory and aggregate overview (Acceptance C)

- Provide a paginated, bounded list of registered accounts with: numeric user ID, username, optional display name, registration date if known, total currently saved conversations, recorded prompt count and most recent recorded prompt time. Admin account is clearly distinguishable without changing account data.
- Search by username or display name may be added if simple and safely bounded, but is not required for V1. Use stable sorting and safe pagination with nonnegative limits and a reasonable page size (e.g. 20/25). Display totals based on actual database counts, not the number of rows returned on one page.
- For historical accounts missing created_at, label Unknown/Unavailable; do not infer registration date from first prompt.
- Last recorded prompt means a stored user-role message timestamp; do NOT call it "last login" or "online now". Conversations with no message activity should display No recorded prompts.
- Do not show password_hash, emails (unless a separately approved need arises), API keys, tokens, conversation titles/text, private file names/contents or profile images beyond minimal public display names. Never fetch password_hash even temporarily in a projection.

## 5. Daily/weekly activity analytics (Acceptance D)

- Summarize across all accounts using only required metadata/projections from users, conversations and messages. Resolve user ownership from server-backed conversation.user_id, not from a client-supplied identifier.
- Define Active user as a distinct account with at least one persisted user-role prompt during the selected UTC period; this is NOT sessions, site visits, last login, or real-time presence.
- Show daily and weekly prompt counts, distinct active users, recorded AI response count and, if reliable, failed user prompt count. Include summary of new users based only on non-null users.created_at. User may select recent 7 days and recent 30 days; daily trends for recent 14/30 days and weekly trends for last 8–12 ISO weeks are acceptable. Label all windows/timezones unambiguously (UTC, weekly Monday–Sunday).
- Respect existing dashboard definitions of user-role requests vs ai-role responses, failed/pending status and missing historical metadata. Do not double count AI model attempts or regenerated versions as fresh user prompts unless explicitly and accurately classified. Never fabricate usage, token counts, login activity or quota.
- Implement queries with bounded/paginated projections and efficient server-side aggregation where feasible; no reading message content or N+1 full-history fetches. Avoid silently showing truncated totals if backend query limits are hit. If an exact metric cannot be safely computed with existing schema/query tools, surface an accurate "Unavailable" state and explain the limitation; do not introduce schema/RPC migrations without new approval.
- Preserve personal Dashboard metrics/exports and avoid cross-account leakage into those user-scoped views.

## 6. Support tickets, feedback, suggestions and reviews (Acceptance E)

- Read the existing private support_submissions table through the already-trusted server-side Supabase backend role; do not change RLS, permissions, GRANT/REVOKE, migration files or support submission behavior. Verify the existing role can SELECT; if not, stop and report the access blocker instead of weakening DB security.
- The Support subsection lists error reports, general feedback and feature suggestions, including receipt UUID, kind, title, complete submitted details when expanded, created_at in UTC, associated username/user_id, existing status and affected feature for errors. Optional consent-limited diagnostics can be shown only within this verified admin view and labeled as user-reported; never expose raw secrets, chat contents, full user agent or private files.
- Reviews subsection lists review title/details, associated user, date and integer 1–5 rating, with a meaningful average and distribution computed from existing review rows. Handle zero reviews and missing data honestly.
- Paginate submissions with stable sort (e.g. created_at desc + unique ID). Support a simple kind filter and optionally existing status; distinguish "status label" from actual ticket management. Do not imply a human response SLA, email notification, or ability to update a status.
- Keep /support, POST /support/submissions, rate limits, CSRF, reference receipts, optional diagnostic consent and private user isolation untouched. No public support history, user review feed or non-admin list endpoints.

## 7. Failure handling and secure performance (Acceptance F)

- Unauthorized access: no admin query and no admin markup/data. Direct attempts 403; anonymous redirects to login. No login/registration side effects.
- Backend query failure: show a compact admin-only "Admin data temporarily unavailable" state, without raw SQL/HTTP secrets or partial cross-user rows accidentally becoming publicly visible. Choose consistent fail closed behavior for authorization failures.
- A failed admin view must not crash ordinary users' dashboard/profile/chat or make them depend on broad service-role reads.
- Use semantic table headings, screen-reader labels, reasonable mobile spacing, empty states, accessible filtering/pagination controls and theme-compliant contrast. Avoid browser-cached private admin data.
- No mutation of live accounts or existing support rows. In particular status submitted/reviewed/closed must remain unchanged.

## 8. Expected implementation paths (scope authorization)

Read newest branch code before editing. Anticipated files, keep changes minimal:
1. app.py — minimal server-side guard + Admin tab conditional context; optionally one standalone GET endpoint if necessary and independently guarded.
2. New admin_dashboard.py — isolated read-only permission helper, metadata-only aggregation, pagination and view helpers.
3. templates/dashboard.html — remove Admin tab for other users and replace Admin placeholder with admin-only markup (or a small new templates/_admin_panel.html include).
4. static/dashboard.css — only new narrowly scoped Admin styling, preserving all seven existing themes. static/dashboard.js only if absolutely needed for accessibility/chart, avoid unnecessary JS.
5. tests/test_admin_dashboard.py (new) plus updates to tests/test_dashboard.py / tests/test_feedback_support.py where expectations are directly affected. Optional focused tests/browser/admin_dashboard.cjs or existing browser suite extension if runtime allows.
6. docs/admin-dashboard.md (new) + small accuracy update to docs/feedback-support.md describing restricted read-only view.

Do not edit other source, dependencies, migrations, config secrets, main chat UI, Voice Input, Project Delete, or starter prompts. Stop and report before widening scope.

## 9. Test/acceptance matrix

A. Secure role binding:
- dk with correct configured ID gets Admin tab and 200 on /dashboard?tab=admin;
- normal Account 2, similarly named DK/dk2, forged session username or forged request args do not;
- valid session other than the configured ID gets 403;
- unauthenticated redirected to login;
- missing/invalid/wrong TARVX_ADMIN_USER_ID fail closed;
- deleted/renamed dk row fails closed; all data queries only after admin authorization;
- admin html includes no password hashes, API keys, chat transcripts or secrets.

B. UI navigation: four ordinary dashboard tabs remain for all; only dk sees Admin; theme and narrow/mobile alignment; existing personal Dashboard remains user-scoped.

C. Users directory: correct counts across users, pagination with >1 page and sparse historic rows; zero-user and no-conversation cases; no password field fetched.

D. Activity: exact UTC daily and ISO-week boundaries, distinct active-user counts for repeated prompts, no doubling on model attempts, missing timestamps, failed/pending records, conversation ownership, deleted history and no fabricated data.

E. Support/reviews: each existing kind; all readable fields, optional details, no reviews, rating average/distribution, pagination and status only visible/read-only; nonadmin direct access denied, no new public submission read endpoint.

F. Non-regression: login, support submission/CSRF and privacy, dashboard overview/activity/analytics/profile, admin error isolation, sensitive fields omitted. Test using synthetic fixtures; no real live data access in Work tests.

Suggested focused commands: python -m unittest tests.test_admin_dashboard (if importable), python -m unittest discover -s tests -p "test_dashboard.py", and python -m unittest discover -s tests -p "test_feedback_support.py". Run available browser checks (e.g. node tests/browser/dashboard_loading.cjs) and any new admin browser suite only when Playwright+Chromium are available. Tests NOT RUN must be reported explicitly; mocks do not prove real Supabase integration.

## 10. Environment and rollout

This feature should require NO SQL migration and NO new database objects; it reads existing verified tables. The operator will privately set TARVX_ADMIN_USER_ID in the local/deployment environment to the existing dk account ID AFTER implementation review, never committed. Do NOT retrieve, commit, disclose, log or guess this ID as a secret or embed it in test fixtures as if it were the real live ID. Unit tests can use synthetic IDs. Until configured, no admin has access (fail closed). The user/Main Chat will perform local verification on two accounts.

Do not edit the actual .env or inspect credentials. Do not call Supabase live queries or mutate user data during implementation. Any missing database prerequisite or privilege should be reported for discussion instead of bypassed.

## 11. GitHub authorization and completion report

Only after user sends the accompanying Work implementation prompt:
- Work may use GitHub tools to inspect latest branch HEAD, edit only authorized files above on existing feature/ui_fine_tuning, run relevant available tests, commit exact message **add read-only admin control panel**, and push ONLY to feature/ui_fine_tuning.
- No new/deleted branches, changes to main, merges, force pushes, history resets, unauthorized SQL, permissions changes or unrelated feature work.

Return changed files, starting/final commit SHA, acceptance A–F status, tests with exact results/NOT RUN, any missing prerequisites, security considerations, GitHub commit/push status and step-by-step user local verification. Stop after ADMIN_01. Feature 4B remains postponed.
