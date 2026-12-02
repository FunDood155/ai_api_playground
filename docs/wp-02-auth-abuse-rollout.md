# WP-02 rollout and rollback

This branch prepares Authentication and Abuse Protection for Planning review. Activation requires a separately authorized release.

## What counts

| Action | Shared logical chat | Shared provider attempt |
| --- | --- | --- |
| New or existing chat, Auto Repeat step, Quick Prompt send, Regenerate, Save & Resend | Once, on the first app-key dispatch | Every outbound app-key attempt, including provider failures |
| Fallback or the server-authorized one-time Auto Repeat retry | The original logical request | Every new outbound app-key attempt |
| AI title, Improve Prompt, each speech chunk, recording transcription | — | Each outbound app-key attempt |
| Availability, invalid input, skipped model, receipt or status reads, duplicate dispatch | — | — |
| Personal key or authorized administrator | — | Exempt from TARVX usage caps. Upstream limits and normal security controls still apply. |

A regular account can start 30 shared logical requests per India calendar day and three per rolling 60 seconds. The daily window renews at midnight Asia/Kolkata. A shared generation lease serializes shared chat and auxiliary work for the account. The worker releases its own lease when settled. Abandoned or ambiguous requests retain their lease for up to six minutes from their last reservation, beyond the current Vercel function lifetime of 300 seconds. The database's clock sets limits and retry times. A crash between admission and handing the request to the client transport can conservatively consume the reservation.

OpenRouter shared free models use a common budget of five attempts per regular account and 35 regular-account attempts across the app. TARVX uses a rolling 24-hour window because the upstream free-model reset time was unverified. Requests age out individually. Each of the three shared OpenRouter models uses that same budget. Upstream OpenRouter limits and admin traffic can reduce available capacity. [OpenRouter rate limits](https://openrouter.ai/docs/api/reference/limits)

Groq's published baseline supplies per-model ceilings for all three chat models, speech, and the two transcription models. TARVX uses rolling 60-second and 24-hour windows for those local budgets. The public figures can differ from the connected organization and project. Gemini attempts are recorded and honor configured request limits. Google applies limits at the project level and resets RPD at midnight Pacific time. TARVX has no numeric Gemini provider defaults because the project's values were unverified. [Groq rate limits](https://console.groq.com/docs/rate-limits) · [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)

The composer saves the selected primary independently of fallback settings. Automatic starts with that primary and adds eligible Groq/OpenRouter backups in priority order, up to the saved limit of 3 or 6 total recipients, including the primary. Quota skips do not consume an upstream call or add another recipient to the approved plan. Custom keeps the saved backup order and skips the primary or ineligible backups. Off uses only the primary. An unavailable personal credential never causes an automatic shared-key substitution. Existing audio permission fallback requires explicit acknowledgment and applies shared admission when acknowledged.

## Configuration for a later authorized release

| Name | Purpose |
| --- | --- |
| `TARVX_REGISTRATION_INVITE` | Leave unset for open registration in local development and Production. A nonempty value requires that invitation code. An explicitly empty value closes registration. Existing users can still sign in. |
| `TARVX_SHARED_ATTEMPT_LIMITS` | Leave unset to retain TARVX's built-in limits. Optional JSON overrides can set Groq or Gemini provider or model ceilings using positive `rpm` and/or `rpd` integers. OpenRouter limits are fixed by policy. |
| `TARVX_ADMIN_USER_IDS` / `TARVX_ADMIN_USER_ID` | Existing server-side authorization. The plural allowlist is authoritative when set. |
| `TARVX_REGEN_LIFETIME_ENABLED` | Existing regeneration lifecycle gate. Verify the prerequisite migration and install the WP-02 lifecycle changes before enabling mixed-provider regeneration. |
| `SUPABASE_URL`, `SUPABASE_KEY`, `FLASK_SECRET_KEY` | Existing backend configuration. Verify the Supabase credential is server-only and has the existing service-role access. The Flask secret must be stable across instances so auth admission buckets agree. |
| `APP_ENV`, `VERCEL`, `VERCEL_ENV` | Hosted Production and Preview force secure cookies and production controls. Local development and testing can still use HTTP. Vercel supplies the managed forwarding header. [Vercel request headers](https://vercel.com/docs/headers/request-headers) |

## Release order

1. Keep Preview application traffic blocked and open registration in local development and Production by leaving the optional invitation variable unset. See the [pre-release gates](wp-06-final-verification.md#release-gates) for deployed runtime and provider cap checks.
2. Verify the existing new-chat receipt and regeneration lifecycle prerequisites, including `20261118004500_new_chat_request_receipt.sql` and `20261118091255_regeneration_operation_lifetime_safety.sql`. Check actual schema and RPC definitions as well as the migration ledger.
3. With isolated verification complete and authorization to change the target database, apply `20261124000100_authentication_abuse_protection.sql`, then `20261124000200_quota_aware_regeneration.sql`. They are separate transactions. Verify RLS, service-role RPC access, and absent browser grants. Keep the current application running if either step fails.
4. Release the new app only after both migrations are verified. Tell testers to sign in once again because older cookies lack a session version. A password change then raises that account's version and refreshes the current cookie. Other signed cookies for the account expire on their next protected request.
5. Verify open registration and existing login after deployment. Observe shared and personal routing and recovery in ordinary use. Inspect aggregate admission and error rates while keeping secrets, identifiers, and request text out of logs.

## Rollback

Return traffic to an approved compatible build if release verification fails. Leave the additive columns, tables, and lifecycle changes in place. Older workers can use the original lifecycle phases. If reverting to a build that predates session-version enforcement, coordinate a separately approved Flask signing-secret change before reopening traffic so older, revoked cookie copies cannot regain access. Preserve the auth/session controls in a forward fix when possible. Preserve the migration ledger and database backups for later review.

## Local verification

The Python regression runner denies outbound network connections. Browser suites use the synthetic server and local fixture assets. The optional database test creates its own password-protected loopback-only PostgreSQL cluster using `pgserver` and `psycopg` in a test environment. It runs the exact WP-02 SQL with a synthetic prerequisite schema and uses independent connections for auth, shared lease, and first-send receipt races.

```sh
python tools/run_tests.py --repeat 2
python tests/wp02_postgres.py
node tests/test_database_rpc.cjs
node tests/browser/auth_smoke.cjs
node tests/browser/mixed_fallback.cjs
```
