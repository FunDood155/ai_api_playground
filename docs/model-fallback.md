# Explicit Custom model fallback

Custom supports every combination of the existing nine text models: any primary,
with one or two ordered, distinct backups from Gemini, Groq or the three approved
OpenRouter `:free` endpoints. No models, dependencies or database changes are added.

| Mode | Gemini primary | Groq / OpenRouter primary |
| --- | --- | --- |
| Off | Primary only | Primary only |
| Automatic | Existing Gemini order, maximum three attempts | Effective Off; choose Custom to enable backups |
| Custom | Primary then explicitly chosen backups | Primary then explicitly chosen backups |

The UI displays the exact model/provider order. Neither backup may equal the
primary or the other backup. Settings routes reject unsupported, paid, raw API,
duplicate and excessive IDs. Corrupt stored Custom settings fail closed before
pending-message insertion, without inheriting a different profile chain.
Changing the primary preserves remaining Custom choices and removes only the
new primary from backups. If that would leave no backup, the saved model change
is rejected: save Off or choose another Custom plan first. No replacement chain
is invented. Explicitly saving fallback/default preferences intentionally replaces
the stored configuration; merely switching models does not discard valid backups.

## Review and privacy

Previously stored non-Gemini Custom settings were suspended. They must not become
active silently. Use the existing **Save fallback settings** control to review a
Custom plan involving non-Gemini models before its first send. Only the reviewed
model-ID order is remembered in that browser tab's session storage, scoped to the
account; no prompts, keys or replies are stored there. Refreshes retain review in
the same tab. A new tab/browser, changed order or unavailable session storage can
require review again. Profile defaults retain their selection but a new chat's
mixed plan also requires this review. Off and existing all-Gemini plans need no
additional review. API sends assert the exact Custom model order, which is checked
against owned saved settings before pending insertion. This is a plan acknowledgement,
not an authorization mechanism; authentication, CSRF and ownership remain mandatory.

Custom can transmit the same owned conversation context to more than one company.
OpenRouter free endpoints have upstream data-use policies, including NVIDIA's
logging/data-use warning; avoid confidential or personal information. Failed
attempts may consume quota, and OpenRouter free endpoints share account limits.
Neither unlimited free usage nor zero retention is promised. Configuration status
does not prove key validity, model access or remaining quota.

## Execution and recovery

Requests run sequentially, with at most three model attempts and no parallel
backups. The controller advances only after an adapter confirms a failure with
HTTP 404, 429, 500, 502, 503 or 504. Each adapter's conservative classification
still applies: for example, Groq's ambiguous 504 remains unknown and stops.
A successful response stops the controller before the single atomic completion
RPC. An uncertain database acknowledgment never triggers a backup.

There is no failover on 400/422, 401/403, OpenRouter 402, safety/no-text responses,
malformed or mismatched replies, inline reasoning, timeouts, redirects or transport
interruptions. Unknown outcomes require the existing saved-history review flow.
Primary configuration is checked before pending insertion. Saving a Custom plan
rejects unconfigured candidates. If a backup key later disappears, its attempt
stops with an explicit unavailable failure before any request to that provider;
no subsequent model is substituted. Error notices name the final failing provider
and list preceding attempts without raw provider bodies or credentials.

Each attempt rebuilds context from the same owned effective completed exchanges
and captured response tone. Pending, failed, superseded and foreign content are
excluded. One user prompt and one successful reply are persisted with the actual
producing model, preferred model, ordered outcomes and returned scalar token usage.
Existing history, exports and analytics show the actual backup attribution.

Groq/OpenRouter adapters keep their existing endpoint, allowlist, User-Agent,
timeout, response bounds, reasoning handling and zero transport retries. OpenRouter
still sends exactly one approved `:free` ID per attempt and
`provider: {allow_fallbacks: false}`; no `models` array or automatic router is sent.
Automatic never routes across providers.

Make Good Prompt, regeneration and edit-and-resend require a Gemini primary and
Gemini-only effective backups. A mixed Custom plan disables/rejects these actions
before any provider call or regeneration claim. Change fallback settings to a
Gemini-only plan to use them. This protects the existing Gemini-only SDK paths;
ordinary mixed-provider sends do not broaden auxiliary support. Optional chat
titles remain independent Gemini calls. Static suggestions, Undo, Quick Prompts,
Read Aloud and Voice Input retain their existing behavior.

Auto Repeat uses the explicitly selected fallback plan within each repetition.
Its retry-once feature remains restricted to Gemini-only plans with the existing
safe failure classification. Mixed/non-Gemini failures stop without retrying the
chain. Stop prevents future work but cannot cancel an upstream request already sent.

## Verification and local acceptance

Offline Python: `python tools/run_tests.py`, including
`tests/test_mixed_fallback.py` (all 504 three-model orders and 72 two-model orders,
strict validation, sequential stops, ownership, actual attribution, missing keys,
legacy review, auxiliary guards, effective history and uncertain persistence).
Browser: `node tests/browser/mixed_fallback.cjs` plus the existing provider,
composer/preferences, automation, auxiliary and audio regression suites. Tests
use synthetic keys/accounts and mocked providers/databases; external requests
are blocked. Test controls exist only in `tests/browser/server.py`.

The user reports successful local responses from all three OpenRouter models
before this refinement. That does not verify mixed fallback. After Work, locally
review a known safe Custom plan, confirm primary success does not call backups,
and observe any naturally encountered confirmed fallback failure without exhausting
quota or creating live outages. Check saved defaults, refresh/attribution,
Gemini Automatic, ordinary sends from all three providers, audio, drafts and UI.
Live provider quotas, mixed-provider behavior and actual Supabase persistence
remain subject to user acceptance before any merge.
