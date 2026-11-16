# Personal API key authorization — Work review

Branch: `feature/user_api_keys`  
Verified starting commit: `a821a9a1e4239538b2585b5b12a261a4d8740cea`  
Approved commit message: `authorize personal api keys before saving`

## Focused behavior

The editor now has exactly Cancel and Authorize & Save. Only successful server-side
personal-key verification can store or replace a key; success selects My Key. The
old save action, arbitrary models/URLs/owners and client authorization flags are rejected.
Only the selected provider's catalog models are considered in static priority order.
No app key, chat history, memory, Dropbox file or draft enters verification.

A valid response must be a complete, correctly attributed final confirmation. The
first success stops checking; only structured, proven unprocessed model denials allow
another model. 401/invalid credentials reject; quota, generic permission errors,
5xx, transport/timeout, malformed/incomplete and uncertain responses stop without saving.
The precise classifier table and conservative OpenRouter limitation are documented in
`docs/user-api-keys.md`. Authorization may consume quota and incur charges.

The authorization-only Gemini SDK client uses a fixed Google endpoint, no redirects,
one attempt, bounded timeout and a 64 KiB streamed identity-encoded response cap.
Groq/OpenRouter keep their existing fixed endpoints, User-Agent and bounded parsers.
This reuses the SDK's existing httpx dependency; requirements are unchanged.

## Security and compatibility

- New AES-GCM proof envelopes authenticate the exact key and model under a separate
  AAD domain bound to owner/provider. Their outer format fits the installed SQL
  ciphertext constraint, including maximum-length keys. No migration was added.
- Legacy ciphertext remains decryptable and untouched until an explicit successful
  Reauthorize/Replace. It shows Verification needed and is not usable as My Key for
  chat, auxiliary work or personal audio. No silent TARVX substitution occurs.
- Verification rechecks the original account-wide revision before the existing atomic
  all-provider CAS RPC. Failed replacement and stale operations preserve stored data.
- Per-process bounds: five actions/account/five minutes, one active/account, four active
  globally and at most 512 tracked accounts. Other workers/restarts have separate
  in-memory limits; the database CAS remains authoritative for concurrent saves.
- CSRF/session ownership, production HTTPS, write-only/no-store responses, source modes,
  last-usable-provider protection, audio exception and fallback policy remain enforced.
- Closing cannot cancel an upstream action. Duplicate submits are disabled and blocked
  server-side. Lost save acknowledgement reports unknown, refreshes current state and
  never retries the authorization POST automatically.
- Confirmed personal-key authentication rejection during normal chat directs users to
  My API Keys. Generic timeouts/quota/model permission errors are not called bad keys.

## Database observation

Read-only checks against existing project `ikzlfycnvwqzzmotvxku` confirmed the applied
User API Keys migration history entry `20261116172055_user_api_keys`, RLS enabled,
no anon/authenticated SELECT or RPC execution, and service_role SELECT + RPC execution
without direct UPDATE. The boolean mutation RPC is SECURITY DEFINER with an empty
search_path. No migration, live data/Storage write, secret access or activation was
performed in this task. Local Flask activation/master configuration was not inspected.

## Offline validation

Python: `python tools/run_tests.py` — 474 passed, zero failures, outbound network denied.
Synthetic tests cover provider requests, positive proof, later-model definitive denial,
invalid/quota/ambiguous/malformed/refusal responses, first-success stopping, bounded SDK
transport/redirect rejection, ciphertext tampering/owner binding/legacy chosen plaintext,
stale writes, lost acknowledgement, rate/concurrency, source-isolated routing, ownership,
workspace consent, audio and the established application regressions.

Browser: **348 passed, zero failures** across these suites:

| Suite | Passed |
| --- | ---: |
| Personal API keys (including expanded editor keyboard/geometry across seven themes at 320/390/1440px) | 34 |
| Mixed-provider fallback | 46 |
| Workspace | 56 |
| Read Aloud | 50 |
| Voice Input | 51 |
| Prompt automation | 32 |
| Prompt assistance | 42 |
| Auxiliary revision guards | 6 |
| Regeneration | 12 |
| Final cancellation/recovery regressions | 19 |

Commands use `node tests/browser/<suite>.cjs` with the existing local Playwright/Chromium
and test asset configuration. The one-in-flight close/reopen case was also rechecked
separately after the busy-dialog race guard. JavaScript syntax and Python compilation
checks passed. These tests use the real Flask/Jinja/JavaScript UI and synthetic
provider/database/media responses; they do not prove live provider access, live quota
or local credentials.

## Remaining local acceptance

Privately try a known fake key, then each provider's real key; check model-specific status
across reload, sending with the tested model, failed replacement preserving the old key,
legacy Reauthorize, sole enabled Gemini, deliberate mode switching and removal. Confirm
Read Aloud/Voice Input, drafts/Undo, automation and one-time Dropbox consent. No real keys
belong in screenshots or reports. Valid access can later be revoked or rate-limited.
Models that do not return the exact confirmation or whose error cannot be safely classified
can remain inconclusive; this must never be bypassed by saving an unverified key.
