# Custom welcome messages and AI response tones

Custom Feature 6 adds Profile → Personalization beneath Playground preferences.
The welcome list and tone have independent Save and Restore actions. A single
closed Preview shows unsaved welcome text and a fixed tone example locally.

## Welcome messages

Accounts may save 0–30 unique trimmed strings. Empty lists use
`What can I help you with?`. Length is conservatively measured as 1–100 Unicode
code points, including combining marks and emoji joiners. Control characters,
surrogates, invisible-only entries and canonically equivalent duplicates are
rejected server-side. Case is preserved. JSON requests are capped at 32 KiB.
The editor supports one entry at a time with a compact selection list and count.

The saved list lives on the account. The shuffled no-replacement queue and current
selection live in account-scoped sessionStorage. Cycle boundaries avoid repeating
the previous greeting. Independent tabs and devices have independent ordering.
A changed saved list invalidates the queue on the next page load.

`/new-chat` redirects to `/#welcome-new`. The browser consumes the fragment and
immediately restores the ordinary `/` URL. It advances the queue only for an
intentional empty New Chat with no stored unsent/uncertain draft. Ordinary renders,
reloads, navigation back to drafts and recovery reuse the selection. Existing
empty saved conversations retain the standard heading. Denied/full storage uses
the first valid saved greeting (or the standard default) deterministically.

Greeting strings render through Jinja escaping and textContent. They never enter
provider config/history, titles, messages, exports or metrics. Starter cards and
the prompt composer retain their existing behavior.

## Tone snapshot

Balanced, Friendly, Professional and Concise are the only choices. Balanced sends
no additional tone config. Other choices map to fixed code-controlled
`GenerateContentConfig(system_instruction=...)` instructions supported by the
pinned google-genai 2.33.0 SDK. They explicitly defer to user requirements for
length, format, detail, language and task, plus accuracy and safety.

Normal sends (including confirmed-failure Retry) read the authenticated account
once at request entry. The regeneration/edit route captures the same account
preference before claiming work. Flask request-local state retains that snapshot
across all fallback attempts. A later save affects the next request, including
requests in older conversations. Persisted prompts, old answers and version
history are never rewritten by a setting change. Title generation uses its
existing independent config.

## Migration and compatibility

`migrations/20261113174650_welcome_tones.sql` is **NOT APPLIED by Work**.
Review and apply the complete transaction manually in the intended Supabase
project before enabling these controls. It adds only `users.welcome_messages`
(JSONB array default `[]`) and `users.response_tone` (text default `balanced`),
with array shape/count and tone-choice constraints. Trusted server validation
also enforces each greeting's contents/length/uniqueness. Existing grants, RLS,
conversations, messages and older migrations are untouched.

No application path executes SQL files. Without both columns, only the new
controls are disabled with a migration notice. Existing `profile_ready` and
Appearance/Playground settings keep their current behavior. Absent or malformed
stored personalization falls back safely during rendering/generation. A tone
save updates only its column, and a welcome save only its list. Restoring a
populated welcome list requires explicit confirmation. Saves require login,
CSRF and session-owner ID scoping, with private/no-store responses and safe errors.

If a save reply is lost, reload Profile to inspect the saved values before retrying.
The editor retains unsaved state after a failed save. Independent devices saving
the same preference follow the application's existing last-write-wins behavior.

## Verification

Executed verification for this implementation follows. Tests use synthetic accounts,
Gemini replies and Supabase fixtures. They establish application behavior and SDK
config propagation, not actual Gemini tone adherence or hosted SQL execution.
The migration has been statically reviewed, not executed or PL/pgSQL-compiled.

## Local acceptance

1. Before applying SQL, confirm Profile shows the new migration notice while
   name/theme/model settings and chats still work. Review and manually apply the
   new migration, restart the app and reload Profile.
2. Save one greeting, then three. Check refresh/draft return stability, intentional
   empty New Chat cycling, removed greetings and a second account/device.
3. Try blank, duplicate, 101-character and HTML-like greetings. Check safe text,
   validation, and the editor on a narrow screen in your preferred themes.
4. Open Preview, edit unsaved settings, then save/restore each independently.
   Confirm the welcome restore asks for confirmation and composer drafts survive.
5. Choose a tone and send in an older chat, Retry a confirmed failed prompt,
   regenerate, and edit/resend. Change tone during a running request and confirm
   it applies to subsequent requests. Try an explicit 500-word request with Concise.
6. Check cancellation/recovery, starter prompts, model fallback, version history,
   exports and dashboard totals. Confirm old saved answers remain unchanged.

### Executed results

| Command | Result |
| --- | --- |
| `python tools/run_tests.py` | 244 passed, 0 failed |
| `node tests/browser/personalization.cjs` | 16 passed, 0 failed, 0 skipped |
| `node tests/browser/new_chat.cjs` | 36 passed, 0 failed, 0 skipped |
| `node tests/browser/regeneration.cjs` | 12 passed, 0 failed, 0 skipped |
| `node tests/browser/exchanges.cjs` | 9 passed, 0 failed, 0 skipped |
| `node tests/browser/smoke.cjs` | 7 passed, 0 failed, 0 skipped |
| `node tests/browser/dashboard_loading.cjs` | 18 passed, 0 failed, 0 skipped |
| `node tests/browser/final_regressions.cjs` | 19 passed, 0 failed, 0 skipped |
| `node tests/browser/sidebar.cjs` | 14 passed, 0 failed, 0 skipped |

All **131 browser scenarios** passed with no uncaught page JavaScript errors.
Python compilation, JavaScript syntax and added-line whitespace checks passed.
Desktop and 320px Profile previews were visually inspected; mobile layout checks
also exercised all seven themes and a 100-character unbroken welcome string.

The installed full Chromium could not start under the environment's Unix socket
restrictions. Tests ran with a temporary headless Chromium runtime and pinned
marked/DOMPurify assets outside the repository, through the existing
`CHROMIUM_EXECUTABLE`, `CHROMIUM_ARGS_JSON` and `BROWSER_ASSET_DIR` harness options.
No repository dependencies changed. Text-only source materialization omitted
existing photographic background bytes from the local fixture; the remote base
tree preserves those assets. Theme/layout checks do not establish photographic
background fidelity. Native Chrome, live Gemini adherence and hosted Supabase
migration/integration remain for user acceptance.

Earlier diagnostic runs caught a missing Flask context in the standalone chat
helper and the expected new POST endpoint missing from the security audit. Both
were corrected. Browser fixture logins now reuse synthetic sessions to respect
existing login throttling; storage-denial checks enter a valid prompt before
asserting Send availability. No production guard or test scenario was removed.
