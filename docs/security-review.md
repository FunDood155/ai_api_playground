# Security review: six scoped improvements

This stage does not establish production readiness. No schema, policies, grants,
RPCs, deployment configuration, or local debugger settings were changed.

## Request protection

All registered mutation routes require the existing session-bound `dashboard_csrf`
token, submitted as `csrf_token` or `X-CSRF-Token`. Private routes still reject
anonymous requests before database/provider work. Missing, incorrect, obsolete,
or cross-session tokens produce safe 403 responses. Authentication forms initialize
the token on rendering; successful login clears prior session state and rotates it.
HTML forms, newly constructed rename/delete forms, chat sends/retries, both selected
export paths, model/fallback requests, Profile, and AI-title requests use this token.
Profile uploads keep their existing 2 MB guard before form parsing. GET logout is
405; only valid POST logout clears the session. No account credentials enter logs.

## Login throttling

A thread-safe fixed 15-minute window permits five attempts per client/account pair
and 30 total attempts per client. Successful and failed attempts both count.
Identifiers are hashed in memory. Windows expire without being extended by rejected
attempts. There is no global account lock: traffic from another client does not
consume the victim's client/account bucket. Unknown users receive the same error
and a password-hash verification, avoiding the simple no-hash timing distinction.
Legacy password-hash costs can still differ; this is not a constant-time login claim.

The cache is bounded to 4,096 buckets. At capacity, new buckets are denied until
entries expire; existing buckets retain their limits. This prevents eviction-based
bypasses but can temporarily deny new clients during load/attack. Only REMOTE_ADDR
is trusted, not arbitrary X-Forwarded-For headers.

**Limitation:** state is per-process, resets on restart, and is not shared between
workers or serverless instances. Clients behind one proxy/NAT can share the client
budget. Future Vercel deployment needs an explicitly configured trusted proxy/client
identity and shared rate-limit storage or edge protection. No infrastructure was added.

## Sessions and passwords

`APP_ENV=development` (default) or `testing` permits local HTTP cookies.
`APP_ENV=production` requires Secure (HTTPS-only) session cookies; unknown values
fail at startup. Cookies always use HttpOnly and SameSite=Lax. Permanent authenticated
sessions have a 12-hour lifetime, with no automatic refresh on each read-only request.
Session modifications can renew the signed cookie; logout clears the browser session.
Flask's stateless signed-cookie design cannot revoke an already stolen cookie on
another client before expiry. Server-side revocation is outside this scope.

Registration now enforces 8–128 characters server-side and in HTML, matching Profile
password changes. Existing hashes and older short-password accounts remain usable.
The local debug server remains intentionally unchanged. Before any future deployment,
production debug configuration and HTTPS setup require the separately deferred review.

## Dependency verification

Direct Python requirements are pinned to the versions installed and exercised in an
isolated Python 3.12 environment: Flask 3.1.3, google-genai 2.33.0, supabase 2.33.0,
python-dotenv 1.2.4, livereload 2.7.1, reportlab 4.4.9, and Pillow 12.3.0.
`pip check` reports no broken requirements. Transitive packages are resolved by pip;
this is not a transitive lockfile, vulnerability audit, or live-provider guarantee.

Marked is pinned to 15.0.12 (`lib/marked.umd.js`), compatible with the existing browser
rendering tests; DOMPurify remains 3.3.2. Both CDN assets were fetched from the exact
versioned URLs, compared byte-for-byte to the installed npm distribution, and their
SHA-384 values used in `integrity` attributes with anonymous CORS. The sanitizer
remains after Marked parsing. Browser tests enforce these hashes against those same
verified bytes; normal external CDN availability still needs the user's local check.
Do not update a script URL without re-verifying its corresponding integrity value.

References: Flask's security/configuration documentation and Marked's advanced
usage documentation recommend cookie hardening and retaining a separate sanitizer:
- https://flask.palletsprojects.com/en/stable/web-security/
- https://flask.palletsprojects.com/en/stable/config/
- https://marked.js.org/using_advanced

## Local acceptance checklist

1. Register with a short password (reject), then a valid password; log in normally.
2. Create/send/retry/reopen a chat; confirm automatic title, model/fallback settings,
   search highlights, whole-message/code copy, and jump-to-latest.
3. Rename/delete both a newly created chat and a saved chat. Preview and download
   selected exports. Save Profile/theme/avatar changes.
4. Log out using the account menu on desktop/mobile; confirm private pages require
   login. Direct GET /logout must not end an existing session.
5. Reload an old tab after logging out/in: its old token must be rejected; refresh
   restores normal operation. Check missing-token submissions do not mutate data.
6. Confirm real Gemini/Supabase behavior locally. Automated tests use fake services.

Findings 5 (deployment/debugger) and 8 (Supabase privileges/RLS/RPC security) remain
explicitly deferred. Do not mark the full security review complete before local
acceptance and the later audit stages.

## Stage 2: authentication and password security

Built on Stage 1 (`e21922d02046439864bc96da921d9cd010b96acc`), retaining
its CSRF, login limits, session rotation, cookie settings and password policy.

New registration usernames are trimmed as before, required, limited to 50 Python
Unicode characters and checked with `str.isprintable()` to reject embedded controls
and nonprintable characters. Ordinary Unicode, punctuation and spaces remain
supported. Leading/trailing whitespace is stripped before validation. Case is
preserved; database matching/uniqueness is unchanged. HTML adds `maxlength=50`;
browser length accounting may be stricter for supplementary Unicode characters.
Existing usernames are not migrated or revalidated at login. Invalid new names
return 400 before hashing or insertion. Duplicate usernames retain explicit 409
feedback; unexpected registration/login backend errors return safe generic 503
responses without exception text or submitted passwords.

Registration has an independent, thread-safe 10-submission/client/900-second fixed
window. All CSRF-valid POSTs count, including invalid forms, duplicates, successful
registrations and backend failures. GETs and CSRF failures do not count. The 11th
submission returns 429 before hashing or database work. Changing usernames or
X-Forwarded-For cannot bypass the REMOTE_ADDR key. Rejections do not extend expiry.
The store retains hashed client identifiers, has at most 4,096 entries and denies
new clients at capacity until entries expire; existing limits cannot be evicted.
Login's five-per-client/account and 30-per-client budgets are unchanged and separate.

**Limitations:** both limits are local/per-process, reset on restart and are not
shared by Vercel instances/workers. NAT/proxy clients may share a budget, and store
saturation can deny new clients temporarily. Trusted proxy configuration and shared
protection remain future deployment work; no service or schema was added.

Password changes retain current-password verification, matching confirmation,
8–128-character bounds and Werkzeug hashing. Updates filter by the authenticated
session user ID, regardless of submitted IDs. Validation failures leave hashes
unchanged and retain specific safe messages. Backend failures use generic feedback
without exception details (302 back to Profile, then visible error); an ambiguous
backend/network failure cannot prove whether a write reached the database, so its
message says the change could not be confirmed. Legacy hashes remain usable.

Password changes do not automatically sign out the current session or revoke
other devices. Stateless signed cookies lack cross-device revocation; no persistent
session/version fields, schema changes or password-policy additions were introduced.
Other security stages, including Supabase/RLS and deployment/debugger review, remain
outside this stage.

### Stage 2 verification

Offline automated checks (fake database/provider; no live credentials/services):
- `python -m unittest discover -s tests -v`: 119 tests passed.
- `python -m unittest discover -s tests -p test_security.py -v`: 37 tests passed.
- Existing offline Playwright browser regression: 34 checks passed, zero JavaScript
  errors (chat, copy, export, settings, Profile, logout and auth forms).
- `python -m py_compile app.py security_controls.py tests/test_security.py` and
  whitespace checks passed.

New tests cover username boundaries/controls/Unicode, historical usernames and
PBKDF2 hashes, successful registration/login, independent fixed-window throttling,
CSRF ordering, spoofed forwarding headers, bounded storage/concurrency, duplicate
feedback, safe backend errors and password-change bounds/ownership/failures.
The existing Stage 1 regressions remain included. These results do not establish
live Supabase/Gemini behavior or production readiness.

### Stage 2 local browser acceptance (user/Main Chat)

Use disposable test accounts, not a primary account, for registration-limit tests.
1. New registration: a 50-character name and ordinary Unicode work (302 to login);
   empty names, 51 characters or embedded controls are rejected (400 when submitted
   directly; HTML may prevent submission). Existing historical usernames still log in.
2. Submit ten CSRF-valid registration forms from one test client; invalid short
   passwords avoid creating extra accounts. The 11th shows “Too many registration
   attempts. Try again later.” (429), regardless of username; retry after 15 minutes.
3. Register/login a valid disposable account; a duplicate name retains its explicit
   “already taken” feedback (409). Missing/invalid CSRF returns 403.
4. Profile: wrong current password, mismatched confirmation and 7/129-character new
   passwords redirect (302) with the corresponding error; the old password still
   works. A correct 8–128-character change redirects with success; test the new login
   afterward. Other devices are not claimed to be signed out.
5. Send/retry a chat, change model/fallback, save Profile settings and log out via
   the menu (POST redirects); GET logout remains 405. Confirm real Supabase/Gemini
   integration and normal CDN loading locally before accepting Stage 2.

## Stage 3: authorization and user data isolation

Starting branch: `feature/security_review`, commit
`32281ebd4f50845e5cf15b29ec0ed9bd0cd1a006`. This is an application audit,
not certification of deployed Supabase isolation. Stages 1–2 and the authentication
input-retention improvement are retained. No SQL, database, infrastructure or
provider configuration was changed. Stage 3 is ready for review subject to the
verification below and the user's two-account local acceptance; no Stage 4 work
or final security sign-off is implied.

### Route/data-flow inventory

Identity is always `session['user_id']`; request-supplied user IDs are ignored.
HTML private routes redirect anonymous clients to login; JSON/private POST routes
use 401 as below. Global CSRF guards still run before authenticated mutations.

| Route / method | Authentication and owner anchor | Data flow / denied result |
| --- | --- | --- |
| `/` GET | Session; requested conversation ID + session owner | Own account/avatar/defaults and sidebar; owned chat messages only; foreign/missing 404, malformed 404 |
| `/` POST | Session (anonymous 401); owned ID, or inserted conversation with session owner | Save prompt; rebuild owned history per model attempt; recheck owner before completion RPC; foreign/stale 404, malformed 400 |
| `/conversation/<id>` GET | Session; conversation ID + session owner | Selection redirect only; foreign/missing 404 |
| `/new-chat` GET | Session | Redirect to empty own composer; no DB writes |
| `/rename-conversation/<id>` POST | Session; UPDATE by ID + owner | Existing redirect contract retained; foreign/missing no-op |
| `/delete-conversation/<id>` POST | Session; DELETE by ID + owner | Existing redirect contract retained; foreign/missing no-op; return ID is a redirect target only, checked by destination GET |
| `/conversation/<id>/model` POST | Session (401); SELECT/UPDATE by ID + owner | Model/fallback consistency; foreign/missing or zero-row update 404 |
| `/conversation/<id>/fallback` POST | Session (401); SELECT/UPDATE by ID + owner | Fallback configuration; foreign/missing or zero-row update 404 |
| `/conversation/<id>/title` POST | Session (401), session/user/chat-bound signed ticket, owned conversation | Read first completed prompt only; guarded owner/expected-title UPDATE; invalid ticket 403, missing/foreign 404; safe optional failure 503 |
| `/search-messages` GET | Session (401); query own conversation IDs first | Message search restricted with IN(owned IDs); no IDs means no message query |
| `/export-conversation/<id>/messages` GET | Session (401); conversation ID + owner before messages | Paginated selection previews; foreign/missing 404; safe failure 503 |
| `/export-conversation/<id>` GET/POST | Session (GET redirect / POST 401); conversation ID + owner | txt/md/pdf/json share authorized message set; clean/complete/successful, dates and selected groups applied afterward; foreign/missing 404; foreign selection group 400 |
| `/dashboard` GET | Session; get_account by session ID | Own public account fields; Overview/Analytics/Activity use owned history; Profile/Admin render no other account records; absent account clears session |
| `/dashboard/export` GET | Session; load_user_history by session ID | Own csv/json usage rows; no prompt/response text; no global report |
| `/dashboard/profile` POST | Session; get_account + UPDATE by session ID | Explicit validated fields only: display name/avatar/preferences/theme/password; forged owner IDs ignored; no account supplied by client |
| `/dashboard/appearance` POST | Authenticated session and CSRF token. Reads and updates only the session user's row. | Accepts only a whitelisted appearance. Unconfirmed writes require reload before another Settings save. |
| `/models/availability` GET | Session (401) | Shared provider model metadata only; no user/chat content |
| `/login`, `/register` GET/POST | Public auth forms with mutation CSRF/throttles | Credential lookup/new registration only; not private data APIs; existing Stage 2 behavior retained |
| `/logout` POST | CSRF | Clears caller's cookie session; GET 405 |
| `/static/<path>` GET | Public | Static assets only; no private DB/provider work |

Helpers inspected: `create_conversation_chat`, `dashboard_metrics.load_user_history`
(and paginated reads), `dashboard_profile.get_account`/validation/update helpers,
`conversation_titles` ticket and attempt guards, `dashboard_activity` (pure supplied
metrics), `pdf_export` (renders supplied authorized groups; no DB access), and
`model_fallback` (reinvokes the owner-checked chat builder for each attempt). All
application users/conversations/messages queries and the completion RPC call were
reviewed. The SQL files under `migrations/` were read only, never executed.

### Findings and focused changes

1. **Confirmed asynchronous stale-state defect; medium, conditional impact:**
   `app.py:home` verified ownership before generation but did not recheck it after a
   long provider call before `complete_ai_prompt_with_model`. A deleted/reassigned
   conversation could reach the completion call. Now a fresh owner check precedes
   completion; loss returns safe 404 without returning the AI reply or calling RPC.
   No application route transfers ownership, so this is not a demonstrated ordinary
   user-triggered ownership-transfer exploit.
2. **Confirmed stale settings-update defect; low:** `home` ignored zero-row model
   updates after the initial ownership read and could continue inserting a prompt.
   It now stops with 404. A common owner recheck before prompt insertion also
   validates newly returned conversation IDs. This is defense in depth against
   stale/incorrect results, not a claim that Supabase normally returns forged IDs.
3. **Defense in depth; low:** failure cleanup had message-ID-only predicates on
   several paths. `fail_owned_prompt` now verifies current conversation ownership
   and filters message ID + conversation ID + user role + pending status, including
   model-exhaustion metadata updates. Cleanup failures are best effort and cannot
   replace safe error responses with database details. Provider/backend failures
   log fixed categories instead of raw exception bodies.
4. **Defense in depth; low:** all private route responses (including denied
   responses, exports and previews) now have `private, no-store`, preventing cache
   reuse across account switches. This does not erase content already displayed,
   downloaded or held in browser history/memory.
5. **Already protected:** ordinary guessed/forged foreign conversation IDs are
   checked server-side before messages, generation, export or mutations. Selected
   export group IDs cannot escape the already authorized conversation. Dashboard
   history and Profile writes derive identity from the session. No ordinary-route
   cross-account read/write bypass was found in this audit.

### Unverified database dependencies — required Stage 6 follow-up

The checked-in `20261019_model_fallback_tracking.sql` completion RPC atomically
updates a pending user message and inserts a reply, matching message ID,
conversation ID, role and status. It does **not** explicitly verify conversation
owner/caller identity. Source alone cannot establish deployed function definitions,
execution grants, effective role, RLS policies, keys/privileges, FK/cascade rules,
or the original `complete_ai_prompt` implementation (not defined in these files).
The application uses custom Flask account sessions, not per-user Supabase Auth
sessions; do not assume `auth.uid()` equals the integer application account ID.

Application rechecks are separate database requests, not atomic authorization.
A final check-to-RPC/INSERT/SELECT race remains possible if another privileged actor
changes ownership between requests. The application has no ownership-transfer
route, but Stage 3 cannot establish database-wide isolation in that scenario or
against direct Data API/RPC callers. **Do not mark full isolation verified.**

Minimal Stage 6 proposal (requires separate design/authorization): inspect deployed
roles/grants/RLS and every message RPC; restrict direct callers appropriately;
enforce ownership inside the same transaction as sensitive writes using a trusted
identity model consistent with custom Flask authentication, with conversation-row
locking/appropriate constraints. Passing an arbitrary client-supplied user ID alone
is not authentication. Test two real accounts, direct role/RPC access, mismatched
message/conversation IDs, deleted chats and concurrent completion/ownership changes.
No migration or speculative `auth.uid()` policy was added here.

Official API filter and RLS references were reviewed; no client API/version change:
https://supabase.com/docs/reference/python/using-filters
https://supabase.com/docs/guides/database/postgres/row-level-security

### Two-account local acceptance (Main Chat / user)

1. In separate browser profiles, sign in as A and B; create a chat and message in
   each. Keep private content distinct. Run against disposable test accounts.
2. As A, substitute B's chat ID in load/switch/send/model/fallback/title/preview and
   export requests. Expect 404 (or 403 for an invalid title ticket), no B content,
   no provider processing for B. Rename/delete foreign IDs retain redirects but
   must leave B's data unchanged.
3. Search for B-only text as A; expect no matches. Check Dashboard/Profile and
   csv/json usage exports show only A. Selected export group IDs from B return 400
   when sent against A's chat; whole B exports return 404 for every format.
4. Confirm A's normal send/retry/model/fallback/title, selected/whole exports,
   profile changes, search/jump/copy and logout still work. Switch accounts and
   confirm fresh private responses. Anonymous private requests redirect or use 401.
5. Test deletion during a slow generation on disposable data; expect a safe missing
   or expired request, not an orphan completion. Verify real FK/RPC behavior and
   account isolation locally; mocked results do not prove deployed database safety.

### Stage 3 executed verification

- `python -m unittest discover -s tests -p test_authorization.py -v`: **16 passed**.
- `python -m unittest discover -s tests -v`: **136 passed** (120 existing + 16 new).
- `python -m py_compile app.py tests/test_authorization.py`: passed.
- Whitespace check: passed.
- Playwright Chromium with real Flask HTTP/cookies/CSRF and fake provider/database:
  **62 checks passed**: 34 existing chat/settings/export/Profile/UI regressions,
  14 authentication input-preservation/redirect/network checks, and 14 new
  two-browser-account isolation checks. Existing browser scripts reported zero
  JavaScript errors. Assets were served from the previously verified pinned bytes.
- New tests exercise foreign/missing/malformed/stale IDs; selection and all export
  formats/modes; searches/previews; session-derived profile/dashboard ownership;
  title-ticket ownership; anonymous private routes; chat helper history isolation;
  zero-row settings races; inserted-ID validation; ownership loss/deletion during
  generation; and scoped, non-leaking failure cleanup.

No live Supabase/Gemini checks, database queries/mutations, migrations, deployment,
user local acceptance or Stage 6 database authorization verification were performed.

## Stages 4–8: sequential review (2026-10-30)

Base: `bf0ec3bbdd50055f700e38bdb10ea03f88a82ff2` on the existing
`feature/security_review` branch. Baseline was independently rerun: 136 tests passed.
The earlier Stage 1–3 notes above remain historical evidence, not final sign-off.
No database writes, migrations, policies, grants, RPC edits, deployment, PR or merge
were performed. Read-only live catalog/advisor inspection is distinguished below
from fake-service application testing.

### Stage 4 — CSRF and sessions

All 11 mutation endpoints were audited: home/chat send/retry, registration, login,
logout, title, model, fallback, rename, delete, selected export POST and Profile.
The Stage 3 route inventory covers their methods and identity sources. Token paths
were traced through regular forms, dynamically created rename/delete forms, title
JSON, model/fallback fetch headers, prompt FormData, export preview/download and
Profile forms. Whole exports are read-only GET; new-chat/selection only redirect.
Existing server-side token/session/ownership protections were retained.

**Confirmed usability defect, low:** after cookie loss/expiry, a 403 auth response
initializes a new token but `auth_forms.js` kept submitting the old hidden token.
The handler now adopts only the replacement hidden token from the same-origin
403 response. Username/password stay in the existing DOM, never echoed or stored;
a second submission can succeed. It does not adopt another tab's authenticated
token or silently retry a credential submission.

Tests cover missing/wrong/cross-account/stale tokens across all mutations, tampered
cookies, GET method rejection, successful login state clearing/rotation, cookie
attributes/lifetime, logout and anonymous rejection. Stage 4 checkpoint: 3 new
focused tests passed; existing security tests remain in the full suite. Actual
expired-cookie recovery on both auth pages and successful retry passed in Chromium.

**Remaining architecture limits:** signed-cookie logout/password changes cannot
revoke a copied cookie on another device; expiry is not a strict inactivity timer.
Parallel cookie responses can race across tabs. Shared session state/revocation and
distributed throttling need separate design; this work does not claim to solve them.

### Stage 5 — input and content security

**Confirmed missing bounds, medium availability risk:** new chat submissions were
unbounded and manual titles had no size/control checks; arbitrary-size Python IDs
could exceed database bigint, and huge return IDs could raise conversion errors.
Changes: global 2 MiB request and 256 KiB non-file form-field limits; new prompts
maximum 32,000 characters; manual rename maximum 120 printable characters; bigint
bounds for query/path conversation IDs; bounded ASCII delete return-ID parsing.
Matching composer/rename HTML limits apply, including dynamically created controls.
Historical stored prompts/titles are not truncated or migrated. UTF-16 browser
maxlength can be stricter than Python Unicode-character length for astral symbols.

**Defense in depth, low/content spoofing:** DOMPurify now explicitly forbids forms,
buttons, textareas, selects, styles, iframes/objects/embeds and inline style
attributes in AI Markdown. Sanitization remains after Marked parsing; ordinary
Markdown, tables, code, links and task checkboxes still work. User/history/template
text remains Jinja-escaped or assigned with textContent; JSON config uses tojson.
Raw source is retained for exact copy, not reinterpreted as trusted HTML. Remote
Markdown images/links remain supported and can contact external sites; no claim
of a network privacy sandbox is made.

**Confirmed CSV guard gap, low/conditional:** leading whitespace/control characters
could bypass the existing formula prefix check. Dashboard CSV now apostrophe-prefixes
whitespace-prefixed formula markers and leading tab/newline/CR cells as well.
JSON/plain text/Markdown exports remain downloads of authorized data; importing
raw exported content into another interpreter is the recipient's responsibility.
PDF renderer escapes content and permits only HTTP(S) hyperlinks, not arbitrary
file/data/javascript destinations. It has no DB queries or remote-image fetch path.

Avatar checks retain 1 MiB bytes, 9 million pixels, supported detected formats,
JPEG reencoding/EXIF removal and 256-pixel dimensions. Stage 7 additionally restricts
Pillow's opener formats before parsing (below). Invalid modes/dates/settings and
selected export groups retain existing server validation and owner restrictions.
Stage 5 checkpoint: 10 cumulative focused tests passed (bounds/no writes, huge IDs,
request limits, image rejection/reencoding, escaping, CSV/export parameters, PDF).

**Resource limits not solved:** no infrastructure request/time/concurrency limiter
or maximum historical export size was added; large owned histories and long AI
responses can still consume resources. DOMPurify is not a substitute for keeping
browser dependencies patched.

### Stage 6 — database audit / blocked deployment work

All checked-in SQL and application queries were reviewed. Read-only live catalog
and security-advisor checks were possible on the connected project named
`ai api playground`; no private row data or secrets were read. Snapshot:
- All three tables have RLS enabled, FORCE RLS false, and no policies.
- anon/authenticated do not bypass RLS; service_role does. Table grants are broad.
- Both deployed completion RPCs are invoker functions with PUBLIC/anon/authenticated/
  service_role EXECUTE, no explicit application-owner check and mutable search_path.
- FK cascades users → conversations → messages and username uniqueness are present.
- Advisor returned three INFO no-policy notices and two WARN search_path notices.

No-policy RLS denies ordinary row access for non-bypass roles: broad ACLs alone do
not prove public data exposure. Conversely, service_role bypass makes the trusted
server/application boundary critical. The effective Flask credential role was not
read/inferred from secrets. Direct anonymous API behavior, role inheritance/default
privileges, data API exposure and live write/concurrency isolation were not tested.

**Conditional high-impact unresolved boundary:** custom Flask integer user IDs are
not Supabase Auth identities; current RPCs do not atomically authenticate an owner.
Application rechecks leave check-to-operation races with privileged external changes.
A safe fix needs coordinated trusted-role/grant/RPC design and deployment, excluded
by this assignment. See `database-security-proposal.md` for precise prerequisites,
a versioned owner-checked/locked invoker RPC design, least-privilege proposals,
disposable-account verification and rollback. It is **NOT APPLIED**. Stage 6 remains
blocked for approval/implementation of that database work; not marked solved.
Stage 6 checkpoint: 16 authorization tests passed; metadata SELECTs/advisors only.

### Stage 7 — configuration, keys and dependencies

**Confirmed error-detail exposure, medium:** uncaught backend errors could reach
framework/debug handling; several logs retained raw exception tracebacks. A safe
exception handler now preserves HTTP errors (400/403/404/405/413 etc.) but returns
generic HTML/JSON for unexpected failures; logs record category/type only. Profile
DB ValueErrors are no longer mistaken for safe validation messages. Search/preview/
metadata failure logs no longer include raw provider/database exception bodies.

**Configuration hardening:** responses add nosniff, SAMEORIGIN framing and same-origin
referrer policy. HSTS is sent only for production HTTPS requests; local HTTP remains
usable. APP_ENV=production refuses the built-in livereload debug entry point; this
is not a replacement production server/deployment. The operator must still configure
production APP_ENV, strong secret, HTTPS, trusted proxy handling, WSGI/worker limits,
timeouts and debug=False. No broad ProxyFix trust or guessed deployment config added.
A strict CSP is deferred: existing inline scripts/styles require a coordinated
nonce/hash migration; adding unsafe-inline would not establish strict script policy.

Tracked current source was scanned for common Google/GitHub/Supabase-secret/JWT/
private-key patterns: zero matches. No tracked .env files; ignore rules now cover
.env variants and common virtual environments. This heuristic scan is not a full
history/secret audit, does not prove secrets never existed, and never opened .env.
No live credentials were inspected. Direct Python pins remain unchanged.

**Dependency scans (2026-10-30):** pip-audit 2.10.1 resolved 52 packages from pinned
requirements and exited 1, reporting 39 advisory records in Pillow 12.3.0 with fixes
listed at 13.0.0; aliases may overlap and not all paths are reachable. Compact versions,
IDs/aliases/fixes are saved in [the dated dependency audit](archive/dependency-audit-2026-10-30.json). The major upgrade
is outside authorization, so the advisories remain unresolved/release-blocking
pending a separately approved upgrade and compatibility tests. An upstream Pillow
advisory was also checked (GHSA-78g4-xqwv-q3g8). Avatar processing now passes
formats=(JPEG,PNG,WEBP) to Image.open *before* parsing; this reduces unused-codec
exposure but is **not** a fix for all affected image operations.

npm audit initially flagged DOMPurify 3.3.2 (one vulnerable package with multiple
advisory records). It was updated within major 3 to **3.4.17**, confirmed against
upstream releases; the exact CDN bytes were compared to the installed npm package
and a new SHA-384 SRI computed. Marked stays 15.0.12. Final npm audit for those two
exact packages reports zero known vulnerabilities. Advanced hook/IN_PLACE modes
named in several advisories are not used by this app; that is not a reason to leave
the sanitizer unpatched. SRI/CORS and rich-render/copy tests passed with new bytes.
Scans are point-in-time database results, not guarantees of vulnerability absence.
Stage 7 checkpoint: 14 cumulative focused tests passed.

References:
- https://flask.palletsprojects.com/en/stable/web-security/
- https://github.com/python-pillow/Pillow/security/advisories/GHSA-78g4-xqwv-q3g8
- https://github.com/cure53/DOMPurify/releases/tag/3.4.17

### Stage 1–8 security matrix / release status

| Stage | Reviewed evidence / action | Status and limitation |
| --- | --- | --- |
| 1 Inventory | Six scoped fixes; route/dependency notes above | Implemented; not production sign-off |
| 2 Auth/password | Validation, independent throttles, legacy hashes, Profile tests | Implemented; local/per-process limits and no cross-device revocation |
| 3 Authorization | Full route inventory; async owner checks and 2-account tests | Application review ready; atomic DB boundary not established |
| 4 CSRF/session | All mutations/tokens/lifecycle/methods; expired form recovery | Application tests passed; copied-cookie revocation unresolved |
| 5 Input/content | Bounds, encoding, Markdown, uploads, CSV/PDF/export tests | Implemented; no infrastructure resource budget or strict CSP |
| 6 Database | Checked-in SQL + live read-only RLS/ACL/RPC/FK/advisor metadata | **Blocked** on separately authorized DB design/deployment and real role tests |
| 7 Config/dependencies | Safe errors/headers/debug guard; scans/SRI; DOMPurify update | Pillow findings resolved by 13.0.0 follow-up below; production setup remains operator work |
| 8 Regression/sign-off | Sequential checkpoints, clean-install full suite, real Chromium/fake services | Automated verification ready; **final sign-off blocked** by DB/dependency/local acceptance |

### User/Main Chat local acceptance (two disposable accounts)

1. Login/Register wrong input keeps both fields; expired-session rejection retains
   inputs and the next corrected submission works. Valid auth redirects; logout
   requires POST; refresh old tabs after switching accounts.
2. As A, try B's chat IDs in load/send/title/settings/search/previews/all export
   formats/selected groups. Expect 401/403/404 or established no-op redirects,
   no B data and no B writes. Check both accounts' Dashboard/Profile separately.
3. Send/retry a normal multiline/Unicode chat; verify persistence, AI title,
   model/fallback, conversation switch/rename/delete, search/jump/copy, selected and
   whole txt/md/pdf/json exports and Dashboard csv/json. Confirm real Gemini/Supabase.
4. Reject >32,000-character prompts and >120-character/control titles; test safe
   avatar upload plus fake/oversize rejection; keep older saved long records readable.
5. Verify all themes and desktop/mobile layout; AI Markdown code/tables/tasks still
   render. Confirm CDN/SRI scripts load over the user's actual network.
6. Do not approve production release until the DB proposal, Pillow upgrade and
   deployment configuration decisions are resolved and their actual integration
   tests reviewed. No destructive live tests or production-data experiments.

### Stage 8 — final executed checks

- Baseline: `python -m unittest discover -s tests -v` — 136 passed.
- Stage 4 checkpoint: `python -m unittest discover -s tests -p test_remaining_security.py -v` — 3 passed.
- Stage 5 checkpoint, same command after input tests — 10 passed.
- Stage 6: `python -m unittest discover -s tests -p test_authorization.py -v` — 16 passed; read-only catalog/advisor checks described above.
- Stage 7 focused remaining-security checkpoint — 14 passed.
- Fresh isolated environment installed only `requirements.txt`; final
  `python -m unittest discover -s tests -v` — **150 passed** in 6.629 seconds.
- Clean-environment `python -m pip check` — no broken requirements.
- `python -m compileall -q app.py security_controls.py dashboard_profile.py tests`,
  `node --check static/auth_forms.js` and whitespace checks — passed.
- Chromium with real local Flask requests/cookies/forms and fake DB/Gemini:
  **83 checks passed** (34 chat/settings/exports/Profile/UI; 14 auth input/redirect/
  network; 14 two-account isolation; 21 expiry recovery/content/theme/mobile).
  Page-error collection suites reported zero JavaScript errors. All six themes,
  390px composer, desktop/mobile logout, new DOMPurify SRI execution, code/table/task
  rendering, hostile Markdown and repeated CSRF rejection/recovery were exercised.
  CDN routing used exact npm bytes previously compared with the production URL;
  external CDN delivery on the user's machine is still a local acceptance item.
- Dependency audits deliberately are not reported as universally passing: Python
  audit exited 1 for the documented Pillow records; final two-package npm audit
  exited 0 with zero reported vulnerabilities. Findings are retained, not hidden.

**Not performed:** real chat/auth writes against live Supabase, real Gemini calls,
actual credential-role proof, real database authorization/concurrency tests, user
local acceptance, database migrations, Pillow 13 upgrade or deployment. The metadata
inspection was live and read-only; the 150 tests/83 browser checks used fake services.
**Final Stage 8 sign-off remains blocked**, even though the authorized source work,
audit proposals and automated regression checks are prepared for Main Chat review.


## Pillow-only authorized follow-up — current result (2026-10-30)

Base: `b390d6e656715e78df11e0e9cfebbe56327be4cc`, existing
`feature/security_review` branch. This follow-up supersedes only the earlier
Pillow-unresolved/upgrade-pending status; the original 12.3.0 audit records and
Stages 4–8 verification remain historical evidence. Database/release-sign-off
blockers are unchanged. No database connections or changes were made in this task;
`database-security-proposal.md` is untouched.

- `requirements.txt`: Pillow pin only changed from 12.3.0 to **13.0.0**. PyPI's
  version-specific metadata confirmed availability and Python **>=3.11**. A clean
  environment on Python **3.12.14** installed successfully; other direct pins were
  unchanged. Windows and other Python versions were not tested here.
- No compatibility changes were required in `dashboard_profile.py`. Its accepted
  decoder-format restriction, 1 MiB/9-million-pixel limits, EXIF orientation,
  safe JPEG reencoding and metadata removal all remain intact.
- Four focused tests in `tests/test_pillow_avatars.py` demonstrate JPEG/PNG/WebP
  resizing/reencoding; orientation/EXIF removal; empty, invalid, unexpected-format,
  oversized-byte and excessive-pixel rejection; saved-avatar refresh persistence;
  invalid replacement preserving the saved avatar; and other account preservation.
- `python -m unittest discover -s tests -p test_pillow_avatars.py -v`: **4 passed**.
- `python -m unittest discover -s tests -p test_remaining_security.py -v`: **14 passed**.
- Clean-environment `python -m unittest discover -s tests -v`: **154 passed**.
- `python -m pip check`: **no broken requirements**.
- `python -m py_compile dashboard_profile.py tests/test_pillow_avatars.py`: passed.
- Fresh `pip-audit 2.10.1 -r requirements.txt --format json`: exit **0**, **52 resolved
  packages, zero known vulnerabilities**, including Pillow 13.0.0. The prior 39
  Pillow advisory records are absent from this fresh scan. Actual output is appended
  to [the dated dependency audit](archive/dependency-audit-2026-10-30.json); the prior findings are not erased. This is
  a point-in-time advisory check, not proof that unknown vulnerabilities do not exist.
- Real Chromium / local Flask Profile checks: **13 passed**, zero JavaScript page
  errors. JPEG, PNG and WebP uploads become resized JPEGs, remain after refresh,
  and invalid replacement preserves the saved photo. The account store was fake;
  no live Supabase or Gemini was used.

Manual acceptance: using a disposable account locally, upload a real JPEG/PNG/WebP
Profile photo and refresh to confirm it persists with your actual backend.
Pillow's reported dependency blocker is resolved. This does not complete database
hardening, real-service/user acceptance, deployment verification or final Stage 8
sign-off. Do not advance automatically to database or reliability work.

Version metadata: https://pypi.org/pypi/Pillow/13.0.0/json

## Stage 6 preparation follow-up — 2026-10-30 (not deployed)

Base `21e9f9330abb40b0c77b86e6ee5c4c4d91751292`, same feature/security_review branch.
Prepared `migrations/20261030180938_prepare_owner_checked_completion.sql`: gated,
manual transaction creating an owner-checked/locked invoker v2 completion RPC,
closing untrusted private table/sequence/legacy RPC privileges and narrowing v2
execution. No live SQL was applied. Backend role remains unverified (user could not
confirm it without secrets); migration gates intentionally stay unset. No role was
guessed. Read-only live metadata now also includes memberships/default ACLs/sequence
rights, no column grants/public views and no catalog RPC dependents; this is not
external caller proof. No private rows or credentials were read.

Flask's optional AI_COMPLETION_RPC selector defaults to the unchanged legacy RPC.
Only explicit later activation uses v2 and passes the session owner; no browser
owner and no automatic downgrade. No auth architecture, UI, dependencies, Pillow or
historical data changes. See `database-security-proposal.md` for preflight conditions,
exact deployment gates, safe rollback, evidence and remaining uncertainties.

Verification: 6 new Flask activation tests, full **160-test suite passed**; actual
prepared SQL passed **44 checks in disposable PGlite PostgreSQL** with fake accounts
and roles; **34 Chromium regression checks passed** with fake provider/database and
zero JS page errors. Python/Node syntax checks passed. PGlite cannot prove true
multi-session contention; real role, PostgREST and concurrency verification remain.

**Live SQL applied: NO. App default switched: NO.** Stage 6 and final Stage 8 sign-off
remain blocked on independent backend-role proof/caller review, separately approved
live migration and activation, actual concurrency/integration tests and local user
acceptance. Existing Pillow resolution remains intact. Do not mark this prepared
implementation as completed database rollout.
