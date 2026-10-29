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
