# TARVX — MODEL_01: Global Model Selection and Fallback Redesign

**Status:** One complete combined implementation authorized ONLY when user forwards the accompanying Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing branch:** feature/ui_fine_tuning
**Inspected branch HEAD:** 812d7c25e40ba4107b3a206238c0d457019e4596 — lifetime range added to admin panel
**EXACT implementation commit message:** `fallback feature redesigning`
**Work cadence:** ONE Work handoff, ONE focused implementation cycle/commit/push, then Main Chat review, user manual SQL step and local app feedback. Do NOT split into sequential MODEL_01/02/03 handoffs. You can plan/test internally as needed.

## 1. Approved requirements / end behavior

- Keep the nine existing allowlisted text models and the current immutable `AUTO_BACKUP_ORDER` in `model_fallback.py`. Do not choose or substitute new models; existing model catalog availability/quota is not guaranteed.
- Remove the composer-expanding Fallback panel/button and place **Models & Fallback** inside the EXISTING right Tools drawer `#tools-sidebar` (NOT a new sidebar; leave the separate Memory/Dropbox workspace drawer intact). Keep the compact primary model dropdown visible in composer; changing its selection saves the user's GLOBAL primary model, not a conversation override.
- Store and use ONE account-wide authoritative configuration for FUTURE text chat sends, across new, existing, archived, pinned, recent and project conversations, including multiple tabs/devices. Preserve historic messages, per-conversation settings rows, versions and actual responder metadata without modifying past content. No mass conversation rewrites.
- Modes: **Automatic** (default, current static eligible priority), **Custom** (explicit priority list), **Off** (ONLY selected primary model for ordinary chat responses; no fallback).
- Maximum **total sequential model attempts INCLUDING primary**: exactly user-selectable **3** (default) or **6**. No nine-attempt option. Automatic fills 2 or 5 slots after primary from currently eligible order. Custom allows 1..2 or 1..5 distinct explicit backups; fewer allowed. Off always exactly one regardless of max setting. Every additional model is an attempt, not a simultaneous race.
- Keep conservative retry/no-duplicate/security protections. Show the actual ordered eligible recipients, provider key-source labels, quota/data policy disclosure; users can review and save globally. No secret silent model switching.
- User will inspect the real app UI and provide final approval or requested refinements. Offline tests are not proof of real provider availability.

## 2. Verified baseline and database evidence

GitHub code inspected (re-read latest before changes):
- `model_fallback.py`: 9 model IDs, stable `AUTO_BACKUP_ORDER`, `MAX_MODEL_ATTEMPTS=3`, `normalize_backup_models`, `resolve_model_attempts`, `run_model_fallback`, conservative 404/429/5xx handling; ambiguous/unsafe/no-text must stop.
- `app.py`: normal GET/POST lets `conversations.model_id/fallback_mode/fallback_models` override account defaults; existing per-conversation POST model/fallback routes; owner checks, CSRF, key snapshot, consent and pending/unknown recovery.
- `dashboard_profile.py`, `templates/dashboard.html`: account fields `users.default_model_id/default_fallback_mode/default_fallback_models` currently "new chats only"; profile Save is a second edit path.
- `templates/index.html`, `static/chat_page.js`: composer dropdown + expanding fallback, hardcoded two backup fields, dirty state, endpoint saves, provider review and display. `static/prompt_automation.js` owns right Tools/Auto Repeat. `static/workspaces.js::recipientOrder` currently slices Automatic to TWO; one-send file grant checks route/owner.
- `response_regeneration.py`: Gemini-only regenerated replies and Save & Resend use per-conversation model fields. Prompt edits, message versioning and cancellation require safety checks. `user_api_keys.py` owns account-specific eligible provider/key routing and version/consent.
- `docs/model-fallback.md`, `docs/user-api-keys.md`, Help/keyboard/walkthrough describe 3-attempt and per-conversation settings.
- **Live Supabase schema inspected READ ONLY:** `public.users` has `default_model_id`, `default_fallback_mode`, `default_fallback_models` and no max-attempts/revision columns. `public.conversations` retains model/mode/backups fields. The migration files are manual SQL instructions, not automatically applied.
- Latest unrelated branch commit touches ADMIN_03 files only. Do not alter the Admin Panel in this task.

## 3. Global persistence, ownership and multi-tab safety (Acceptance A)

- Use `users` account preferences as the **only authoritative future routing state**: primary model, mode, Custom ordered backup list, NEW maximum total attempt count (3/6).
- Add exactly one forward-only additive SQL migration in `migrations/*global_fallback*.sql`, defining (names may be adapted consistently) `users.default_fallback_max_attempts SMALLINT NOT NULL DEFAULT 3 CHECK (3,6)` and `users.model_routing_revision BIGINT NOT NULL DEFAULT 1 CHECK (>0)` to enable safe optimistic concurrency. Keep legacy conversations and defaults intact. Never rewrite old migrations, delete data, relax RLS/grants or change other tables unnecessarily.
- **AUTHOR/COMMIT migration only. NEVER EXECUTE it** in Work or through Supabase. User must separately authorize running it manually in the SQL Editor after implementation review. Document migration path, order, read-only verification SQL and pre-install blocked/unavailable behavior. Until installed, new model-setting paths must fail closed clearly instead of silently reverting to unsafe per-conversation behavior; unrelated features should remain usable where practical.
- Add narrow authenticated GET/POST global settings interface (or reuse an existing appropriate account route) with CSRF and full server-side user ownership. Read authenticated user ID from session, NEVER from form/query. Validate all submitted fields atomically, exact allowlisted IDs/types, no duplicates or primary in backups, eligible providers and max count. No new dependency.
- Save all four fields plus incremented routing revision in ONE conditional `users` update using expected revision. Reject stale concurrent writes with HTTP 409 and instruction to reload/review; do not accidentally overwrite another tab's preference. On ambiguous acknowledgement, do not claim save/retry blindly; recover through a safe authoritative read. Server always recomputes effective plan rather than trusting client list.
- Composer primary switch uses same account update/CAS and correct review safeguards. If new primary collides with Custom backups, requires review; do NOT silently remove/backfill choices.
- Dashboard Profile preferences must read/save the SAME authoritative global state through shared validation/versioning, or display a clear link to the Tools settings (do not leave a contradictory "new chats only" write path). Keep unrelated profile/security functionality untouched.
- At the start of EVERY ordinary send, verify current saved model routing revision and current provider/key revision against the UI-submitted snapshot BEFORE model dispatch or new chat/message creation; stale tab fails safely, retains typed draft. Once accepted, request follows validated snapshot; changes during an in-flight request must not change recipients or cause replays, and subsequent backup must stop if snapshot/key changes make routing unsafe.
- Future sends on all conversations use global config rather than `conversations` model fields. Older conversation values persist as historical metadata only. Existing per-chat model/fallback POST endpoints must not restore overrides: reject deprecated write shapes safely or delegate through same guarded global CAS with tests (prefer clear 409 stale-client guidance). No untrusted request `model_id` or `backup_models` may override account route on send.
- No cross-user access. No .env reads/writes, credential logging, password access or SQL execution.

## 4. 3/6 attempt engine and safety rules (Acceptance B)

- Preserve `MODEL_CATALOG` nine supported IDs and exact `AUTO_BACKUP_ORDER`. Retain default maximum 3 for backward-compatible helper invocations where needed. Validate max attempts as *exact* integer 3 or 6, not bool/string or arbitrary number.
- Automatic: primary first even if not first in static order; then up to 2/5 eligible distinct ranked backups, omit primary. Disabled/ineligible automatic backups are skipped. Unavailable primary causes clear error/review, never automatic substitution.
- Custom: 1..(max-1) ordered eligible distinct backups, no primary duplication. Saved unavailable model remains visible but is NOT silently replaced/pruned; require explicit review before sending.
- Off: route is exactly `[primary]` and dispatch no alternate model for any error. Stored Custom list/max preference may be retained but inactive when Off.
- Six calls are a HARD CAP and are sequential; stop after first success. Only known safe 404,429,500,502,503,504 may advance **where provider adapter policy also confirms safety**. No fallback for 400/401/403/422, permission denial, ambiguous timeout/network/SDK errors, missing/no-text, safety refusals, user cancellation, unconfirmed save/persistence, or other unsafe/unknown outcomes. No SDK transport retries, no external OpenRouter fallback, no duplicate prompt saves.
- Every attempt uses same owned effective history/memory with correct provider context; no cross-account information, no second independent prompt creation, no covert model substitution. Correctly persist actual model, ordered attempt metadata/tokens, and prefer stable message version semantics. Handle bounded 6-attempt latency and UI pending/timeout/recovery without duplicate sends or false "failed" messages.
- Provider-specific auxiliary AI tasks (AI title, Make Good Prompt, voice STT/TTS) retain explicitly documented independent policies; these are NOT covert fallbacks for ordinary chat sends.

## 5. Existing right Tools drawer + composer UI (Acceptance C)

- Place clearly labeled **Models & Fallback** `<details>` or equivalent in existing `#tools-sidebar`, preserving other Tools sections (Quick Prompts, Auto Repeat, exports, keyboard guide), right drawer opening/closing, responsive layout, focus trap, Escape, mobile overlay, theme and Memory/Dropbox drawer behavior.
- Remove Fallback settings toggle/large panel from composer. Keep ONE primary `#model-selector` and its details visible/functional; make it global. Keep composer compact and stable during Tools interactions.
- Inside drawer show primary model, Automatic/Custom/Off selector, attempt limit 3 or 6 clearly labeled **total including primary**, ordered custom model dropdown/list allowing up to 2 or 5 distinct eligible backups, actual effective recipient preview with provider + current key source, cross-provider privacy and possible quota/latency warning, explicit Save global settings button and clear unsaved/saving/saved/error state. Use existing CSS/theme tokens; no framework or drag-drop dependency.
- Support keyboard-accessible priority ordering via numbered slots and/or move buttons. Changing 6→3 with >2 saved backups MUST block/require user to review rather than truncate silently. Custom 1..5 backups with limit6, not exactly five. Auto may yield fewer attempts when fewer eligible.
- Explicit Save; drafts never lost. If panel has unsaved edits, quick primary changes must not silently overwrite them. Fail closed on stale or unreviewed plan; provide actionable message and keep Send protected.
- `Alt+R` should open Tools→Models & Fallback and focus its controls. Update shortcut guide, About and walkthrough wording minimally. Seven themes and 320/390px, desktop 1366/1648px; no underlying composer/sidebar reflow or unexpected scrolling.
- Preserve provider availability check, but do not falsely claim quota is checked. Show Off as one recipient even when 6 configured.

## 6. Exact cross-provider consent and Dropbox one-send protection (Acceptance D)

- Audit every recipient-order consumer: `app.py`, `user_api_keys.py`, `static/chat_page.js`, `static/workspaces.js::recipientOrder`, `static/prompt_automation.js`, regeneration/edit routes and consent-related helpers. Replace hardcoded two backup/three attempt assumptions comprehensively; server and UI must agree on exact plan.
- Disclose cross-provider forwarding and policies, particularly OpenRouter; show app vs personal key source. Review acknowledgements must correspond to exact ordered models, key-settings revision, global routing revision, and relevant request context. Changing keys/global order invalidates stale acknowledgements before send.
- Preserve one-send file grant binding to owner, conversation/project, file, exact prompt, full recipient order up to SIX, key revision and global revision. If a new global plan changes any recipient, old consent cannot authorize that send; require fresh consent. No automatic private file sharing or secret leakage.
- Preserve provider eligibility, current key-source selection, per-provider quota policy, user ownership, per-request CSRF, uncertainty and idempotency controls. A failed personal key cannot secretly reroute that provider via app key.

## 7. Regeneration, edits, automation and backward compatibility (Acceptance E)

- Audit `response_regeneration.py`, prompt-edit/Save & Resend flows, regeneration version selection, cancellations, retry, Auto Repeat and model availability for old per-conversation preferences, dynamic plan size and stale settings. Preserve historic messages and all existing ownership checks.
- Regeneration/Save & Resend remain Gemini-only **unless separately approved**. If global Off selects Groq/OpenRouter, never silently call Gemini: show existing Gemini-only limitation and block unsupported action. If global config is compatible with Gemini-only operations, preserve explicit allowed subset and safeguards; never secretly route to disallowed providers. Do not enlarge this into cross-provider regeneration.
- Normal chat sends, Retry and supported edit actions use the current authoritative account route, not stale conversation settings. Unknown outcome cannot be replayed.
- Auto Repeat and prompt automation must honor the global route and freeze/stop/review on key/route change, preserving their existing one-send permissions, 15-step cap, safe retry-once, draft, lock, and unknown-result protections. The 6-attempt option must not spawn multiple simultaneous generations.
- Preserve model-selection fallback compatibility with Projects, Chat/Project Memory, Dropbox, pinned/archive, message history navigation, downloads, titles, dashboard, user keys and Voice Input without unrelated redesign.

## 8. Strict scope / files (Acceptance F)

Authorized expected files only as genuinely necessary for this one broad but cohesive feature:
- Backend: `model_fallback.py`, `app.py`, `dashboard_profile.py`, `user_api_keys.py`, `response_regeneration.py`, and a small dedicated global-routing helper only if justified.
- Templates/JS/CSS: `templates/index.html`, model-preference part of `templates/dashboard.html`, `static/chat_page.js`, `static/prompt_automation.js`, `static/workspaces.js`, `static/keyboard_shortcuts.js`, relevant existing `static/style.css`/`static/prompt_automation.css`, and narrowly affected Help/walkthrough references. Do NOT redesign unrelated Tools or Memory panel controls.
- Migration: ONE NEW `migrations/*global_fallback*.sql` only, additive and UNAPPLIED. No edits to old migrations, Supabase permissions or unrelated schema.
- Tests: existing `tests/test_model_fallback.py`, `tests/test_mixed_fallback.py`, `tests/test_user_api_keys.py`, `tests/test_dashboard.py`, `tests/test_response_regeneration.py`, `tests/test_exchange_edits.py`, `tests/test_workspaces.py`, and relevant `tests/browser/mixed_fallback.cjs`, `user_api_keys.cjs`, `workspaces.cjs`, `keyboard_shortcuts.cjs`, `new_chat.cjs`, `prompt_automation.cjs`; focused new global-config test(s) allowed. Fixtures only directly needed for the new columns.
- Docs: `docs/model-fallback.md`, `docs/user-api-keys.md`, and directly affected user-help / migration installation references. Keep status accurate and model identity/consent transparent.

Do NOT modify unrelated Admin Panel, main branch, files outside feature needs, dependency/framework stack, auth semantics, project deletion, SQL security rules or other features. If a necessary change requires destructive migration, new privileges/RLS grants, provider features beyond current allowlist or dependencies, STOP and report before expanding.

## 9. Required tests and implementation acceptance

T1. 9 IDs/static ranking intact; all primary models; automatic and Custom with limit 3/6, Off one, disabled/missing eligible options, order, duplicates, invalid types, 6→3 reduction validation, no 9.
T2. Every allowed fallback failure vs unsafe stop, all-six-error maximum, mid-chain success, exact responder/attempt metadata, no accidental extra HTTP retries or duplicate pending/completion.
T3. Authenticated owner-only atomic account saves, stale routing revision 409, two-tab conflicts and race; profile vs Tools vs composer use identical global source; past per-conversation settings ignored on new sends yet retained; account 1/2 isolated; browser refresh and switching chats.
T4. Migration absent gracefully blocks new routing; synthetic installed schema default3/CAS, no change to historical rows or passwords; live migration NOT RUN.
T5. Consent: exact 3/6 recipients/key sources, reviewed order revision, private one-send Dropbox grant invalidated on routing changes, no cross-account/file leakage, provider key exceptions.
T6. Regeneration/edit/Save & Resend/Auto Repeat, unknown result and cancellation safeguards; Off non-Gemini never silently calls Gemini; no chat Send with stale route; no draft loss; normal Dashboard/Profile/key settings unaffected.
T7. UI Tools drawer, Alt+R/Escape/focus, six slots and 3 slots, bad order/eligibility handling, global quick primary selection, responsive all seven themes; no composer expansion or secondary drawer break.
T8. Browser tests + directly related Python regression suites; if Chrome/Playwright unavailable say NOT RUN, not PASS. Synthetic fixture tests ≠ provider quota/live integration/visual approval. JS syntax checks, source review, and a clear user local test plan.

Suggested targeted tests:
`python -m unittest discover -s tests -p "test_model_fallback.py"`
`python -m unittest discover -s tests -p "test_mixed_fallback.py"`
`python -m unittest discover -s tests -p "test_user_api_keys.py"`
`python -m unittest discover -s tests -p "test_response_regeneration.py"`
`python -m unittest discover -s tests -p "test_workspaces.py"`
`node --check static/chat_page.js`; `node tests/browser/mixed_fallback.cjs`; `node tests/browser/workspaces.cjs`; `node tests/browser/keyboard_shortcuts.cjs`; `node tests/browser/prompt_automation.cjs` when available. Add focused cross-tab, migration, page-access regressions. No live Supabase operations or provider requests in Work.

## 10. Work permissions and completion report

Work may start ONLY after receipt of explicit user Work prompt. Allowed: inspect latest branch, implement ENTIRE above combined scope on `feature/ui_fine_tuning`, author UNAPPLIED migration, run offline tests, update direct docs, commit **EXACT MESSAGE `fallback feature redesigning`**, push ONLY to `feature/ui_fine_tuning`.

Not allowed: create/delete branches, modify main, merge, force-push, reset/rebase history, run migrations, make live Supabase changes, reveal/commit secrets, make broad unrelated changes, or claim live verification.

Return one completion report listing original/final Git SHA, each changed path/reason, Acceptance A–F results and T1–T8 outcomes, commands and PASS/FAIL/NOT RUN, migration filename/explicit unapplied status, known compatibility/security limitations, push confirmation and brief Main Chat/local test steps. Stop after this one Work task; real local UI approval and any follow-up refinement belong to user/Main Chat.
