# Automatic titles for new conversations

New conversations save a capitalized fallback of up to seven original words / 60 characters. The complete prompt still follows the existing chat path, including its existing outer-whitespace trimming. Only successful persistence of the first response issues a signed, session-bound ten-minute title ticket. The browser sends a separate asynchronous POST and updates only that conversation's sidebar text, search cache and untouched rename input.

## Bounds and failure behavior

- Model: `gemini-3.5-flash-lite`, independent of chat preferences and fallback.
- Input: first 400 prompt characters plus a short system instruction.
- Output: 32 tokens, one candidate by API default, validated to 3–7 words and at most 80 characters. Surrounding quotes are removed; controls, newlines, markup and malformed output are rejected.
- Per-request timeout: 8,000 milliseconds. SDK attempts: one. No tools are provided. Flash-Lite defaults to `MINIMAL` thinking; the request no longer sets an explicit thinking configuration. This does not guarantee that thinking is off.
- No retries, alternate models, messages, usage records or background workers. Unavailable models, provider errors and invalid output quietly retain the fallback.

Configuration was checked against installed google-genai 2.33.0 and the official [thinking documentation](https://ai.google.dev/gemini-api/docs/generate-content/thinking). Live model availability for the user's account was not tested at implementation time. After local tests returned HTTP 400, the request was simplified to omit optional candidate-count, thinking, and function-calling settings; this change still needs live verification.

## Ownership, manual titles and replay limits

The route requires a signed-in session, matching CSRF header and valid ticket bound to that session, user, conversation and first completed user message. It reads the stored prompt only after checking ownership. Saves filter by conversation ID, user ID and the expected fallback title, following the existing Supabase update API.

A bounded process-local guard rejects repeated attempts, including failed and in-flight attempts. It keeps at most 2,048 entries for ten minutes and rejects new attempts when full. Manual renames and the final title save are serialized within the process; the model call does not hold that lock. Same-process renames win even when saving the same text or renaming away and back. Cross-tab notifications also suppress stale browser updates. Existing manual rename validation and redirects are unchanged.

Across workers or after a restart, this memory is not shared: simultaneous replay can make more than one provider call while the fallback is unchanged. The database's conditional update protects a manual title that differs from the fallback, including a rename at the final write. A same-value manual rename or rename-away-and-back in another worker cannot be detected reliably using only the existing title field. Strict durable exactly-once attempts and versioned rename detection would require shared persistent state/schema work outside this handoff. No migration was added.

Tickets are not persisted or retried on refresh, navigation or later prompts. If the browser closes before dispatching the optional request, the fallback remains. These are deliberate best-effort limits.

## Files and validation

`conversation_titles.py` contains validation, bounded provider configuration, tickets and the guard. `app.py` integrates fallback creation and the authenticated endpoint. `static/chat_titles.js` handles safe asynchronous updates. `templates/index.html` supplies configuration and integrates completion/search. `tests/test_conversation_titles.py` adds offline coverage.

The offline suite passed 64 tests, including all 41 existing tests and 23 title tests. Coverage includes full prompt preservation, model configuration, auth/CSRF/ownership, failed completions, invalid/provider responses, replay, manual rename races, conditional updates, reload/dashboard display and unchanged analytics. Gemini and Supabase were mocked; no live credentials, provider calls or database writes were used.

## Local browser verification

Chromium 153 browser verification passed 33 checks with real Flask routes and mocked Gemini/Supabase. Checks covered delayed naming without blocking the composer, search/highlighting, rename drafts, another-tab manual rename, navigation, refresh, follow-ups, unsafe output, desktop/mobile layout and zero JavaScript errors. These checks do not establish live service compatibility.

In VS Code, start the app using the project's usual environment and existing configuration. Create a new chat with a detailed prompt: verify the short fallback appears, then a relevant title arrives after the reply. Refresh and check the dashboard title. Rename a new chat while naming is pending, then refresh to confirm the manual choice remains. Check another open tab, search, composer focus and follow-up messages. If Flash-Lite is unavailable for the account, the fallback should remain and the chat should still work.
