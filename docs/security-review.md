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
