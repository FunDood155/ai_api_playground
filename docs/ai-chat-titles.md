# Automatic titles for new conversations

New conversations save a capitalized fallback of up to seven original words / 60 characters. The complete prompt still follows the existing chat path, including its existing outer-whitespace trimming. Only successful persistence of the first response issues a signed, session-bound ten-minute title ticket. The browser sends a separate asynchronous POST and updates only that conversation's sidebar text, search cache and untouched rename input.

## Bounds and failure behavior

- Model: `gemini-3.5-flash-lite`, independent of chat preferences and fallback.
- Input: the proven short inline title instruction plus up to the first 400 characters of the original prompt. No separate system instruction is set.
- Output: `max_output_tokens=128` (shared by thinking and visible output). The resulting title is validated to 3–7 words and at most 80 characters; surrounding quotes are removed and controls, line breaks, markup, and malformed output are rejected. One candidate is the API default.
- Timeout: a separate Gemini title client uses an 8,000-millisecond HTTP deadline and one SDK attempt, without altering the regular chat client's 90-second setting. No tools or function calling are configured. Flash-Lite defaults to `MINIMAL` thinking; this does not mean thinking is disabled.
- No retries, alternate models, messages, usage records or background workers. Unavailable models, provider errors and invalid output quietly retain the fallback.

The initial multi-setting SDK request caused HTTP 400 in local live tests. A minimal inline-instruction request without generation config successfully generated and saved a title on October 25, 2026. This follow-up adds only an output-token cap to that working request, plus a separate title-client HTTP timeout. The bounded version still requires a fresh real Gemini/Supabase test; offline mocks do not prove provider compatibility.

## Ownership, manual titles and replay limits

The route requires a signed-in session, matching CSRF header and valid ticket bound to that session, user, conversation and first completed user message. It reads the stored prompt only after checking ownership. Saves filter by conversation ID, user ID and the expected fallback title, following the existing Supabase update API.

A bounded process-local guard rejects repeated attempts, including failed and in-flight attempts. It keeps at most 2,048 entries for ten minutes and rejects new attempts when full. Manual renames and the final title save are serialized within the process; the model call does not hold that lock. Same-process renames win even when saving the same text or renaming away and back. Cross-tab notifications also suppress stale browser updates. Existing manual rename validation and redirects are unchanged.

Across workers or after a restart, this memory is not shared: simultaneous replay can make more than one provider call while the fallback is unchanged. The database's conditional update protects a manual title that differs from the fallback, including a rename at the final write. A same-value manual rename or rename-away-and-back in another worker cannot be detected reliably using only the existing title field. Strict durable exactly-once attempts and versioned rename detection would require shared persistent state/schema work outside this handoff. No migration was added.

Tickets are not persisted or retried on refresh, navigation or later prompts. If the browser closes before dispatching the optional request, the fallback remains. These are deliberate best-effort limits.

## Files and validation

`conversation_titles.py` contains validation, bounded provider configuration, tickets and the guard. `app.py` integrates fallback creation and the authenticated endpoint. `static/chat_titles.js` handles safe asynchronous updates. `templates/index.html` supplies configuration and integrates completion/search. `tests/test_conversation_titles.py` adds offline coverage.

Earlier development reported 64 passing offline tests. Local user verification after the minimal live fix confirmed 24/24 title tests and 18/18 dashboard tests passed before this safeguard commit. Focused regression assertions now cover the separate title-client timeout, one attempt, the 128-token cap and preservation of the known-working title prompt. These updated tests must be rerun locally; all offline tests use mocks rather than live Gemini/Supabase credentials.

## Local browser verification

Chromium 153 browser verification passed 33 checks with real Flask routes and mocked Gemini/Supabase. Checks covered delayed naming without blocking the composer, search/highlighting, rename drafts, another-tab manual rename, navigation, refresh, follow-ups, unsafe output, desktop/mobile layout and zero JavaScript errors. These checks do not establish live service compatibility.

In VS Code, start the app using the project's usual environment and existing configuration. Create a new chat with a detailed prompt: verify the short fallback appears, then a relevant title arrives after the reply. Refresh and check the dashboard title. Rename a new chat while naming is pending, then refresh to confirm the manual choice remains. Check another open tab, search, composer focus and follow-up messages. If Flash-Lite is unavailable for the account, the fallback should remain and the chat should still work.
