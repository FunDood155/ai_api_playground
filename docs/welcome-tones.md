# Custom welcome messages and AI response tones

Custom Feature 6 adds Dashboard → Profile → Personalization. Its compact panel
follows the user's proposed layout with individual message rows, pencil/trash
controls, one add/edit field with an inset action, automatic saving, a tone
selector, one collapsed Preview and one bottom-left Restore defaults action.
Existing seven-theme colors are retained. The outer panel is rounded, long text
wraps beside fixed row actions, and a 30-message list stays in a bounded scroller.

## Immediate saving and confirmations

Add validates and immediately saves the complete new list. Pencil loads a row
into the shared editor; Save changes commits it. Cancel editing or Escape returns
to Add mode. Switching rows asks before replacing unsaved editor text. Trash
confirms the particular message before immediately saving its removal. Rows only
change after a confirmed response. Unique message text and a list revision check
prevent detached/stale row controls from acting on a different row.

The tone selector saves on change. Tone saves preserve the welcome editor and
list; list saves preserve tone. A small reserved status area shows Saving… then
Saved, which clears after about 2.8 seconds. Initial load shows no success notice.
Preview is local and uses a fixed example, with no Gemini request.

Restore defaults confirms removal of all custom welcome messages and setting
Balanced. Its single `restore_defaults` action updates both account columns in
one database update. It does not change other account preferences, messages or
composer drafts. Unsaved welcome-editor text is retained if a reset/removal ends
its editing context. Old `greetings`, `tone`, `restore_greetings` and
`restore_tone` API actions remain supported for compatibility.

## Failures and serialization

Writes and confirmations disable conflicting actions. One request runs at a time;
rapid changes cannot dispatch a later write while another save is outstanding.
Each successful response establishes the new confirmed list/tone. A rejected
request retains editor text and the previous confirmed rows/tone for correction.

Network errors, an eight-second timeout, server failures, malformed success
responses and unconfirmed reset replies are treated as uncertain. Further writes
are blocked until reload; no mutation is replayed automatically. The welcome
editor stays read-only/selectable so its text can be copied. An explicit Reload
Profile action accompanies persistent guidance. Browser navigation warns when
editor text is unsaved or a request remains active. Users may cancel navigation
and copy their text before proceeding. Successful Add/Edit clears only the text
that the server confirmed saved. Existing last-write-wins behavior across
independent devices/tabs remains; this refinement introduces no schema/version
protocol for cross-device editing.

The endpoint requires login, CSRF and session-owner ID scoping, accepts only the
expected action fields and returns private/no-store responses. Error handling
never logs greeting content or credentials. Missing personalization columns keep
only these controls disabled with the existing migration notice; other Profile
settings remain available.

## Welcome and provider behavior

Accounts may save 0–30 unique trimmed strings, each 1–100 Unicode code points.
Controls, surrogates, invisible-only strings and canonical Unicode duplicates
are rejected server-side; requests are limited to 32 KiB. Strings render through
escaping/textContent and never enter provider instructions, messages, titles,
exports or analytics.

An empty list uses `What can I help you with?`. One entry stays fixed; multiple
entries use an account/tab-scoped shuffled cycle without replacement or immediate
cycle-boundary repeats. Intentional empty New Chat advances the selection, while
refresh, drafts and uncertain recovery preserve it. Changed saved lists invalidate
the queue on the next page load. Independent tabs/devices have separate cycles;
denied browser storage degrades to the first valid saved greeting/default.

Balanced, Friendly, Professional and Concise remain the four presets. Balanced
adds no tone config. Other choices use fixed code-controlled Gemini system
instructions that defer to explicit user length/format/detail/language requests,
accuracy and safety. The authenticated account tone is captured per generation
and shared across fallback attempts. Normal sends, confirmed-failure Retry,
regeneration and edit/revision flows use that snapshot. Existing messages and
in-flight requests retain their previous behavior. This UI refinement makes no
provider, fallback, token tracking or history changes.

## Migration

No new migration or dependency is introduced. The original
`migrations/20261113174650_welcome_tones.sql` is still the prerequisite.
**Work has not applied it or verified its live application.** Review and apply it
manually in the intended Supabase project when approved. A file in GitHub does
not establish hosted schema state. Feature 11 is independent and is not included
in this branch/refinement.

## Local acceptance

1. Compare the actual desktop TARVX panel with the supplied proposed-layout image.
   Check the rows/icons, inset Add/Save changes, concise tone description,
   collapsed Preview, bottom-left Restore defaults and mobile wrapping.
2. Add, reload/revisit, edit and delete several greetings. Cancel editing/deletion,
   check immediate persistence, and try blanks, canonical Unicode duplicates,
   100/101 characters and a 31st entry. Verify HTML-looking strings remain text.
3. Change tone, confirm reload persistence, and verify future responses in older
   chats. Check an in-flight request retains its captured tone and old answers
   stay unchanged. Exercise normal send, fallback, Retry, regeneration and edit.
4. Cancel then confirm Restore defaults. Verify both settings reset together while
   theme/model preferences, conversations and composer drafts remain intact.
5. Interrupt a save/reset response, verify retained text and truthful guidance,
   copy unsaved text before reload, and inspect actual saved values before retrying.
6. Check New Chat rotation/draft stability, starter prompts, profile settings and
   narrow layouts in your other themes. Missing migration must leave old features
   usable while the new controls remain disabled.

Automated execution results for this refinement follow below. They use synthetic
accounts and provider/database fixtures. Local Chrome, live Gemini adherence and
hosted Supabase behavior remain for user acceptance.

### Executed refinement verification

| Command | Actual result |
| --- | --- |
| `python tools/run_tests.py` | 246 passed, 0 failed |
| `node tests/browser/personalization.cjs` | 25 passed, 0 failed, 0 skipped |
| `node tests/browser/new_chat.cjs` | 36 passed, 0 failed, 0 skipped |
| `node tests/browser/regeneration.cjs` | 12 passed, 0 failed, 0 skipped |
| `node tests/browser/exchanges.cjs` | 9 passed, 0 failed, 0 skipped |
| `node tests/browser/smoke.cjs` | 7 passed, 0 failed, 0 skipped |
| `node tests/browser/dashboard_loading.cjs` | 18 passed, 0 failed, 0 skipped |
| `node tests/browser/sidebar.cjs` | 14 passed, 0 failed, 0 skipped |

All **121 browser scenarios** passed with no uncaught page JavaScript errors.
The focused suite covers immediate add/edit/delete, confirmations, atomic reset,
canonical Unicode/length/count limits, HTML-like text, row identity, held/rapid
writes, rejected/unknown/lost committed responses, timeout, auth/CSRF errors,
feedback expiry, preserved editor text, all seven mobile themes and the existing
welcome rotation/draft/recovery behaviors. Existing provider-path mocks remained
in the full Python suite. Compilation, syntax and added-line whitespace checks
passed.

Tests reused the existing temporary headless Chromium and pinned Markdown/
sanitizer runtime through existing harness options. No repository dependency
changed. The user's proposed-layout reference was visually inspected, then
compared with actual desktop TARVX and 320px panel captures. The minimalist
hierarchy is retained using existing theme colors, compact action hit areas,
subtle row dividers and an inset action. Preview remains collapsed by default.
Actual local Chrome appearance is pending the user's review.

An early diagnostic browser assertion read the editor before the confirmation
close event resolved. It now waits for the actual selected value; no production
confirmation or persistence guard was bypassed.
