# OpenRouter free text models

Current routing/source policy is defined in [User-managed keys](user-api-keys.md).
The original provider rollout notes below describe historical constraints where
explicitly noted; Automatic now uses eligible cross-provider priority, and titles/
Make Good Prompt each use one highest-priority eligible source.

TARVX adds exactly these optional chat choices after the existing three Gemini
and three Groq models. Gemini 3.6 Flash remains the default.

| Label | Internal saved ID | Exact API request model |
| --- | --- | --- |
| OpenRouter · ERNIE 5.5 Flash Preview | `openrouter:baidu/ernie-5.5-flash-preview:free` | `baidu/ernie-5.5-flash-preview:free` |
| OpenRouter · Nemotron 3.5 Lightning | `openrouter:nvidia/nemotron-3.5-lightning:free` | `nvidia/nemotron-3.5-lightning:free` |
| OpenRouter · Particle-1 | `openrouter:particle-ai/particle-1:free` | `particle-ai/particle-1:free` |

Privately configure optional server variable `OPENROUTER_API_KEY` and restart.
Never share or commit the key or `.env`. Missing configuration blocks OpenRouter
before creating conversations/pending messages; Gemini and Groq remain usable.
The availability panel checks configuration only, without contacting OpenRouter.
Key presence does not confirm access, quota, guardrail settings or free availability.
No dependency, database schema change or migration is required.

## Request and recovery boundary

`openrouter_provider.py` uses one standard-library `urllib` POST to the fixed
`https://openrouter.ai/api/v1/chat/completions` endpoint, bearer authentication,
JSON and `User-Agent: TARVX/1.0`. Timeout is 90 seconds and the response limit is
4 MiB. There are no redirects, transport retries, tools, streaming, automatic
routers or model fallback lists. Only the three mapped `:free` request IDs can
reach the transport; paid/unknown IDs are rejected. Every request includes
`provider: {allow_fallbacks: false}` and OpenRouter's documented
`reasoning: {exclude: true}`. Groq-specific reasoning parameters are not sent.
Account-side guardrails are additional protection, not the application's allowlist.
No account/dashboard or live provider access is performed by the tests.

The adapter consumes Chat Completions `choices[0].message.content` only, with
one assistant choice. Separate reasoning/tool fields never become replies.
Tool/filter-only responses have no usable text; malformed/oversized responses,
unexpected model names and inline `<think>` traces remain unknown outcomes with
no automatic retry or assistant persistence. Only returned nonnegative integer
prompt/completion/total token counts are stored; totals are never estimated.

OpenRouter documents `model` as the model actually used and normalizes response
envelopes across upstream providers; it does not promise to echo a pricing
variant suffix. TARVX therefore accepts only the exact requested model slug,
either with `:free` or with that suffix omitted. No other provider, revision or
alias is accepted. The internal selected/free ID and the validated returned
model version are retained separately. Accepting a suffix-less response does
not authorize a suffix-less request. Actual response naming for this user's key
still requires local acceptance; an unexpected alias safely blocks completion.

Confirmed HTTP 400/422, 401/403, 402, 404, 429 and 5xx failures produce safe
OpenRouter-specific notices without raw error bodies or secrets. Ambiguous
transport/timeouts/redirects, invalid envelopes (including HTTP-200 error-only
bodies) and uncertain database acknowledgments use existing unknown-outcome
reconciliation. Review saved history before retrying. No transport retry is
performed for OpenRouter. TARVX can advance an explicit Custom plan after a safe
confirmed failure; Auto Repeat does not retry mixed/non-Gemini chains. Browser
Stop prevents the next iteration but cannot cancel an upstream request already sent.

## Existing workflows

Owned effective completed prompt/reply pairs and response-tone instructions
use the existing history pipeline. Pending, failed, foreign and superseded rows
are excluded; the new prompt is appended once. Completion persistence and
model attribution use existing owner-checked routes/RPCs and string metadata.
New/saved chat selection, dashboard defaults, exports, analytics, Quick Prompts,
static suggestions/Undo, draft preservation and manual recovery remain available.
OpenRouter supports explicitly configured Custom backups across all nine models,
including other OpenRouter models. Off remains one attempt; Automatic now uses the eligible priority list.
Previously suspended Custom plans require review before activation; valid stored
choices survive model changes. See [Custom fallback](model-fallback.md) for review,
privacy and safe stopping rules. OpenRouter's own provider fallback stays disabled.

Make Good Prompt and optional titles each use one highest-priority eligible text
model and its selected source. Regeneration and edit-and-resend retain Gemini-only
primary/backups; mixed plans remain blocked for those operations.
Voice Input keep their existing behavior and configuration.

## Free access and privacy

Official public listings reviewed on 2026-11-15 mark the three exact endpoints
free. They can be rate limited, withdrawn or unavailable to a particular key.
These listings do not establish this user's access, quota or account allowlist.
A dollar key limit is not a zero-spend guarantee; no account settings were changed.
Only the allowlisted free variants are requested by TARVX.

Avoid confidential or personal data when using these free endpoints. Upstream
provider data-use policies apply; NVIDIA specifically warns against confidential
or personal submissions and discloses logging/use to improve its services.
TARVX does not promise zero retention or absolute privacy.

Official references:

- [ERNIE free listing](https://openrouter.ai/baidu/ernie-5.5-flash-preview:free)
- [Nemotron free listing and privacy notice](https://openrouter.ai/nvidia/nemotron-3.5-lightning:free)
- [Particle-1 free listing](https://openrouter.ai/particle-ai/particle-1:free)
- [Chat API and response schema](https://openrouter.ai/docs/api/reference/overview)
- [Provider fallback controls](https://openrouter.ai/docs/guides/routing/provider-selection)
- [Reasoning exclusion](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)

## Offline checks and local acceptance

Run `python tools/run_tests.py` (network denied) and
`node tests/browser/openrouter_provider.cjs`, plus the existing Groq/provider,
auxiliary, audio and relevant composer/automation browser regressions. Browser
prerequisites match the existing testing guide (Playwright/Chromium and optional
local Markdown/sanitizer assets). The `--openrouter` fake and `/__test__/openrouter`
controls exist only in the test harness. Tests use synthetic keys/accounts and
mocked responses, not live OpenRouter, Gemini, Groq or Supabase services.
See the implementation report for actual executed checks and counts.

Before merge, test locally with the privately configured key: each model's short
reply and follow-up, refresh/history attribution, model/default changes, provider
note, preserved Gemini backups, disabled Gemini-only controls, Quick Prompts,
one Auto Repeat run/Stop and intact Read Aloud/Voice Input. Check naturally
encountered quota/guardrail errors without exhausting quota. Privately verify
the key's exact free allowlist and request usage. Live access, response naming,
free quota, model quality and Chrome/Supabase acceptance remain unverified by Work.
