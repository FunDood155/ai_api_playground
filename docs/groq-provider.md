# Groq provider (Feature 12B)

Current routing/source policy is defined in [User-managed keys](user-api-keys.md).
The original provider rollout notes below describe historical constraints where
explicitly noted; Automatic now uses eligible cross-provider priority, and titles/
Make Good Prompt each use one highest-priority eligible source.

TARVX offers three Groq models alongside the three existing Gemini models.
The default remains `gemini-3.6-flash`; skipped Feature 12A is not included.

| Label | Internal ID | Groq API ID | Status |
| --- | --- | --- | --- |
| Groq · GPT-OSS 20B | `groq:openai/gpt-oss-20b` | `openai/gpt-oss-20b` | Production; existing |
| Groq · GPT-OSS 120B | `groq:openai/gpt-oss-120b` | `openai/gpt-oss-120b` | Production |
| Groq · Qwen 3.8 27B | `groq:qwen/qwen3.8-27b` | `qwen/qwen3.8-27b` | Preview; may be discontinued at short notice |

All three use the same optional private server key and fixed chat endpoint.
TARVX accepts only text in this feature, including for Qwen; no images, voice,
tools, new dependency or database migration is added. Existing string fields and
the owner-checked completion RPC store model-specific attribution.

## Configuration and model access

Privately configure the optional server environment variable **`GROQ_API_KEY`**
and restart Flask. Never share the key or commit `.env`. A missing Groq key
leaves Gemini usable and blocks Groq before message creation. The availability
panel reports configuration only; it does not validate the key, access or quota.

Official Groq documentation reviewed on 2026-11-15 lists both GPT-OSS models
as production and Qwen 3.8 27B as preview. Groq's deprecation guidance names Qwen
3.8 as a replacement for free/developer-tier usage; exact account access and
quotas must be checked privately. The user reports real GPT-OSS 20B replies and
follow-up context after the User-Agent fix. Live access for the two new models,
remaining regressions and final acceptance are still outstanding. Work used no
real credentials or live provider calls and performed no billing upgrade.

- [Model](https://console.groq.com/docs/model/openai/gpt-oss-20b)
- [GPT-OSS 120B](https://console.groq.com/docs/model/openai/gpt-oss-120b)
- [Qwen 3.8 27B](https://console.groq.com/docs/model/qwen/qwen3.8-27b)
- [Supported models](https://console.groq.com/docs/models)
- [Deprecations](https://console.groq.com/docs/deprecations)
- [Limits](https://console.groq.com/docs/rate-limits)
- [Free plan and billing](https://console.groq.com/docs/billing-faqs)
- [GPT-OSS reasoning controls](https://console.groq.com/docs/reasoning)
- [Chat API](https://console.groq.com/docs/api-reference)

## Supported operations and boundaries

Normal text sends, follow-ups, saved conversation selection, future new-chat
profile defaults, response tones, Quick Prompts and Auto Repeat use the existing
send, ownership and atomic persistence workflow. Context consists of the owned
conversation's effective completed prompt/reply pairs, including selected
edits/revisions. Failed, pending and superseded content is excluded. Historical
attribution survives provider switches and appears in history, exports and
analytics. Only nonempty assistant text is saved; separate reasoning, tool
calls and arbitrary provider JSON are discarded. Usage is recorded only for
returned nonnegative integer token counts.

Each Groq model attempt makes one bounded request (90-second timeout, 4 MiB
response limit), with no redirects, transport retries, streaming or tools.
The existing `urllib` request explicitly sends `User-Agent: TARVX/1.0`.
Before the earlier User-Agent fix, the user observed default-User-Agent model-catalog
requests returning HTTP 403, while the same key with this header returned 200.
That catalog check alone did not establish live chat success; the later
user-confirmed 20B replies are recorded above. New-model live testing remains open.
An explicit internal-to-API allowlist rejects arbitrary IDs before transport.
The selected ID reaches the adapter and the returned model must match it exactly.
GPT-OSS keeps `include_reasoning: false`; Qwen uses the documented
`reasoning_format: hidden` instead (these parameters are never combined).
Only final assistant content is returned; separate reasoning/tool fields are
ignored. Unexpected inline `<think>` tags cause an unknown result without saving
or automatic retry, rather than guessing which portion is safe final text.
Groq supports Custom backups across the nine supported text models. Off uses one
attempt; Automatic uses the centralized eligible cross-provider priority, with a
maximum of three attempts. Valid stored Custom lists survive model changes and
invalid/suspended plans require review. See [model fallback](model-fallback.md).

Make Good Prompt and optional titles each use one highest-priority eligible text
model and its selected key. Regeneration and edit-and-resend retain Gemini-only
primary/backups. Static suggestions, Undo, versions and deletion remain available.

Groq authentication/access errors, unavailable model, quota rejection, confirmed
server rejection and no usable text produce safe failure notices. Timeouts,
transport interruptions, malformed responses and uncertain persistence acknowledgments
use the existing unknown-outcome/reconciliation flow. Review saved history before
retrying; a browser Stop cannot cancel an already submitted provider request.
Auto Repeat uses explicitly configured Custom backups, then stops on unresolved
Groq/mixed errors; retry-once is available only with Gemini-only plans. Manual
retry after confirmed failure remains an explicit user decision. No automatic
cross-provider routing occurs; Custom runs only the explicitly selected order.

## Verification

Offline Python checks: `python tools/run_tests.py` (network denied, synthetic
credentials/provider responses). Focused browser checks:
`node tests/browser/groq_provider.cjs` and
`node tests/browser/groq_auxiliary.cjs`, using the same existing Playwright,
Chromium and optional local asset prerequisites as the other browser suites.
The server's `--groq` fake and `/__test__/groq` controls exist only in the test
harness, never in the production Flask app. Browser checks cover selection,
refresh/attribution, missing configuration, saved backups, guarded rewrite,
failures/unknown outcomes, Quick Prompts, Auto Repeat/Stop, defaults and all seven
themes at desktop and narrow widths. See Work's completion report for executed
regression suites and results. Mocks do not establish live integration.

### Historical initial-integration offline checks

| Check | Passed |
| --- | ---: |
| Full Python suite | 316 |
| Groq chat / auxiliary browser guards | 37 / 1 |
| New Chat / smoke | 36 / 7 |
| Prompt assistance / automation / navigation | 42 / 32 / 35 |
| Regeneration / exchange edits | 12 / 9 |
| Walkthrough / personalization / Support | 41 / 25 / 38 |

All 315 browser scenarios passed with synthetic loopback providers and blocked
external requests. Changed JavaScript syntax and added-line whitespace checks
passed. Groq desktop and mobile TARVX/Light screenshots were visually reviewed.
No real key, provider request or database connection was used. Other optional
browser suites were not rerun for this feature; this is not local Chrome or live
Supabase/Groq acceptance.

### Two-model follow-up verification

Run `python tools/run_tests.py`, `node tests/browser/groq_provider.cjs` and
`node tests/browser/groq_auxiliary.cjs` using the existing harness prerequisites.
The expanded checks cover exact routing and response matching, final-only
Qwen extraction, all three model selectors/defaults, provider switching and
saved attribution, per-model errors/availability, Quick Prompts/Auto Repeat,
Gemini-only guards and responsive controls. See the implementation report for
this follow-up's scope; the table above is earlier evidence.

Follow-up results: **321 Python tests, 64 Groq chat/browser scenarios and 3
auxiliary browser scenarios passed**, using only synthetic providers/credentials.
JavaScript syntax and changed-line checks passed. Three light-theme layout cases
were repeated for screenshots; the 320px view was visually reviewed. Browser
regressions outside these focused suites were not rerun for this follow-up.

## Required local acceptance before merge

1. At both **Organization → Limits** and **Project → Limits**, add the two new
   exact API model IDs to the allowed list while keeping GPT-OSS 20B allowed.
   The handoff reports both lists previously allowed only 20B; catalog presence
   does not establish permission. Keep the same key and do not upgrade billing.
2. Restart the locally configured app. Send a short prompt and follow-up separately
   with GPT-OSS 120B and Qwen, refresh/reopen and check labels/final-only content.
   Switch 20B → 120B → Qwen in one conversation to check context continuity.
3. Switch to Gemini, verify saved backups and send again. Check existing history,
   tone preferences, Gemini rewrite/regeneration and Feedback & Support context.
4. Send a Quick Prompt and run one Auto Repeat iteration with Groq. Verify unsent
   draft preservation and Stop. Confirm Groq rewrite/edit-and-resend are explained
   and disabled while static suggestions/Undo remain usable.
5. Inspect exports/analytics and your GroqCloud usage/limits privately. Confirm
   free-plan access and no billing upgrade. Report failures without secrets.

New-model Groq connectivity, project-specific access/quota, live Supabase
completion regressions and final local Chrome acceptance remain unverified
until these checks are performed. Prior user-confirmed 20B chat is not proof
of either new model or final feature acceptance.

## OpenRouter coexistence

The separate [OpenRouter free models](openrouter-models.md) integration uses its
own optional key and adapter. Groq retains its three models, request headers,
reasoning controls and one transport request per model attempt. Custom can now
explicitly include either provider or Gemini. Off remains one attempt; Automatic follows the displayed eligible priority. See [Custom fallback](model-fallback.md).
