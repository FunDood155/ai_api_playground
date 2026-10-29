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
