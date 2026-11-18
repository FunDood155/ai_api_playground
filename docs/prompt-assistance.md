# Prompt assistance: Improve Prompt and Suggestions

These composition tools work in New Chat and owned saved conversations. They do
not send a message, change history, or replace the existing New Chat starter cards.

**Improve Prompt** uses one highest-priority eligible text model and its selected TARVX/personal credential, which can use that source’s quota. It does not use the chat fallback chain. See [key routing](user-api-keys.md). It replaces an unchanged draft immediately
when a successful rewrite arrives. A compact **Undo (N)** control restores the
previous exact draft, including whitespace, and can be pressed repeatedly through
successive suggestion additions and successful rewrites back to the starting draft.
The history exists only in the current page; it is not browser Ctrl+Z, persistent
history, or a separate draft store. Manual typing, pasting or external replacement
clears the older chain, so editing back to identical text cannot revive stale Undo.
A later assistance action starts a fresh chain from the newer draft.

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
appended twice. Undo restores each complete original snapshot in reverse order;
Added indicators update after each restoration. User-edited snippets are never
removed by substring replacement. After manual edits, use the normal editor to
change or remove text. The menu supports keyboard navigation, Escape, outside-click
dismissal and touch.

The same compact composer is used in empty, populated and newly transitioned chats:
textarea first, compact controls footer, model information hidden until explicitly
opened, and one shared Undo beside Suggestions. Routine feedback clears shortly after the action. Progress and warnings stay visible. Recipient details include the full policy disclosures, with a compact indicator in the summary when applicable. Controls wrap at narrow widths. Only an
empty chat uses the page-centering grid; populated timeline position, page width
and existing scroll/navigation behavior are retained. There is one composer and
one set of controls, with DOM/keyboard order preserved across the first send.

## Draft and request safety

Both tools use ordinary textarea `input` events, so existing per-account,
per-conversation draft storage remains authoritative. Refresh and conversation
switching preserve the adjusted draft but discard temporary Undo state.

History is bounded at **32 successful text changes**. At that limit, further
assistance actions pause with an explanation; old snapshots are not evicted, so
the starting draft remains recoverable. Undo frees a slot. An explicit manual edit
starts a fresh chain. Failed, canceled, invalid and timed-out rewrites add no step
and retain compatible previous history. Identical/no-op rewrite output adds no step.
Undo followed by a new assistance action creates a new branch from the restored
text; discarded later changes are not replayed. History clears on ordinary Send,
conversation/context changes, navigation/reload, logout and active recovery/edit
operations, while the existing app still owns draft persistence.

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
promise that the provider stopped or that quota was refunded**. The latest draft stays
intact, feedback explains uncertainty, and no request is automatically replayed.
Only an explicit later Improve Prompt action starts another request. Invalid,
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

The selected chat configuration is validated without saving it. Rewriting uses
one highest-priority eligible model with its selected credential, one request,
a 15-second timeout and an 8,192-token output cap. It does not traverse the chat
fallback chain or replace a failed personal key with TARVX's key. Network, quota,
invalid candidate and uncertain outcomes leave the exact draft/Undo state intact.

There are no conversation/message/version writes, title generation or invented
usage/cost statistics for this endpoint. Settings reads select only this owner’s
credential source. The key-management migration is separate from rewriting. No
history, memory or Dropbox text is sent and no provider bodies or keys are logged.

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
Undo repeatedly to the starting draft; verify failed rewrites retain earlier steps,
manual edits clear stale steps, and refresh/draft switching and normal Send remain safe. Spot-check
Stealth/Light, 320–390px layouts, keyboard dismissal and tour composer safeguards.

### Original Group B implementation verification (historical)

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

## Composer consistency and multi-step Undo refinement

The compact control styles are shared under the existing prompt form, including
theme-specific precedence. Empty-state page-centering rules are unchanged and
remain empty-state-only. The textarea is first for all chats and stays first when
the first send removes the greeting. No second composer or markup was introduced.

The old single snapshot was replaced by the 32-step, in-page LIFO chain described
above. Only successful text changes push snapshots; all original cancellation,
draft-revision and quota protections remain. Compatible history survives failed
rewrites and model-change cancellation, and manual edits or unsafe lifecycle
transitions clear it. The unchanged backend makes no additional request or write
on Undo.

| Check | Final result |
| --- | --- |
| `python tools/run_tests.py` | 273 passed, 0 failed |
| Prompt-assistance browser suite | 42 passed, 0 failed, 0 skipped |
| New Chat browser suite | 36 passed, 0 failed, 0 skipped |
| Keyboard shortcuts browser suite | 11 passed, 0 failed, 0 skipped |
| Walkthrough browser suite | 41 passed, 0 failed, 0 skipped |
| Exchange-edit browser suite | 9 passed, 0 failed, 0 skipped |
| Regeneration browser suite | 12 passed, 0 failed, 0 skipped |
| Smoke browser suite | 7 passed, 0 failed, 0 skipped |
| Personalization browser suite | 25 passed, 0 failed, 0 skipped |

All **183 browser scenarios** passed with no uncaught page errors. JavaScript
syntax and added-line whitespace checks passed. New checks compare compact
controls and keyboard order before/after first send and saved-chat refresh, in
Stealth and Light at 1366/320/375/390px, without applying page centering to populated
chats. Rendered New Chat/populated comparisons were visually reviewed. Expanded
model information, fallback controls, suggestions, normal Send and Shift+Enter
remain covered.

Undo coverage includes mixed suggestion/rewrite chains, exact whitespace, Added
indicators, Undo followed by another action, 32-step bounds without eviction,
no-op rewrites, network/HTML/JSON/quota/timeout failures, model-change cancellation,
manual-edit ABA invalidation, refresh/navigation, recovery, normal Send and logout.

Initial runs exposed the old tests' expected stacked composer; those assertions
were updated to the newly approved shared layout while retaining draft/recovery
checks. A Stealth theme specificity issue was corrected in the shared component
scope. A keyboard regression trace showed native dialog-close focus restoration
interrupting synthetic typing after `gn`. The test now waits for launcher focus
restoration before focusing its editor, preserving the exact `gn?` assertion; no
production shortcut behavior was changed.

These checks use synthetic services and existing pinned harness assets. No new
repository dependencies, database schema or backend/model policy changes were
needed. Local Chrome and live Gemini/Supabase acceptance remain with the user.
