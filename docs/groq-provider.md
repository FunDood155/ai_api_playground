# Groq provider (Feature 12B)

TARVX offers **Groq · GPT-OSS 20B** alongside the three existing Gemini models.
The internal ID is `groq:openai/gpt-oss-20b`; the fixed Groq API ID is
`openai/gpt-oss-20b`. The default remains `gemini-3.6-flash`. Feature 12A is
not included. No dependency or database migration is required: existing text
model fields and the owner-checked completion RPC store the attribution.

## Configuration and model access

Privately configure the optional server environment variable **`GROQ_API_KEY`**
and restart Flask. Never share the key or commit `.env`. A missing Groq key
leaves Gemini usable and blocks Groq before message creation. The availability
panel reports configuration only; it does not validate the key, access or quota.

Official Groq documentation reviewed on 2026-11-14 lists GPT-OSS 20B as a
production text model. Groq offers a free plan and names this model as a
replacement in its free/developer-tier deprecation guidance. Exact eligibility,
quota and connectivity for the user's project remain unverified. No billing
upgrade or live provider request was performed by Work.

- [Model](https://console.groq.com/docs/model/openai/gpt-oss-20b)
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

Each ordinary Groq send makes one bounded request (90-second timeout, 4 MiB
response limit), with no redirects, transport retries, streaming or tools.
The existing `urllib` request explicitly sends `User-Agent: TARVX/1.0`.
Before this patch, the user locally observed default-User-Agent model-catalog
requests returning HTTP 403, while the same key with this header returned 200.
This motivates the focused header fix; mocked tests and that catalog check do
not establish successful live chat completions, which still require local acceptance.
Groq's effective fallback is **Off**. Stored Gemini backup preferences are
suspended and restored on switching back, never used to rescue Groq. Gemini's
original model order and maximum three attempts are unchanged.

Make Good Prompt, regeneration and edit-and-resend are **Gemini-only** in this
feature. Groq selection disables these controls with an explanation, and server
guards reject bypasses before provider calls or regeneration claims. Static
suggestions, Undo, viewing versions and deleting exchanges remain available.
Optional automatic chat titles remain an independent **Gemini** operation.

Groq authentication/access errors, unavailable model, quota rejection, confirmed
server rejection and no usable text produce safe failure notices. Timeouts,
transport interruptions, malformed responses and uncertain persistence acknowledgments
use the existing unknown-outcome/reconciliation flow. Review saved history before
retrying; a browser Stop cannot cancel an already submitted provider request.
Auto Repeat stops on Groq errors, including rate limits; its automatic retry
option is available only with Gemini. Manual retry after confirmed failure remains
an explicit user decision. No automatic cross-provider fallback occurs.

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

### Executed offline checks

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

## Required local acceptance before merge

1. Restart the locally configured app. Choose Groq, verify the fallback explanation,
   send a short prompt and a follow-up, then refresh/reopen and check reply labels.
2. Switch to Gemini, verify saved backups and send again. Check existing history,
   tone preferences, Gemini rewrite/regeneration and Feedback & Support context.
3. Send a Quick Prompt and run one Auto Repeat iteration with Groq. Verify unsent
   draft preservation and Stop. Confirm Groq rewrite/edit-and-resend are explained
   and disabled while static suggestions/Undo remain usable.
4. Inspect exports/analytics and your GroqCloud usage/limits privately. Confirm
   free-plan access and no billing upgrade. Report failures without secrets.

Real Groq connectivity, project-specific access/quota, live Supabase completion
and local Chrome acceptance remain unverified until these checks are performed.
