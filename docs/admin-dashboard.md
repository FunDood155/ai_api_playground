# ADMIN_01 — Read-only Admin Control Panel V1

`/dashboard?tab=admin` replaces the placeholder with Overview, Users, Activity,
Support and Reviews. Existing personal tabs remain user-scoped. No new API,
management action, support reply/status mutation, export, migration or dependency
is introduced. Existing backend SELECT permissions are used without changes.

## Private operator activation

Keep the existing private `TARVX_ADMIN_USER_ID` during the code rollout.
When the plural setting is absent, the singular setting still requires the
stable numeric `users.id` of the account whose database username is exactly `dk`.

After the updated code is released separately, privately add
`TARVX_ADMIN_USER_IDS` with the comma-separated, verified `users.id` values of
the intended administrators and redeploy. Restart the Flask process when
changing local configuration. IDs must be positive ASCII decimal integers in
the signed 64-bit range. Surrounding whitespace is trimmed and duplicates
count once. A configured plural setting takes precedence even when blank.
A blank value or any invalid or empty token denies all Admin access.
Keep the setting absent to use legacy mode. Keep all real IDs private.

Every Dashboard request independently checks the authenticated integer session
ID against the active configuration and requires exactly one fresh database
`users` row with the matching integer ID. In plural mode the configured IDs
define access regardless of username. Removing an ID from the active list
revokes its access on the next request. Session usernames, display names and
URL arguments grant no privileges. Failed or ambiguous lookups hide the Admin
tab and return 403 for direct Admin requests. Anonymous requests retain the
login redirect. The Admin identity query omits password hashes.

After redeployment, sign in as each intended administrator and verify the Admin
tab and dashboard open. Sign in as an ordinary user and verify the tab is
hidden and `/dashboard?tab=admin` returns 403.

Admin HTML is private/no-store with Pragma no-cache, Expires 0 and Vary Cookie.
The existing theme script reloads pages restored from back/forward cache to
revalidate the account. No admin records are put in browser storage or JSON APIs.
As with any authorized private page, the operator must protect their session and
screen. Read-only privilege is enforced by the absence of any new write path;
this feature does not narrow the existing backend credential's database rights.

## Reporting definitions and limits

- Counts describe currently saved records, excluding deleted history. Active
  users are distinct owners of conversations with persisted user-role prompts.
  They are not logins, visits, online status or sessions.
- Daily reports cover recent 7 or 30 UTC calendar days through the read time.
  Weekly reports cover the last 8 ISO weeks, Monday–Sunday UTC, independently of
  the daily selector. The current day/week is partial. Future-dated records do
  not enter dated totals. Offsets are converted to UTC; legacy naive timestamps
  follow the existing Dashboard convention and are treated as UTC.
- User-role messages count as prompts; ai-role messages count as saved responses.
  Failed/pending counts require explicit stored statuses. Model attempts and
  separately stored regenerated versions are not new prompts. Historical null
  status is not classified as failure. Missing timestamps and registration dates
  are disclosed, never guessed from first activity.
- Directory counts are lifetime saved chats/prompts, not merely the visible page.
  Users sort by stable ascending ID; support/reviews sort by descending saved
  timestamp and receipt ID, 20 per page. Invalid page input uses page 1; pages
  beyond the end clamp to the final page. Review averages include only valid
  integer 1–5 ratings; empty/invalid ratings are not counted as zero.
- Reads project only user ID/username/display name/registration date,
  conversation ID/owner, and message ID/conversation/role/status/timestamp.
  No message text, conversation titles, emails, avatars, keys, tokens, private
  files, model payloads or password hashes are queried by admin reporting.
- Metadata is read in stable ID pages of 500 with exact-count verification and
  a hard budget of 20,000 rows **per table**. A smaller backend row cap, missing
  counts, duplicate IDs, detectable count changes or exceeded budget makes the
  report unavailable. No silently truncated totals are displayed. Only the
  visible Support/review pages fetch descriptions/diagnostics (at most 40 rows).
- Independent SELECTs cannot provide an atomic database snapshot; concurrent
  edits/deletions can change figures between requests. Detectable inconsistencies
  are rejected. These reports are operational summaries, not an immutable audit
  trail. Larger installations require separately reviewed server aggregation.

## Support privacy and failures

Support details are user-submitted text, escaped and expandable in the verified
admin view only. This includes complete submitted descriptions, which may contain
personal information the author entered despite the existing warning. Status is
read-only. Diagnostics show only recognized consent-limited fields, labeled
user-reported/unverified; arbitrary JSON, raw User-Agent, nonce and unknown fields
are omitted. There is no public history/reviews feed or chat-content lookup.

Missing schema or denied backend SELECT access returns the compact **Admin data
temporarily unavailable** state with no raw database errors or partial datasets.
Do not weaken RLS or grant browser access. Work made no live Supabase queries;
the operator must confirm existing backend SELECT access locally. If access is
denied, stop activation and review it separately. Ordinary users do not depend
on these broad reads; admin data failures do not affect their personal pages.

## Verification and local acceptance

Synthetic tests: `python -m unittest discover -s tests -p test_admin_dashboard.py`.
Regressions: `test_dashboard.py`, `test_feedback_support.py`, `test_authorization.py`
and `test_security.py` using the same discovery command. Optional browser suite:
`node tests/browser/admin_dashboard.cjs`; existing personal regression:
`node tests/browser/dashboard_loading.cjs` with the existing harness prerequisites.
Mocks do not establish live Supabase permissions or native browser rendering.

After configuration/review, test locally:

1. With configuration absent/invalid, verify no Admin tab and direct Admin 403.
2. With the correct private ID, log in as `dk`; check Admin, counts, directory
   pagination, 7/30-day daily windows, ISO weeks and Unknown historical dates.
3. Check all four saved Support kinds, complete expanded details, statuses,
   review mean/distribution, filtering and pagination. Do not change records.
4. Log in as Account 2 (and navigate back after logout). Admin must be hidden;
   direct mixed-case Admin URLs must return 403 without private rows. Personal
   Dashboard/exports/profile, login and Support submissions must stay unchanged.
5. Check keyboard focus, native details, long text, contained table scrolling and
   page overflow at desktop/320/390px in all seven themes. Confirm unavailable
   handling using offline mocks, never by altering live permissions or data.

No migration or live database operation is required/authorized by this task.

### Work execution results

Focused admin tests: 27 passed; personal Dashboard: 18 passed; Support: 20
passed; authorization: 19 passed; activity regressions: 10 passed. Security suite: 38 passed, 1 failed. The
existing POST-endpoint audit omits `workspace_project_delete`; the identical
failure was reproduced against the unchanged starting app. ADMIN_01 introduces
no new POST endpoint and does not modify Project Delete or that audit.

The new admin browser suite and existing Dashboard loading suite were attempted
but **NOT RUN**: Chromium aborts at startup with `socket() failed: Operation not
permitted`. Native keyboard behavior, actual layouts/contrast in seven themes,
and live Supabase SELECT privileges remain pending local verification. Python
rendering tests cover all seven theme attributes, not visual appearance.


## ADMIN_02 — presentation-only refinement

Admin now has a compact title/identifier and grouped same-page pill links,
3/2/1-column metric cards, subordinate Support count chips, clearer user tables
and pagination, and native daily/weekly accordions. Support kind labels are
inside compact records alongside their real status, with full author/date,
receipt, affected feature and expandable text/diagnostics retained. Reviews
have a prominent existing average, five distribution counts and actual per-item
ratings. All styling is scoped to `.admin-panel` using existing theme tokens.
No backend, authorization, filter, query, metric or database behavior changed.

For ADMIN_02, the existing Python suites passed: Admin 27, Dashboard 18,
Support 20 and authorization 19 (84 total). The browser suite passes JavaScript
syntax checking. Offline baseline/new template comparisons preserve all original
text/data tokens, GET controls/hrefs, IDs, disclosure defaults and table header
scopes across five populated cases plus empty/unavailable states. Non-Admin CSS
is byte-for-byte unchanged. These checks do not establish visual appearance.

The extended browser suite was attempted but **NOT RUN** because Chromium
could not launch in Work. Local visual/keyboard verification remains pending:
review all seven themes at 1648/1366px desktop and 390/320px mobile; check the
pill anchors, metric grid, table scrolling/focus, Support/review long text,
filters/pagination, and native disclosures (daily open, weekly closed initially).
The suite also covers scripts-disabled navigation and form/disclosure behavior.
Inspect the real locally running application before accepting the visual polish.

## ADMIN_03 — simplified, graph-first Admin presentation

The authorized Admin view now has its own TARVX/Admin header and one Back to
chat link; the ordinary Dashboard heading, welcome and tab strip render only on
ordinary tabs. Its five existing section anchors remain. Authorization, private
headers, backend queries, metrics, filters and pagination are unchanged.

Activity shows daily prompts/AI responses and weekly distinct active users in
separate SVG charts. Only dates and their existing numeric values are delivered
in a `tojson` payload inside the verified Admin view. Rendering sorts copies
chronologically; original table order and weekly distinct-user calculations are
unchanged. Series use labels plus solid/round and dashed/square styling. Point
focus/pointer descriptions expose full dates and exact values. Zero, empty and
invalid-data states do not fabricate values. No chart requests or storage occur.
Existing regular Analytics renderers are unchanged.

**View detailed activity** is initially closed and contains both complete daily
and weekly tables. Definitions/missing-data caveats remain available in a native
info disclosure. On each filtered Support page, the first four records are shown;
remaining page records are in the initially closed **View all submissions on this
page** disclosure. Pagination remains visible outside it. Pages with at most four
records have no extra disclosure. Reviews and full record details are unchanged.
These defaults supersede the earlier ADMIN_01/02 presentation descriptions.

ADMIN_03 verification: Admin Python 30 passed, Dashboard 18 passed, Support 20
passed and authorization 19 passed (87 total). Both changed JavaScript files
passed `node --check`. Thirteen isolated checks executed the actual SVG renderer
with a synthetic DOM: exact 7/30-day/weekly tuples, chronology, desktop/mobile
coordinate modes, zero/single/empty/malformed data, independent chart failures,
accessible descriptions and absence of work on ordinary pages. Eight ordinary
Dashboard renders matched the baseline (whitespace normalized); pagination,
submission/table macros and GET forms remained unchanged. These are not native
browser/visual tests or live Supabase verification.

Both Admin and Dashboard-loading browser suites were attempted but **NOT RUN**:
Chromium could not launch in Work. Before accepting the UI locally, inspect all
seven themes at 1648/1366/390/320px. Check the single header/Back link, 7/30-day
chart values and point descriptions, independent eight-week active-user chart,
keyboard/native table and Support disclosures, 0–4 vs 5+ records, filter/paging
reset, contained scrolling and scripts-disabled fallback. Confirm normal-user
Admin rejection and unchanged ordinary Analytics/Profile/Support. Work has not
marked the interface user-approved; final visual acceptance remains local.

## Lifetime range

The Admin activity selector now includes **Lifetime** (`admin_range=all`). Its
summary counts all currently saved, owned prompt/response records, with lifetime
active users distinct across all saved user prompts (not summed monthly users).
Missing/future-dated saved messages remain in these totals; dated graphs exclude
them, with the difference explained in Activity definitions and missing data.
Registration counts still use known non-future registration dates only. Deleted
history and orphaned/unowned conversations are excluded as before.

Lifetime uses monthly UTC buckets from the earliest usable message/registration
date through the current partial month, filling intervening empty months with
zero recorded activity. Monthly active users are distinct within each month.
If no usable dates exist, the graph is empty with an explicit fallback, while
saved-record totals remain available. Full monthly values remain in the native
View detailed activity table. The independent eight-week active-user chart is
unchanged. Recent 7/30-day calculations and their daily graphs are unchanged.

The selected range survives Users/Support/Reviews pagination and the Support
kind filter. No new database queries, schema, permissions, credentials,
dependencies or activation steps are required. Existing 20,000-row metadata
budgets remain enforced; monthly calendar expansion is additionally bounded at
600 months. Exceeding either budget yields the existing unavailable view, never
silently truncated Lifetime totals or charts.

Verification for this change: Admin 34, personal Dashboard 18, Support 20 and
authorization 19 Python tests passed (91 total). Fifteen isolated actual-renderer
checks passed, including monthly data beyond 30 points, exact dates/counts,
zero/empty/invalid data and daily/weekly regressions. JavaScript syntax checks
passed. The Admin browser suite was attempted but **NOT RUN** because Chromium
could not launch. These checks do not prove native browser appearance or live
Supabase behavior. Locally select Lifetime, compare saved-record totals with
monthly values and missing-date caveats, follow all pagination/filter controls,
then switch back to 7/30 days. Check all seven themes and mobile layouts before
acceptance. No migration or live database operation was performed by Work.
