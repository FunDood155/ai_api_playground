# TARVX — Final Refinement: Global Voice Input Preference & Minimal Settings UI

**Status:** User-approved Work handoff preparation. Application implementation is authorized ONLY once the user sends the accompanying Work prompt.
**Repository:** `FunDood155/ai_api_playground`
**Verified integration base:** `main` at `641bb635e75586393a5092a08e0a24750d0a91a3` (Phase 4 + Phase 5 merged; verified 20 November 2026). Check the remote heads before starting source work.
**Dedicated feature branch:** `feature/global_voice_input_preference` (created from merged `main` to hold this handoff; Work must reuse it).
**Exact implementation commit message:** `save voice input mode per account`
**Objective:** Replace the Voice Input model selector's **page-local** setting with a **server-persisted, per-account preference** and simplify its Settings tab. This is ONE final focused follow-up, not Phase 6 and not a global settings redesign.
**GitHub permissions after user supplies Work prompt:** Edit approved source and directly related tests/docs/migration SQL on the dedicated branch, commit with exact message and push only that branch. No merge or branch deletion. **Never execute migration SQL** without separate explicit user approval.

## 1. User report and approved behavior

The user opened **Settings → Voice Input** and saw:
- A mode selector with `Auto (recommended)`, `Fast — Whisper V3 Turbo`, `Accuracy — Whisper V3`.
- Repetitive descriptions, including "This choice applies to this page only" and a lengthy paragraph explaining recording, Stop/Cancel and quotas.
- They want the selection **global to their signed-in TARVX account**, including refreshes, conversation switching, re-logins and different browsers/devices.
- They want the tab **minimal**: the dropdown already communicates speed/accuracy. No long paragraph teaching voice input.

**Approved semantics:**
1. New users and existing users without a saved choice start with **Auto (recommended)**.
2. Changing the selected mode in Settings saves **to the authenticated user's account** and is reflected on later page loads, new conversations, sessions and devices after loading the current account state.
3. Allowed values are exactly `auto`, `fast`, `accuracy` (persist the **mode key**, NOT Groq model ID or a provider API key).
4. Show concise `Saving…` / `Saved` feedback **only after confirmed server behavior**; deterministic rejection restores the last confirmed selection. Unknown/timeout/unparseable outcomes must not be represented as saved, retried automatically or silently overwritten. Offer `Reload to verify` to reconcile with the account. Avoid new global alerts/toasts.
5. A preference change affects **future recordings only**. Existing `static/voice_input.js` currently snapshots `mode.value` into `run.mode` when recording begins; preserve that behavior. Keep the selector disabled and Settings unavailable while active recording/upload is in progress.
6. **No new fallback** for transcription. Current mapping remains `auto` and `fast` → `whisper-large-v3-turbo`, `accuracy` → `whisper-large-v3`. Do not suggest Auto discovers an available model or automatically falls back to Accuracy.
7. Save to the server; **do not use localStorage/sessionStorage/cookies as preference authority** and do not introduce a second separate browser settings system. User-owned account rows are the source of truth.

## 2. Minimal Voice Input Settings tab (user-approved)

Preserve **one** compact Settings dialog with existing Appearance and Personalization tabs exactly as they work now.

**Voice Input tab** should display only:
- Label **Transcription model**
- One clean full-width theme-aware select with the same three options and sensible native accessibility
- One **short muted helper line** beneath: **"Saved to your account. Applies to future recordings on all devices."** (only when preference persistence is available and confirmed; on pending/failed status, be honest)
- Discreet in-place save-status line where necessary, accessible through existing `role=status`, without stretching the dialog.

Remove both lengthy explanatory paragraphs shown in the user's screenshot and their obsolete `aria-describedby` references. The dropdown option labels are enough to distinguish Fast vs Accuracy; avoid copy that implies Auto performs dynamic fallback.

Maintain the seven themes, fixed stable modal sizing, keyboard tab behavior, native dialog focus/Close/Escape/outside-click safeguards, readable dark/light contrast, responsive widths and existing account-menu launcher. No new UI panel, Settings redesign, dashboard mirror control, microphone button or helper modal. Do not remove the important 60-second restriction from **other** already implemented voice UI accessibility/status/tooltip text or documentation; only remove redundant prose under the Settings selector.

### Example state copy (not all simultaneously)

- Normal persisted: `Saved to your account · Applies to future recordings`
- During save: `Saving…`
- Server-confirmed: `Saved`
- Rejected: `Could not save that choice. Previous setting restored.`
- Uncertain response: `Save not confirmed. Reload to verify before changing again.`
- Schema unavailable: `Account-wide voice setting unavailable until the database update is applied.`

Keep these states small and accurate. Preserve typed inputs on other tabs and the user's focus when switching sections.

## 3. Additive database migration — **FILE ONLY, NEVER APPLY**

Use existing manual migration conventions under `migrations/` (dated, documented SQL). Create **one new additive migration SQL file**, with an unambiguous unique timestamp/name chosen at implementation after checking current filenames:

- Add `public.users.voice_transcription_mode text NOT NULL DEFAULT 'auto'` using `ADD COLUMN IF NOT EXISTS`.
- Whitelist allowed values with an appropriately named `CHECK (voice_transcription_mode IN ('auto','fast','accuracy'))` constraint, idempotently avoiding duplicate constraint creation using the project's established DO/pg_constraint pattern.
- Preserve every existing user record, existing preference value, provider key, password and conversation; **no table reconstruction, backfill that rewrites unrelated fields, DROP, reset or destructive SQL**.
- Include a succinct SQL comment for the column explaining modes. Make the migration safe for existing users: the default should read `auto` once the migration is manually applied.
- Migration is **manual instruction only**. Flask startup must not execute it. **Work must not use Supabase SQL execution or apply any migration**. The user applies the file later, after Main Chat review and approval. Do not claim it has been applied because it exists in Git.
- Never request, display, log, stage or commit credentials, .env values, keys or account data.

**Graceful pre-migration behavior:** old users/accounts where `voice_transcription_mode` does not exist must still load Chat and use microphone with safe default `auto`. The UI must not imply account-wide saving works: disable persistent writes for this preference and show one compact unavailability hint. Existing Appearance, Personalization, voice recording and settings navigation remain functional. Do not return 500 or break the chat page merely because the migration was not yet applied. No non-existent-column update attempt.

## 4. Server state, security & endpoint

**Verified relevant current source:**
- `dashboard_profile.py`: `get_account(db, user_id)` uses `select('*')` and tolerates missing additive preference columns; `safe_preferences(account)` handles other existing preferences.
- `app.py`: home `render_template('index.html',...)` passes saved account preferences; POST `/dashboard/appearance` and `/dashboard/personalization` demonstrate user-scoped preference persistence and error handling.
- `personalization.py`: limited allowed tone values and readiness/fallback pattern; a small **separate voice mode helper** in a fitting module is preferable to incorrectly coupling mode to tone/greetings readiness.
- `voice_input.py`: `POST /audio/transcribe` independently checks authentication, CSRF and mode allowlist; keep that endpoint, request contract and provider execution unchanged.
- `groq_transcription.py`: `MODELS = {'auto':'whisper-large-v3-turbo','fast':'whisper-large-v3-turbo','accuracy':'whisper-large-v3'}`; reuse these exact allowed keys and mapping.

**Recommended minimal server design:**
1. Add a small validate/read helper for `voice_transcription_mode`. Only `auto`, `fast`, `accuracy` valid; invalid, null, missing/legacy values return safe default `auto`. Do not derive or expose personal audio API capabilities from it.
2. Pass a **safely escaped, nonsecret** initial mode and readiness flag to the existing `settings-config` JSON in `templates/index.html`. Use Jinja `tojson` just as existing config does; never put secrets or account IDs into this new field.
3. Implement one narrow authenticated JSON **POST** route to update the current user's `voice_transcription_mode`, e.g. `/settings/voice-input` (choose consistent route name after reading existing app). Require a valid session and the same CSRF guard as other sensitive writes, small content-length bound, JSON object with exactly one allowed `mode` key, and server whitelist validation. Do not accept arbitrary account ID, provider model, user scope, column name or unknown fields. Reuse current app CSRF mechanisms rather than bypass them.
4. Before updating, verify the account row exists and new column is present. Return an explicit unsupported-state response (`409` or equivalent) if migration absent. Use `supabase.table('users').update({'voice_transcription_mode':mode}).eq('id',session['user_id'])`; verify the updated row and field matched exactly one intended user; treat missing/ambiguous confirmation as unknown, never fabricate success. No cross-user reads/writes.
5. On **deterministic** rejected saves (invalid JSON/value, unauthenticated/CSRF, missing column), return a clear fixed error without modifying account. On indeterminate Supabase/network failures, return generic `save not confirmed` and do not automatically repeat the write; instruct user to reload/recheck.
6. Existing `POST /audio/transcribe` keeps its validated submitted `mode` field and current safety. **Do not require a remote preference read on every audio upload**; mode is a client-side snapshot from the saved default. Current server already rejects unsupported values. No change to audio quotas, provider fallback, MIME or API transport.
7. Save selection should never write `appearance`, `response_tone`, `welcome_messages`, project settings or all-field preference blobs. The mode is an independent column and write.
8. Account isolation applies to all updates: a user cannot target another account by passing ID/query/body changes; tests must cover user A vs user B. No new public database grants or browser direct Supabase access.

## 5. Client save and recording behavior

- In `static/settings.js` (or one narrowly relevant voice-settings module if this avoids unrelated edits), integrate the dropdown into existing Save/CSRF/busy/uncertainty controls, using a **separate confirmed `savedVoiceMode`** and initial account state.
- `static/voice_input.js` currently defines `mode=document.getElementById('voice-mode')` and `run.mode=mode.value` at recording start. This is correct. Preserve it and do not reimplement recording.
- While an account save is pending, don't allow a second voice-mode write or start a recording using an unconfirmed changed mode. On successful confirmed save, future recording begins with selected mode. On deterministic failure, restore confirmed mode. On unconfirmed outcome, lock further mode writes/recording in the uncertain setting until a reload confirms account value; communicate reason clearly. Do not alter the existing no-auto-send or active-recording protection.
- Avoid using the general Settings feedback area to show stale "Saved" messages on a different tab. Display concise context-aware status inside Voice Input if possible, retaining `aria-live` behavior.
- Refreshing or switching chat routes must reflect the server-confirmed value. Different devices should obtain the latest confirmed account preference on their next page load; **do not promise instantaneous live sync** between already open sessions or tabs.
- Closing Settings, Escape or backdrop dismissal must not cancel a server write and incorrectly suggest rollback. Respect existing modal protections when saving or outcome is uncertain; keep the user in a verifiable state. An in-flight preference request must not race with recording start.
- No request is made just by opening the modal or landing on Chat. Loading is based on existing authenticated account fetch already used by the home page.
- Preserve all existing 'Save / Reload to verify' error behavior on Appearance and Personalization, including draft-discard confirmations. Do not replace their APIs or rework the modal tabs.

## 6. Scope boundaries / likely files

**In scope only when truly necessary:**
- `migrations/<unique_timestamp>_voice_input_mode.sql` — *new manual-only additive file*.
- `dashboard_profile.py` or small existing preference helper module — safe/default voice mode + readiness helper.
- `app.py` — return mode/readiness to chat template + authenticated owner-scoped voice-preference save endpoint.
- `templates/index.html` — one streamlined Voice Input tab and JSON config fields.
- `static/settings.js` — confirmed save, errors, pending/uncertain status and value restore.
- `static/voice_input.js` — at most minimal adjustments to respect pending/unconfirmed preference state; **no recorder logic changes**.
- `static/voice_input.css` — tiny Voice Input tab style adjustments only, if needed.
- `tests/test_voice_input.py`, `tests/browser/voice_input.cjs`, `tests/test_personalization.py`, `tests/browser/personalization.cjs` — focused persistence/security/UI regression checks, plus an isolated new test file if justified.
- `docs/voice-input.md` — update page-local wording to account-level persistence; note manual migration requirement and pre-migration fallback.

**Explicitly out of scope:**
- No dashboard preference page, database execution, existing migrations modification, table/data reset, changes to actual transcription provider/model set or Groq authentication.
- No modifications to the 60-second recording timer, Stop/Cancel/transcribe, TTS Read Aloud, signed personal API key fallback, Gemini chat model selection/fallback, rate limiting, audio MIME/filesize safeguards, errors/quota semantics, chat sending or version history.
- No extra settings (recording quality, mic gain, language, voice output, speech speed), no new library/framework, other tab redesign, tour/Help/about modifications, Phase 6 work or unrelated cleanup.
- Do not change the current 7 theme definitions or UI hierarchy. Preserve mobile responsiveness, manual authorization/ownership isolation, current user data and missing historical account metadata.
- **Main branch must not be edited or merged by Work as part of this feature**. The six previously integrated Phase 4/5 branches remain separate until the user manually cleans them; do not delete them.

## 7. Acceptance criteria — report each item separately

| ID | Required acceptance |
|---|---|
| V01 | Voice Input dropdown presents the same three modes, compact one-line helper, no lengthy repetitive descriptions; other Settings tabs unchanged |
| V02 | New and legacy accounts default to `auto`; valid saved mode is loaded and selected when opening any chat page |
| V03 | Valid preference persists to the **same signed-in user** across page reloads, conversations, logout/login and new browser/device page load |
| V04 | Save is explicit in network terms but automatic on deliberate selection change; UI status displays Saving/Saved/rejection/uncertain truthfully |
| V05 | Deterministic reject reverts last confirmed value; timeout/unknown outcome never auto-retries or falsely claims saved; offers reload verification |
| V06 | Pending/uncertain preference writes cannot race with voice capture or leave an unconfirmed model used silently |
| V07 | Pre-migration/missing-column accounts retain working chat and safe `auto` transcription, with clearly unavailable account-save control; no migration auto-run |
| V08 | New migration is additive, manual-only, constrained to three values, default `auto`, no data loss or change to existing account privileges |
| V09 | Preference save requires logged-in session, CSRF and owner-scoped update, validates exact JSON payload; cross-user manipulation rejected |
| V10 | Model mapping and current `POST /audio/transcribe` contract unchanged; 60-second timer, cancellation, editable draft, no auto-send remain intact |
| V11 | Modal focus, outside click, Escape, themes and 320/390px mobile layouts remain correct; no accidental saves or dialog state corruption |
| V12 | Appearance, response tone, welcome messages, API key controls, project ownership, account data and chat behavior unaffected |
| V13 | Tests and docs accurately cover supported vs pre-migration behavior, and differentiate simulated account tests from real Supabase verification |

**Verification tasks:**
- Run `python tools/run_tests.py` and focused Python tests (particularly auth/account ownership, preference validation and voice mode).
- Run targeted browser tests `node tests/browser/voice_input.cjs` and relevant `personalization.cjs` via existing harness where available. Add tests for saved initialization, mode change POST request, reload/second account, missing-column, rejected/unknown, block active capture, untouched other tabs and no transcript regression.
- Test special cases: rapid double-select, pending save & Close/Escape/backdrop; app navigation while save pending; two accounts; old missing column; CSRF failure; a mock previously-saved mode with an invalid legacy value; confirm `auto` vs `fast` keys preserved independently despite both mapping to Turbo.
- Inspect rendered screenshots of Voice Input tab on desktop/mobile and selected light/TARVX themes. Mark `NOT RUN` when browser/screenshots unavailable. Source review alone does not prove UI.
- Run relevant security/CSRF/ownership regression checks. No live provider uploads, credentials or production Supabase updates for tests. If local user database has not received the manual migration, the user must apply it only after separate review/approval and then run real cross-session tests.
- Report V01–V13 PASS/FAIL/NOT RUN, precise test commands and outputs, migration filename/status, changed files and full commit SHA. Do not call tests passed unless they ran.

## 8. Work authorization and reporting

**This Markdown handoff prep commit is not source implementation authorization.** When the user supplies the short Work prompt:
1. Read this full handoff, check latest remote `main`, branch HEAD and relevant files. If the code moved significantly since `641bb635e75586393a5092a08e0a24750d0a91a3`, stop and report rather than silently rebase.
2. Implement only this scope on **existing** `feature/global_voice_input_preference` branch. Prepare the additive SQL file, but **never execute any SQL or migrations**.
3. Run focused tests and review the diff. Commit with **exact message** `save voice input mode per account` and push **only** `feature/global_voice_input_preference`.
4. Return branch + full implementation commit SHA/link, files, migration filename **not applied**, tests/visual checks and 13 acceptance statuses, limitations and short local verification steps. Then **STOP**.

**Not authorized:** create/delete/rebase branches, merge/cherry-pick other work, edit/push `main`, force-push, run/apply SQL, modify production data, alter unrelated endpoints/styles, add dependencies or execute actual Groq transcriptions. The user controls acceptance, manual migration application and eventual merge separately.
