# User-managed API keys — Work completion review

Branch: `feature/user_api_keys`  
Verified base: `9192f1b7fe124559edd6c224f7222228b4817cdf` (`main`)  
Approved commit message: `add user managed api keys and model priority routing`

## Implemented scope

- Write-only AES-256-GCM per-user Gemini/Groq/OpenRouter keys, owner/provider AAD,
  unique nonces, isolated request clients and account-wide optimistic concurrency.
- TARVX / personal / disabled modes, explicit atomic Save & use, safe removal,
  actual-config availability and last-usable-provider protection in UI and server.
- The approved nine-model priority, primary plus at most two backups, strict Custom
  validation, inline ordered recipients/key sources, source revision checks and
  one-time Dropbox consent invalidation. Existing records/defaults are preserved.
- One highest-eligible request for titles and Make Good Prompt; no text app-key
  substitution, hidden history/files or automatic auxiliary fallback.
- Groq speech independent of chat disabling, with one bounded, browser-acknowledged
  app-key exception only for documented definitive audio permission denials. Stop/
  Cancel cannot automatically acknowledge; changed/replayed actions fail closed.
- Seven-theme responsive settings, stale-state handling and Auto Repeat dispatch
  guards. Existing Gemini-only revision safeguards remain in place.

## Verification

`python tools/run_tests.py`: **462 passed**, with outbound network denied and
synthetic credentials/database/storage/provider fixtures. This includes encryption,
wrong-owner/tamper/missing-master checks, activated schema loss, concurrent toggles,
source-isolated dispatch across all nine models, file-consent revision rejection,
auxiliary one-attempt limits and positive/negative audio acknowledgement tests.

Browser suites used the actual Flask/Jinja/JavaScript UI, local service fixtures
and mocked media/provider responses. Latest successful results:

| Suite | Passed | Failed |
| --- | ---: | ---: |
| User API keys | 21 | 0 |
| Workspace | 56 | 0 |
| Mixed fallback | 46 | 0 |
| Groq provider | 64 | 0 |
| OpenRouter provider | 85 | 0 |
| Revision guards | 6 | 0 |
| Prompt assistance | 42 | 0 |
| Prompt automation | 32 | 0 |
| Read Aloud | 50 | 0 |
| Voice Input | 51 | 0 |
| Walkthrough | 41 | 0 |
| Recovery | 19 | 0 |
| Regeneration | 12 | 0 |
| Keyboard/drafts | 11 | 0 |
| Prompt navigation | 35 | 0 |
| **Total** | **571** | **0** |

Python compilation, changed JavaScript syntax checks and `pip check` also passed.
The key manager was visually inspected at 320px and 1440px; tests cover all seven
existing themes, keyboard/touch behavior and surrounding workspace/composer controls.
Earlier failures from obsolete Gemini-only expectations and asynchronous fixture
assumptions were corrected; the table records the successful final suite results.

## Dependency, migration and activation boundary

New application dependency: **`cryptography==50.0.2`**. No frontend framework or
additional provider SDK was introduced; existing urllib transport protections remain.

Review-only additive migration: **`migrations/20261116083949_user_api_keys.sql`**.
It was prepared as a local migration file and **not executed**. No live schema/data,
Storage, permissions, credentials or deployment was changed. No main/parent branch,
merge, rebase, force-push or branch cleanup action is part of this work.

After separate approval, review/apply SQL and inspect table/RPC grants; provision a
stable independent `TARVX_API_KEY_MASTER_KEY` privately and retain the non-secret
`TARVX_API_KEYS_ACTIVATED=1` marker after activation. Activated schema loss fails
closed; fresh unactivated installations retain legacy app-key compatibility.
See [activation and recovery instructions](user-api-keys.md).

## Outstanding local acceptance

- Real Supabase SQL/RLS/grants/RPC transaction behavior and stable encryption setup
  across workers must be checked after separately approved activation. Synthetic
  concurrency fixtures are not proof of production database execution.
- Real provider key validity, quota, free endpoint access, auxiliary output limits,
  Groq audio entitlement/error codes and actual microphone/playback require private
  local testing. No real API credential was used in the automated checks.
- Check local Chrome themes/layout, stale cross-tab preferences, saved invalid Custom
  chains, source changes during sends/Auto Repeat, and Dropbox consent across changes.
- Back up the master securely. Losing/changing it cannot silently rekey existing
  ciphertext. Do not unset activation as a recovery shortcut or reset user data.
- Existing process-local title replay/rename and speech-plan limitations remain;
  worker switches invalidate audio continuation safely. Stop cannot reclaim quota
  for already dispatched requests. No production/live acceptance or merge is claimed.

## Complete changed-file list

- `app.py`
- `docs/README.md`
- `docs/ai-chat-titles.md`
- `docs/groq-provider.md`
- `docs/memory-projects.md`
- `docs/model-fallback.md`
- `docs/openrouter-models.md`
- `docs/prompt-assistance.md`
- `docs/user-api-keys-review.md`
- `docs/user-api-keys.md`
- `groq_audio_access.py`
- `groq_provider.py`
- `groq_speech.py`
- `groq_transcription.py`
- `migrations/20261116083949_user_api_keys.sql`
- `model_fallback.py`
- `openrouter_provider.py`
- `prompt_assistance.py`
- `read_aloud.py`
- `requirements.txt`
- `response_regeneration.py`
- `static/chat_page.js`
- `static/dashboard.js`
- `static/prompt_assistance.js`
- `static/prompt_automation.js`
- `static/read_aloud.js`
- `static/user_api_keys.css`
- `static/user_api_keys.js`
- `static/voice_input.js`
- `static/workspaces.js`
- `templates/_api_keys.html`
- `templates/dashboard.html`
- `templates/index.html`
- `tests/browser/groq_auxiliary.cjs`
- `tests/browser/groq_provider.cjs`
- `tests/browser/mixed_fallback.cjs`
- `tests/browser/read_aloud.cjs`
- `tests/browser/server.py`
- `tests/browser/user_api_keys.cjs`
- `tests/browser/voice_input.cjs`
- `tests/browser/workspaces.cjs`
- `tests/groq_fixture.py`
- `tests/key_fixture.py`
- `tests/openrouter_fixture.py`
- `tests/support.py`
- `tests/test_groq_provider.py`
- `tests/test_mixed_fallback.py`
- `tests/test_openrouter_provider.py`
- `tests/test_prompt_assistance.py`
- `tests/test_security.py`
- `tests/test_user_api_keys.py`
- `user_api_keys.py`
- `voice_input.py`
- `workspace_routes.py`
