# Prompt assistance: Make Good Prompt and Suggestions

These composition tools work in New Chat and owned saved conversations. They do
not send a message, change history, or replace the existing New Chat starter cards.

**Make Good Prompt** uses Gemini quota. It replaces an unchanged draft immediately
when a successful rewrite arrives. **Undo rewrite** restores the exact original,
including whitespace. Undo is a single temporary operation in the current page;
it is not browser Ctrl+Z, a persistent history, or a separate draft store. A new
rewrite or suggestion supersedes it. Editing the result makes Undo unavailable
with an explanation, so newer work cannot be silently erased.

**Suggestions** is closed by default and contains six fixed entries:

| Choice | Appended line |
| --- | --- |
| Explain step by step | Explain this step by step. |
| Include examples | Include a few clear examples. |
| Make it beginner-friendly | Use simple, beginner-friendly language. |
| Add diagrams | Include a diagram where it would help. |
| Compare alternatives | Compare the main alternatives and their trade-offs. |
| Keep it concise | Keep the response concise while covering the essentials. |

Suggestions make no provider request or database write. They preserve the current
text and add a separate line. Exact matching lines are marked Added and are not
appended twice. **Undo suggestion** removes only the latest addition by restoring
its complete original snapshot, and only while that snapshot is still current.
User-edited snippets are never removed by substring replacement. After manual
edits, use the normal editor to change or remove text. The menu supports keyboard
navigation, Escape, outside-click dismissal and touch. A compact desktop footer
and mobile row preserve the existing composer, model/fallback and Send controls.

## Draft and request safety

Both tools use ordinary textarea `input` events, so existing per-account,
per-conversation draft storage remains authoritative. Refresh and conversation
switching preserve the adjusted draft but discard temporary Undo state.

Controls are unavailable for blank/oversized drafts, active send or recovery,
unresolved conversation guards, active exchange editing/regeneration, unfinished
model/fallback saves, invalid fallback choices, or open dialogs/guided tours.
These checks are repeated at action time and before applying a rewrite, rather
than trusting disabled buttons alone. Existing Send/Retry gates remain unchanged.

A rewrite captures the exact text, draft revision, conversation and model/fallback
configuration. Editing (even editing back to the same text), switching chats,
changing settings, starting normal Send, opening an incompatible operation or
leaving the page cancels display of the result. Send remains usable while the
rewrite is pending and sends the user's current text through its normal path.
Duplicate clicks during a pending rewrite do not create another request.

The client times out after 50 seconds. Aborting or losing a response **cannot
promise that Gemini stopped or that quota was refunded**. The latest draft stays
intact, feedback explains uncertainty, and no request is automatically replayed.
Only an explicit later Make Good Prompt action starts another request. Invalid,
empty, oversized, unexpected HTML/JSON or quota/error responses do not replace
the draft. All visible response text uses textarea values or `textContent`.

## Endpoint and provider policy

`POST /prompt-assistance/rewrite` requires the signed-in Flask session and the
existing CSRF header. The JSON object must contain exactly `prompt`,
`conversation_id`, `model_id`, `fallback_mode`, and `backup_models`. New Chat uses
a null conversation ID. Existing IDs are checked with both ID and signed-in user
ownership predicates before any provider call. Unknown/foreign IDs disclose no
chat content. No conversation history or account tone is sent to the rewriter.

Both input and candidate are limited to **32,000 UTF-16 units**, matching the
textarea's conservative browser maximum (a supplementary emoji uses two units).
Blank text, unsupported control characters and unpaired surrogates are rejected.
JSON request bodies are bounded at 256 KiB. Oversized candidates are rejected,
never truncated. Bare HTML documents or JSON wrappers are not accepted as prompt
candidates; ordinary markup/code within a prompt remains plain editable text.

The fixed server-owned instruction asks for clearer wording while preserving
meaning, language, explicit constraints, length, code language and output format;
it forbids invented details and answering the task. Live model compliance with
those instructions still requires human review. The normal chat's personalization
tone and history logic are unchanged.

The existing Gemini client, model allowlist and bounded fallback helper are
reused. Validated primary/custom/automatic/off options are honored for rewriting
without saving them. At most three distinct model attempts are allowed, with one
SDK attempt and a 15-second HTTP timeout per model, plus an 8,192-token output cap.
Only the existing eligible API errors trigger fallback; unknown transport errors,
safety/no-text or invalid candidate output do not trigger automatic replay.

There are **no database writes, migration, title generation or conversation/version
records** for this endpoint. It does not enter dashboard exchange/token/cost
statistics; real provider quota may still be consumed, including by fallback
attempts. No new token or cost estimates are invented. Drafts and provider errors
are not logged by the feature.

## Verification and local acceptance

Automated tests use synthetic accounts, a fake database and mocked providers.
They do not establish live Gemini availability, response quality or hosted
Supabase behavior. Browser checks reuse the existing headless Chromium runtime
and pinned harness assets; no repository dependencies were added.

Run `python tools/run_tests.py` and the focused browser suite
`node tests/browser/prompt_assistance.cjs` with the existing harness prerequisites.
Relevant regressions are New Chat, Personalization, keyboard shortcuts, exchange
editing, regeneration, smoke and walkthrough. Verification results for this change
are recorded below after the final checks.

Local Chrome acceptance remains required: rewrite and Undo in New Chat and an
owned chat; preserve explicit constraints; edit/send/switch while a rewrite is
pending; try an error without losing the draft; apply multiple suggestions and
Undo the latest; verify refresh/draft switching and normal Send. Spot-check
Stealth/Light, 320–390px layouts, keyboard dismissal and tour composer safeguards.

| Check | Result |
| --- | --- |
| `python tools/run_tests.py` | 273 passed, 0 failed |
| `node tests/browser/prompt_assistance.cjs` | 27 passed, 0 failed, 0 skipped |
| `node tests/browser/new_chat.cjs` | 36 passed, 0 failed, 0 skipped |
| `node tests/browser/personalization.cjs` | 25 passed, 0 failed, 0 skipped |
| `node tests/browser/keyboard_shortcuts.cjs` | 11 passed, 0 failed, 0 skipped |
| `node tests/browser/exchanges.cjs` | 9 passed, 0 failed, 0 skipped |
| `node tests/browser/regeneration.cjs` | 12 passed, 0 failed, 0 skipped |
| `node tests/browser/smoke.cjs` | 7 passed, 0 failed, 0 skipped |
| `node tests/browser/walkthrough.cjs` | 41 passed, 0 failed, 0 skipped |

The **168 browser scenarios** check uncaught page errors. Python compilation,
related JavaScript syntax and added-line whitespace checks passed. New assertions
cover stateless/owned requests, CSRF, strict payloads, UTF-16 boundaries, bounded
fallback/no-retry errors, exact Undo, draft ABA edits, duplicate clicks, normal
Send during rewriting, navigation, model/edit changes, invalid/timeout responses,
plain-text output, suggestion independence, tour blocking/idle observer settling,
and seven themes at 320–390px. Rendered desktop, rewritten-draft and mobile
Stealth/Light dropdown screenshots were visually reviewed.

Diagnostics caught a real desktop centering regression from an extra action row;
wide screens now share the existing footer row, and the unchanged centering
assertion passes. Two keyboard fixtures were synchronized with existing behavior:
wait for the two-frame load alignment before artificially stretching a message,
and wait for asynchronous contenteditable text insertion before asserting its
unchanged exact value. No production shortcut, scroll or draft logic was changed
for those checks. Initial synthetic fixture/expectation errors were corrected;
no assertions or protections were removed to obtain the final passing results.
