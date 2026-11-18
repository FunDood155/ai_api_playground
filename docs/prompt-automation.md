# Tools: Quick Prompts and browser Auto Repeat

Tools is a separate right sidebar, launched from the top-right chat header. Its
four independent sections (Quick Prompts, Auto Repeat, Export Conversation and
Keyboard Shortcuts) start collapsed whenever the panel is newly opened. Multiple
sections may remain expanded without resetting forms. Alt+X and Alt+/ open the
matching section. Export requires a saved conversation; new chats show guidance.
The launcher stays available independently of Conversations. At 1200px and wider, opening it reserves
300px on the right; below that it is a dismissible overlay with focus containment,
ESC/backdrop dismissal and inert background content. Mobile Conversations closes
before Tools opens. Existing composer controls stay in place. Prompt navigation
suspends while Tools is open and resumes when closed. All seven theme variables
are reused; the new styles do not redefine existing components.

## Saved configuration and migration

Review and manually apply
`migrations/20261114103140_user_prompt_automation.sql` in the intended Supabase
project before accepting the feature. **Work has not executed it.** It adds one
non-null JSONB `conversations.prompt_tools` column with empty Quick Prompts and
an empty Auto Repeat prompt, count 1, retry off. A shape/count constraint is
additive. No table, grant, policy, trigger, privileged function or worker is added;
existing conversation security remains unchanged. Flask sessions use integer user
IDs, rather than Supabase Auth JWTs. Configuration has no new browser database
access and no Supabase key is exposed.

`GET` and CSRF-protected `POST /conversation/<id>/tools` both require an
authenticated session and filter by conversation ID **and owner ID**. Reads and
updates fail closed for foreign/missing conversations. POST accepts only:

```json
{"quick_prompts":[{"label":"A","prompt":"Option A"}],"auto_repeat":{"prompt":"Next","count":3,"retry_once":false}}
```

Flask validates exact keys/types, zero to five Quick Prompts, nonblank labels up
to 40 Unicode characters, nonblank messages up to 32,000 UTF-16 units, count
1–15 (not a boolean), a boolean retry option, and control characters. An empty
Auto Repeat prompt is allowed for unconfigured conversations; Start is disabled.
Settings requests are also capped at 256 KiB. No settings are stored solely in local/session storage. Missing migration or
unavailable settings produces a setup/reload message and disables Tools actions;
the ordinary chat does not depend on loading this new column.

On New Chat, Save stages configuration in this page's memory only. Quick sends
and idle Start are disabled until a real conversation exists. Start may arm while
the first manual request is running. Only that request's explicitly confirmed
saved result binds the staged configuration to its newly established conversation
ID, and configuration saving must succeed before the first automated send. Failure
or an unknown original outcome stops an armed run. Refreshing before binding
loses staged settings; there is deliberately no durable New Chat queue.

## Manual Quick Prompts

Up to five entries have independent labels and message text, with Add/Edit/Delete
controls. Each click sends its saved text exactly once through the same guarded
`POST /` path as normal chat. It never replaces the textarea or clears its draft.
The untouched draft's prompt-assistance Undo chain is preserved. Existing model,
fallback, ownership, pending-operation and recovery checks remain authoritative.
Quick sends are disabled during a request, blocked recovery or Auto Repeat.

## Auto Repeat safety

There is one separate saved prompt/count/retry preference per conversation.
Start snapshots it and settings cannot change during a run. The quota notice
appears before Start. Each repetition may use provider quota and multiple model
attempts under the saved route. **How Auto Repeat works** expands the execution,
quota, retry and Stop disclosures. Progress shows confirmed saves against the
configured run count.

Idle Start sends step 1. Smart Start instead waits for the specific in-flight
**manual** request's verified completion, never Gemini prose, a DOM mutation or
spinner disappearance. `tarvxChat` shares the existing guarded submit function,
accepting external text without replacing the composer. Its completion signal is
published only after the normal server result handling. The server emits
`outcome: saved` only after its existing completion RPC succeeds. Neither normal
completion RPC selection nor model/fallback policy was changed.

Progress increments only for confirmed persisted replies. Each subsequent step
waits for the prior saved result and existing send-guard reconciliation (bounded
to ten seconds). Armed, Running, Retrying in 30s, Stopping, Stopped, Finished and
Error states are explicit. Manual/Quick sends, edit/delete/regenerate and model
changes cannot interleave while active, including retry countdowns. Copying,
reading, scrolling and editing an unsent draft remain available.

Optional retry defaults off. The new `auto_retry_safe` flag is emitted only after
failure cleanup confirms the saved user prompt is failed, completion was never
attempted, and **every** model attempt explicitly returned HTTP 503. A mixed
failure, quota 429, unavailable model 404, HTTP 500/502/504, auth/CSRF/validation
failure, no text, network/parse/timeout error, pending state or unknown persistence
never qualifies. `retry_allowed` alone never qualifies. There is at most one
retry of the same logical step after 30 seconds; retry failure ends the run.
The failed user row remains saved and visible. No normal Retry-button click or
draft replacement is used. Existing fallback can still try its configured models
within each attempt; that established policy is preserved.

Stop cancels future sends/countdowns immediately. An already dispatched request
may still finish and save; Stopping says this explicitly and a late saved reply
can increment completion once. Stop remains available in the sticky Tools header
and near the launcher when closed. Switching to Memory & Projects preserves
armed/running execution and moves the same status/Stop control into its header;
switching back restores the launcher control. Native sensitive dialogs continue
to obey the existing automation guards. A late manual reply cannot revive a stopped
armed sequence. Leaving, reload, logout and pagehide stop execution; browser Back
reloads a cached page instead of resuming it.

Web Locks provides conservative same-origin, same-account/conversation two-tab
coordination for the entire automated run. Start is unavailable without Web Locks;
Quick Prompts still work. Server pending-operation constraints remain authoritative.
This is **browser-only execution**, not cloud automation or a durable job. It is
not guaranteed through tab closure, sleep, network loss or background throttling,
and does not promise exactly-once behavior across devices. Only configuration
persists; a user must explicitly start another run after returning.

## Verification

Offline verification on 2026-11-14:

| Check | Passed |
| --- | ---: |
| Python suite (`python tools/run_tests.py`) | 281 |
| New Tools / Auto Repeat browser suite | 32 |
| Prompt navigation | 35 |
| New Chat / prompt assistance | 36 / 42 |
| Regeneration / exchanges | 12 / 9 |
| Walkthrough / personalization | 41 / 25 |
| Smoke / keyboard shortcuts / sidebar | 7 / 11 / 14 |

The browser total is 264 scenarios. JavaScript syntax and changed-line
whitespace/conflict-marker checks passed. Desktop and 320/390px Tools screenshots,
including the expanded Auto Repeat form, were visually reviewed. No new repository
dependencies were introduced. Early verification found and corrected the mobile
launcher/backdrop conflict, a version-counter test selector collision, and the
Undo distinction between external sends and ordinary recovery blocking.

Automated tests use synthetic accounts, fake Supabase/provider services and the
existing Playwright/Chromium harness. Run `python tools/run_tests.py` and
`node tests/browser/prompt_automation.cjs` with the same runtime prerequisites as
`tests/browser/smoke.cjs`. Existing New Chat, prompt-assistance, regeneration,
exchange, walkthrough, smoke, shortcuts, sidebar and prompt-navigation suites
are also relevant. The regeneration test now scopes its version counter to
`.regeneration-controls`, because prompt navigation has a separate counter.

The new suite covers real settings CRUD through the fake Flask service; fifteen
sequential replies; idle/armed Starts; failed/unknown originals; retry on/off,
30-second boundaries and a single retry; Stop during flight/countdown; config
snapshot and guards; exact draft/Undo preservation; New Chat binding and failed
configuration saving; two tabs; late completion; navigation/reload/logout; missing
migration; and desktop/320/390px Tools interactions in Stealth and Light. The
existing navigation/regeneration suites exercise all seven themes. Provider
outcome browser fixtures are synthetic and do not prove live persistence.

Local Chrome acceptance and live Supabase/Gemini verification remain with the
user **after manual migration**. Check actual settings persistence across refresh
and conversations/accounts; five MCQ labels; an unsent draft/Undo chain; Smart
Start during a real manual reply; Stop with a real request in flight; and dense
mobile content with both sidebars, composer, search and prompt navigation. Do not
approve a merge based solely on offline checks.
