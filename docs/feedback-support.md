# Feedback & Support — Features 10 and 14

The authenticated account menu opens `/support`, a standalone page with Report an
error and Share feedback. Categories are error, general feedback, feature
suggestion and app review. Every type requires a nonblank Title (maximum 120
Unicode characters). Details is optional for every type (maximum 3,000 characters);
empty or whitespace-only Details becomes the empty string, never null. Nonempty
Details is trimmed. Unsupported control characters and invalid Unicode remain
rejected before trimming. Native maxlength also bounds UTF-16 input. Error reports
require an Affected feature; app reviews require an integer 1–5-star rating. Other
types cannot submit a rating. No Gemini call is made by Support.

The developer can manage submissions in Supabase Dashboard/Table Editor.
ADMIN_01 adds a protected, read-only Support/Reviews view inside the existing
Dashboard Admin tab, restricted to the configured stable ID and verified exact
`dk` account (see `docs/admin-dashboard.md`). It cannot reply or change status.
There is no public review feed, public submission history/read endpoint, email,
attachment, notification or automatic ticket creation. Receipts confirm
saving, never human review or a promised response. A confirmed save opens a centered native dialog with the receipt reference.
Done, the labelled Close button and Escape all dismiss it and replace the current
page with an authenticated GET of `/support`. This gets a fresh server-signed
submission token and a clean, usable form. The old form stays locked until that
navigation; the old token is never reused for a new submission. The former Open a
new form link is removed. Back to Chat remains the same navigation link, styled
as a button.

## Authorized branch base

The user's explicit override replaced the handoff's `main` / Feature 8 merge
prerequisite. This implementation starts from `feature/user_prompt_automation`
at `c5f0b1c292a209a2a37b36a17866715bca4b31fe` on the new
`feature/feedback_support` branch. At preflight `main` remained
`c3bc240fb1e44b4075b5be8251db3346659d3aae`. Both existing branches are read-only
for this work. The inherited Feature 8 migration's live application status is
not established here.

## Privacy and authentication

`POST /support/submissions` accepts only kind/title/details, the error feature
or review rating, two boolean diagnostic consent fields and a server-signed form
token. User ID, initial `submitted` status, random UUID reference and UTC
`timestamptz` time come from the server/database. A client cannot select status,
owner, reference, timestamp or arbitrary diagnostic JSON. Only a reference and
receipt message are returned; no saved content or other users' data is exposed.
Authentication and session-bound CSRF checks cover both Support POST routes.
Responses are private/no-store. Descriptions and raw database errors are not
logged. User-entered descriptions can still contain personal information: the
form warns against secrets and does not silently redact or reinterpret them.

There is no Submission Preview or JSON display. The compact form keeps an
explicit required Title, optional Details, contextual labels/placeholders and a
short warning against secrets. Receipt references are shown only after saving.
Optional error diagnostics consist of browser family/major version, OS family,
build (`not available`), selected affected feature, a known error category when
available, a known relevant model selector snapshot, and an explicitly opted-in
owned conversation reference when available. Browser/OS are labeled unverified
client-reported context; selected feature/details are user-provided; model context
does not prove which model answered. A bounded User-Agent is reduced on the
server to known families/major versions; the raw header is never stored. Signed
context is bound to the submitting account, cannot be client-edited, and expires
with the form token after 24 hours (authentication is still required).

The optional Report this issue button appears **beside** visible chat error or
recovery notices, preserving their original text, controls and retry behavior.
Only clicking it sends `POST /support/context`. This accepts a strict feature /
known-category / owned-ID / known-model allowlist, renders the Support page directly from that native POST, without query strings
or shared session/browser-storage context slots. Two tabs cannot exchange their
pending diagnostic context through a shared cookie slot. The user must still enter and
submit the report. Conversation reference inclusion defaults off and ownership
is checked at context preparation, again by Flask, and by the insert transaction.
Clearing diagnostic consent omits diagnostics entirely. No prompt, reply, raw
exception, stack, log, URL, query string, cookie, CSRF/session token, authorization
header, key, screenshot or upload is attached automatically.

## Manual migration and activation

**Migration: `migrations/20261114181413_feedback_support.sql`. NOT EXECUTED BY WORK.**

1. Review this SQL in the intended project. Independently verify the actual
   server-only role behind Flask's configured Supabase client. The source uses
   `SUPABASE_KEY`, but its credential value/claims were not inspected or assumed.
   Do not share, print, log or place the key in the browser.
2. In the reviewed SQL transaction, set
   `ai_playground.support_backend_role` to that independently verified role name
   using the commented `SET LOCAL` example after `BEGIN`. The preflight rejects
   unset roles, public/browser roles, superusers, roles without BYPASSRLS, and
   roles inheritable by browser roles. This matches the existing Flask
   session / no-browser-policy architecture; it does not grant BYPASSRLS or
   create a role. A runtime using `anon`/`authenticated` needs a separately
   reviewed backend identity change, not a permissive policy added as a shortcut.
3. Verify `users.id` has the expected integer identity semantics. The migration
   reads its **actual catalog type** and uses that exact smallint/integer/bigint
   type for the new FK; incompatible types stop the transaction. This avoids
   guessing a live type from historical SQL. No live schema/role verification
   was performed by Work.
4. Apply the reviewed migration yourself. It creates only `support_submissions`,
   two inspection/rate-limit indexes and the `tarvx_submit_support` invoker RPC.
   RLS is enabled with no browser policies. PUBLIC/anon/authenticated privileges
   are revoked on these new objects; the verified backend gets only SELECT/INSERT
   on the new table and EXECUTE on the RPC. No existing grants, tables, policies,
   roles or data are changed. There is no destructive cleanup or cascade delete.
5. Verify access in the actual environment: Flask can submit through the RPC;
   untrusted browser roles cannot read, insert or execute it. Missing migration
   or incorrect privileges returns a clear unavailable/setup message and retains
   entered text. There is no fallback insert that bypasses safety.

The table stores UUID ID, exact-type user FK, private request nonce, kind,
title/details, nullable feature/rating/diagnostics, status and database timestamp.
Reviewers can set submitted/reviewed/closed in Supabase Dashboard; the app insert
path always uses the submitted default. No app dashboard management/write route exists; the protected ADMIN_01 view
is read-only.
The migration is transactional and intended for one reviewed manual application;
it deliberately does not silently reuse an unknown pre-existing table/function.

## Optional Details follow-up migration

`migrations/20261116204931_support_optional_details.sql` changes **only** the
`support_submissions_details_check` constraint to accept 0–3,000 characters.
It preserves `details NOT NULL`, every existing row, other constraints, RLS,
permissions, indexes and the Support RPC. Do not rewrite or reapply the original
Support migration, reset data, or relax permissions as a workaround.

Read-only catalog inspection of the intended TARVX project confirmed the
original validated constraint name and definition, `details text NOT NULL`,
and the existing RPC's `p_details text` pass-through. The RPC itself imposes no
nonblank Details rule and therefore needs no replacement. These checks did not
read submitted content or change the database.

The follow-up runs transactionally with a five-second lock timeout. Under a table
lock it requires the existing table, text/non-null Details column, RPC signature,
and exactly the original validated Details CHECK definition. A missing or altered
schema, an already-applied replacement, or another Details CHECK stops the
transaction for review. It deliberately does not silently drop an unknown rule.

**Deployment record:** this follow-up was separately approved and successfully
applied to the intended TARVX project as `20261116205825_support_optional_details`.
Post-application catalog checks confirmed the validated 0–3,000-character CHECK,
Details NOT NULL, unchanged other constraints, RLS/policies, permissions and RPC.
Do not reapply it. End-to-end local Chrome acceptance remains user-verified work.

For environments where this migration has not been applied,
live empty-Details submissions may return the existing safe unavailable/setup
error; the entered form and nonce remain intact for a deliberate unchanged retry.
Flask never applies this SQL automatically. After approval, apply just this
follow-up once to the verified existing Support schema. Confirm Details remains
NOT NULL, its new CHECK is validated, and unrelated constraints, RLS and grants
remain intact before local acceptance. No new environment variable or secret is
needed.

## Rate limit, duplicates and ambiguous results

The database RPC takes a transaction-scoped advisory lock per account, checks
persistent submissions and accepts up to five new items in a rolling hour. The
(user_id, created_at) index supports the time-window check. Limits do not rely on
a Flask process counter, client clocks or browser storage. A limited request
returns 429 and conservative `Retry-After: 3600`; another account is independent.
There is no automatic deletion to reset the counter.

Every form carries a signed, server-created random nonce. Under the same lock,
an identical retry returns the original UUID and consumes no extra quota slot.
The unique (user_id, nonce) constraint provides additional duplicate protection.
Changing an already-saved form's content returns 409 rather than creating a new
item or overwriting the old one. The browser disables controls while pending,
preserves text after failure, never retries automatically, and retains the same
form token for a deliberate retry. After a lost response, retry the **unchanged**
form to recover its receipt. After a verified receipt, dismiss the success dialog to get a new form. Failed,
limited, invalid or uncertain responses neither open the dialog nor clear/refresh
the form or token. A 409 also keeps the entered text; reload Support deliberately
only when abandoning a conflicting submission. The success refresh uses GET even
when the original form came from a contextual POST, so it cannot replay that POST
or carry conversation consent into the next form. A failed fresh-page load cannot
unlock the previously submitted token; revisit Support rather than resubmitting it.

## Verification and remaining acceptance

### Success popup and reusable form follow-up

Implemented on `feature/ui_fine_tuning` from merged `main` commit
`3d4ecfb46ecaa910fad924ffa7a232643dcd5e07`. No backend API, schema, credentials,
rate-limit, CSRF, nonce or receipt-validation changes are required. No dependency
was added. Popup and Back to Chat styles use existing theme tokens.

The browser suite now includes Done/Close/Escape reset and distinct second
submissions for all four kinds; invalid/denied/rate-limited/uncertain responses
retaining their original token; contextual POST cleanup; focus, centered geometry
and bounded layout across all seven themes. Python coverage adds fresh server
nonces after receipt, no write on refresh GET and no inherited conversation context.
Existing lost-receipt/duplicate/validation/ownership tests remain.

**Execution status for this follow-up:** Python and browser suites could not be run
because the coding runtime was unavailable. The earlier passing counts below
belong to the previous implementation and do not validate these new changes.
JavaScript syntax parsing passed for the production script and browser suite.
Seventeen isolated checks executed the actual frontend script with a synthetic
DOM/fetch: confirmed saves and Done/Close for all four kinds, duplicate pending or
saved submits, denied/rate-limited/server errors, invalid receipts, network failure
and unchanged-token retry. These passed; they do not establish native dialog,
Escape behavior, theme geometry or Flask integration success.

Before acceptance run `python tools/run_tests.py` and the existing
`tests/browser/feedback_support.cjs` harness. In local Chrome check all four kinds,
Done/Close/Escape, an enabled empty form after dismissal, a distinct second receipt,
Back to Chat navigation and preserved unsent chat draft. Check narrow/short screens,
keyboard focus confinement, all themes, contextual consent reset and failures that
retain text without showing success. Keep the five-per-hour quota in mind.

### Earlier form simplification (historical results)

The focused form simplification was offline-tested on 2026-11-17: the full Python
suite passed 478 tests and the Support browser suite passed 44 scenarios. These
include empty/whitespace Details for every kind, Title boundaries, Details size/
Unicode/control validation, rating and affected-feature requirements, category
text preservation, diagnostics consent, account isolation, deduplication, lost
receipts, unavailable saves, rate limits, keyboard controls and all seven themes
at desktop/320/390px, plus touch targets and native keyboard star selection.
Sidebar/project and User API Keys browser regressions passed 33 and 62 scenarios.
The new migration parsed as four SQL statements and one
PL/pgSQL block; it was **not executed**. Desktop error and Light mobile review
screenshots were visually inspected. No repository dependency was added.

Live empty-Details submissions remain **blocked pending separate migration
approval/application**. Afterwards, verify a disposable error report, feedback
and rated review without Details, receipts and database fields without duplicates;
keep the five-per-hour limit in mind. Confirm unchanged retry recovery, explicit
conversation-reference consent and normal account-menu/chat-error entry points
in local Chrome. Mocked services do not establish live Supabase success.

The following results describe the original implementation, before this follow-up.

Offline checks on 2026-11-14:

| Check | Passed |
| --- | ---: |
| Full Python suite | 297 |
| Feedback & Support browser suite | 38 |
| New Chat / sidebar / smoke | 36 / 14 / 7 |
| Prompt automation / prompt navigation | 32 / 35 |
| Prompt assistance / keyboard shortcuts | 42 / 11 |
| Walkthrough / regeneration / exchanges | 41 / 12 / 9 |

Total: 277 distinct browser scenarios. JavaScript syntax and changed-line
whitespace/conflict-marker checks passed. Stealth desktop and Light mobile
Support screenshots were visually reviewed. SQL parsing passed for 11 outer
statements, three PL/pgSQL blocks, and dynamic CREATE TABLE for all three supported
integer user ID types. No SQL was executed. Initial recovery regression checks
caught a report button inside the minimal recovery control group; the action was
moved beside it and all 36 New Chat cases passed without weakening their checks.

Focused Python tests cover all kinds, rating/type/count/size rules, auth/CSRF,
forged fields, foreign/tampered form tokens, diagnostic consent/allowlists,
conversation ownership, private failures, idempotent receipts and per-user limits.
The disposable fake RPC models persistence and locking; it does **not** execute
or prove the database implementation. PostgreSQL SQL and PL/pgSQL syntax was
parsed offline, including the dynamic table definition for all three supported
integer types. No SQL, migration, role query or database advisor was executed.

The focused browser suite covers account entry with draft preservation, all
categories/receipts, required stars, exact diagnostic consent, contextual manual
reports, duplicate clicks, lost receipts, missing migration/DB failures, malformed
proxy responses, XSS text rendering and 429 handling. Layout, keyboard focus and
native select readability are checked in all seven themes at 1366/320/390px.
Run `python tools/run_tests.py` and `node tests/browser/feedback_support.cjs` with
the existing browser harness prerequisites. No repository dependency was added.

Local acceptance remains with the user after manual activation: submit one of
each kind and verify kind, rating, user ID, status, timestamp and allowed
context in Supabase Dashboard. Check that no prompts/replies/secrets were added,
that a second account cannot attach a foreign conversation, that an unchanged
retry returns one reference, and that the sixth item in an hour gets 429 across
two independent Flask processes/tabs. Check anonymous database-role denial and
normal chat, recovery, Tools/Auto Repeat, navigation, sidebar and draft behavior.
Mocked tests and syntax parsing are not live Supabase/Gemini verification.
