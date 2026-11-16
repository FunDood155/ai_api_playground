# Model fallback

All nine existing allowlisted models support Off, Automatic and Custom. See
[user-managed keys and priority](user-api-keys.md) for the exact centralized ranking,
credential modes, audio exception and review-only activation requirements.

| Mode | Attempts |
| --- | --- |
| Off | Selected eligible primary only |
| Automatic | Primary, then the highest two eligible alternatives in static priority order |
| Custom | Primary, then the explicit one/two distinct eligible backups in saved order |

There are at most three sequential model attempts. Primary cannot also be a backup.
Unsupported/raw/paid IDs, duplicates and excessive orders are rejected. Eligibility
requires an enabled provider with its selected app/personal credential available.
A disabled historical primary and invalid Custom backups remain stored; sends are
blocked with a review request. No automatic pruning or replacement occurs on load.
Changing primary removes only that newly selected model from its existing Custom
backups; an empty Custom chain must be reviewed before saving the model change.

The composer visibly discloses the exact ordered recipients and selected key sources before sends.
Reviewed Custom order signatures include the credential revision. The API checks
recipient order and credential revision before pending insertion. Dropbox consent binds
the same revision plus exact prompt/file/order/project; files are never automatic.
Provider data-use policies and quotas apply, including OpenRouter upstream policies.

The controller advances only after a conservatively classified eligible failure
(HTTP 404, 429, 500, 502, 503 or 504). Adapter policy can be stricter: Groq's ambiguous
504 still stops. Network/timeout/unknown outcomes, refusals, empty/invalid or completed
responses never trigger another model. An uncertain database acknowledgement never
replays generation. Per-provider transport retries remain disabled. OpenRouter uses
one exact approved `:free` endpoint per attempt with `allow_fallbacks:false`.

Every attempt rebuilds the same owned effective history with captured tone/scoped
workspace context. Pending, failed, superseded and foreign messages are excluded.
A single successful completion persists actual provider/model attribution, ordered
outcomes and returned scalar token usage. Historical missing metadata remains valid.
Personal text errors never substitute TARVX's key for that provider; an explicit
next model still uses that model provider's independently selected source.

AI titles and Make Good Prompt each use one highest-priority eligible text model,
without the chat fallback chain, hidden history or Dropbox files. Regeneration and
Save & Resend remain Gemini-only with eligible Gemini Automatic backups. Auto Repeat
uses the selected chat chain, displays a cross-provider run's recipients, and retains
its existing conservative retry-once/uncertain-outcome protections.

Offline verification covers all 504 three-model orders, 72 two-model pairs, unsafe
stopping and synthetic source isolation. Browser and live local acceptance requirements
are recorded in the feature documentation; mocks do not prove provider access or quota.
