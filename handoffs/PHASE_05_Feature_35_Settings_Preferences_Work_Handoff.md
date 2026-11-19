# TARVX — Phase 5, Feature 35: Compact Settings & Account Preferences — Work Handoff

**Status:** User-approved handoff creation. **Implementation requires the user to send the accompanying Work prompt.**
**Repository:** `FunDood155/ai_api_playground`
**Verified base:** `main` at `41be4079959e7b2a5efe0d0d74633129e355bf9d` (checked 20 Nov 2026)
**Existing implementation branch:** `feature/phase5_settings_preferences`. It already contains this handoff. Work must use this branch; do not create a new branch.
**Exact implementation commit message:** `refine phase 5 settings and preferences`
**Scope:** ONE coherent Feature 35 implementation. The Settings dialog is expanded into a compact preference center, while Dashboard → Profile stays intact as an alternative/full management surface.

## 1. User-approved design direction

The user said the existing Settings modal feels underpowered because it currently contains only the Voice Input transcription selector. They want **common Dashboard personalization and appearance settings available inside Settings too**, without moving the existing Dashboard controls or making a cluttered all-in-one editor. They chose the proposed **minimal Appearance + Personalization visual layout** and asked for this handoff.

**Approved top-level UI:** an existing Settings `<dialog id="settings-dialog">`, restyled carefully into a modest responsive modal with a quiet header, Close action, **three compact sections/tabs**: **Appearance**, **Personalization**, **Voice Input**. Keep them discoverable and keyboard accessible; the user wants an uncluttered TARVX-native design, restrained spacing, theme-token colors, readable controls and a small footprint. The previous concept illustrated a two-column theme swatch grid, a concise tone picker, a short list of editable welcome-message rows, and the existing voice selector in a separate section. That is a **structural reference, not a requirement to reproduce placeholder example messages or screenshot values**.

**Do not build a huge Settings management page.** The full Dashboard → Profile experience—including welcome-message preview/restore tools, profile identity, password and more complex controls—remains untouched. A small **“Manage all personalization in Dashboard”** link is appropriate at the bottom of the compact Personalization section, with correct navigation and unsaved-editor safeguards.

**Account menu:** retain existing My API Keys, Dashboard, Memory/Projects, Settings, Help & About, Feedback & Support, Log out, order/behavior unless strictly required for Settings launch. Do not move items into Settings. Existing Alt+S keyboard shortcut on **Phase 4 branch** must still work after integration; see Section 7.

## 2. Appearance — lightweight duplicate control, ONE saved account theme

- Show all **seven existing account themes** from the same authoritative `THEMES` mapping as Dashboard: Midnight Dark, Classic Light, Espresso & Sandal, Arctic Aqua, Forest & Sage, Velvet Plum, TARVX Stealth. Use labels, subtle 3–4-color swatches, and an accessible selected state. **No newly invented themes.** Fit as a compact two-column grid on desktop, stack/reflow when narrow.
- Initial selection must reflect the user's **server-saved appearance**, including applicable legacy/missing-field fallback; not a new independent setting or stored browser preference.
- Selecting a theme gives an explicit **local preview** in the chat document, but it does **not** save to Supabase until pressing **Save Theme**. Indicate `Unsaved preview` calmly. Close/Escape/cancel/discard **restores the last confirmed saved appearance** without altering a draft or other settings. `Restore Default` may select/preview TARVX Stealth exactly as Dashboard does; it must NOT silently persist without Save.
- When saved, use the same `users.appearance` account field and **existing `validate_appearance` whitelist/security semantics** that Dashboard uses; successful save updates the current page and future Dashboard/Profile views. A theme saved through Dashboard must be shown in Settings on the next fresh page load. Do not introduce browser local/sessionStorage as the source of truth.
- Current `/dashboard/profile` form POST redirects to Dashboard and is not a clean JSON modal endpoint. If a request endpoint is necessary, **a narrowly scoped authenticated, CSRF-protected appearance-save JSON handler is permitted** in an existing appropriate module; reuse `validate_appearance` and the same user-scoped update rather than weaken or duplicate validation. Do not modify existing Dashboard form semantics or other profile actions.
- On pending save, avoid double submits and conflicting preview/close operations. On rejected save, revert/retain appropriate last confirmed state and show concise error. On timeout, lost response, malformed success or uncertain upstream result, **never claim saved or blindly retry**; block further writes and offer a way to reload/check confirmed settings. Keep preview/confirmation states truthful.
- Preserve existing Dashboard `Preview → Save Theme` and restore-default behavior.

## 3. Personalization — compact quick editor backed by existing fields

Use the **existing** account fields `response_tone` and `welcome_messages` and **the existing** `POST /dashboard/personalization` action/validation/CSRF/owner-scoped save behavior. Do **not** create a second personalization table, account config, endpoint or competing persistence.

### 3a. Response tone

- Compact labeled selector with the same **four** presets: Balanced, Friendly, Professional, Concise. Show a brief description of the selected tone; no need to copy the large custom listbox/preview UI from Dashboard.
- Initial state reads the confirmed account value through safe server-provided config; missing migration/invalid historical value must use the existing fallback and readiness rules.
- Save on deliberate change, consistent with Dashboard's existing tone behavior. Surface small `Saving…`, `Saved`, rejected/uncertain states without a global toast. Changes must affect **future** AI generations according to existing server tone snapshot behavior, not rewrite past/in-flight messages.
- Tone saves must **not overwrite** welcome messages, theme, account identity or other concurrent preferences.

### 3b. Welcome messages — short functional list, NOT full Dashboard clone

- Show saved welcome messages as a **compact bounded/scrollable list** with a visible **0–30 count** and accessible edit/delete controls. Show the existing default greeting when there are no custom entries, without mistakenly treating the default as an editable saved message.
- Provide a **single concise add/edit field** with character counter and clear Apply/Save/Cancel behavior. Same server limits: **max 30 distinct Unicode-normalized messages; 1–100 Unicode code points each**; reject blanks, duplicates and invalid values before sending where possible, with the server still authoritative.
- Edit a selected message through the shared field; successful server-confirmed save updates that row, and failed save keeps text available. Delete asks for the same **explicit item-specific confirmation** Dashboard already uses; do not delete on a single click. Handle changing selection with unsaved typed text safely.
- Reuse `/dashboard/personalization` action `greetings` (and code validation). Keep **one request in flight** and never auto-replay uncertain requests; retain pending editor text/selectability and a clear `Reload to verify` path. The existing server does whole-list writes, so avoid stale edits overwriting a changed list: if same-tab state is unknown, block writes and require reload; don't assert cross-tab concurrency protection that does not exist.
- Keep the **advanced Preview and Restore defaults controls in Dashboard**. Provide a small link to Dashboard → Profile → Personalization for advanced management. The Settings quick editor does not need duplicate preview/restore displays, long instructional text or a full 30-row viewport.
- If the welcome/tone migration is absent in the actual user's database, **disable only dependent controls and show a brief explanatory message**, while Appearance and Voice Input stay usable. A migration file being present does not prove it was applied. Do not execute migrations.

### Personalization consistency and lifecycle

- Both Settings and Dashboard must reflect **the same saved Supabase account values after reopening/reloading the page**. No independent local preference shadow. Include server-fetched, **properly JSON-escaped** initial settings/config for the chat page if needed, with only nonsensitive fields (tone, greetings, theme, readiness, CSRF); never expose credentials/password hashes/keys.
- A change of a saved welcome list must take effect in the app's existing new-chat welcome behavior when the updated account state is loaded; do not force a navigation/refresh mid-draft or change the visible current conversation unexpectedly. Do not invent immediate changes to an already rendered greeting if unsafe; document exact behavior.
- Maintain the meaning of `balanced`, individual greet-edit actions and `restore_defaults` as the current server implements; don't change provider instructions, tone fallback or welcome rotation logic.

## 4. Voice Input — retain functional selector and safety

- Keep the **existing** Voice Input tab with `#voice-mode`, its three options (`Auto`, `Fast — Whisper V3 Turbo`, `Accuracy — Whisper V3`) and page-local selection semantics. Do not silently convert to an account-persistent setting.
- Trim excess explanatory text into a clear concise hint, but preserve the critical 60-second limit, stop/transcribe, cancellation and quota caveats and accessible descriptions. **Feature 29's 60-second timer is already in Phase 4 Work and is NOT to be reimplemented here.**
- Preserve `static/voice_input.js`'s active-recording guards, microphone permission model, 60-second auto-stop, preview/edit-draft flow, cancellation and no auto-send semantics; opening Settings must never request microphone permission.
- Account Settings must remain disabled while actively recording as before, and should refuse opening on conflicting dialogs or protected operations. If moving dialog launch/close wiring out of voice JS is necessary, preserve all existing events and focus return; do not create double listeners or conflicting event handlers.

## 5. Modal UI & accessibility

- Keep **one Settings modal**, not nested modals or a separate page. Prefer proper tab semantics (`role=tablist` / `role=tab` / `role=tabpanel`, arrows/Home/End navigation if implemented), or simple segmented buttons with clearly visible active state and correct keyboard focus if lower-complexity semantics are safer.
- On opening: close account menu safely, focus first active tab/control rather than always voice selector; on close: restore focus to invoking account button or appropriate still-connected control. Keep Escape/Close and modal focus trap native, with no backdrop click-to-close introducing lost edits.
- Closing with unsaved **theme preview** reverts preview; closing with **unsaved welcome editor text** must never silently discard entered text. Use a focused confirmation or block with clear option to cancel/copy/revisit, respecting existing `window.tarvxConfirm` handling and dialog layering. If there is an active or uncertain save, do not let closure signal successful persistence.
- Don't let Settings open on top of another modal, active voice capture, or blocked safety/automation flows. Preserve keyboard shortcut `Alt+S` behavior introduced in Phase 4 (check actual branch integration; no keyboard map redesign here).
- Style for all **seven existing themes** using variables/tokens, desktop and widths ~768, 390, 320px, coarse pointers, keyboard accessibility and 200% zoom. At small heights, allow bounded vertical scrolling without cutting off Save, Close or error messages.
- Use existing Flask/Jinja, vanilla JS and custom CSS; no React/Vue, new dependencies, heavy imagery or unrelated layout changes. The modal should feel like TARVX—not a new branding pass.

## 6. Explicit preservation / out of scope

**KEEP unchanged:** Dashboard → Profile (appearance gallery, welcome manager, tone, account identity, password, avatar, guided tour), Tools → Models & Fallback, global model routing, My API Keys, Help & About, Memory/Projects, Feedback & Support, Logout, chat composer, unsent drafts, model selection/fallback, generation version history, read-aloud, dashboard statistics and exports, theme definitions, server auth/session/ownership, CSRF, historical missing metadata. No changes to Admin.

**Do not add:** new user fields, database/migrations, password/OAuth features, alternative response controls, voice speed, microphone permissions, API usage quotas, new themes, new shortcuts, autosave of unconfirmed edits, alternate provider keys, unrelated UI rework.

## 7. Repository-specific integration constraints

Verified current state:
- `main` at `41be4079959e7b2a5efe0d0d74633129e355bf9d`, with active feature branches `feature/phase4_audio_productivity`, `feature/phase5_auth_redesign`, and `feature/phase5_dashboard_refinement` not yet merged into `main` as inspected.
- `templates/index.html` lines ~1010–1026 contains the existing `#settings-dialog`, currently only Voice Input.
- `static/voice_input.js` lines ~168–177 currently owns Settings open/close and focus behavior; voice selection remains page-local.
- `static/voice_input.css` includes current small modal styles. `static/themes.css` and theme-token CSS already define seven themes.
- `templates/dashboard.html` / `templates/_personalization.html` include full existing Profile controls and data; `static/personalization.js` contains important serialization, confirmation, uncertainty recovery safeguards.
- `dashboard_profile.py` defines the seven names and `validate_appearance`; `app.py` currently serves `/dashboard/profile` redirecting form POST and `/dashboard/personalization` JSON saving.
- `static/keyboard_shortcuts.js` on the separately unmerged **Phase 4 branch** adds `Alt+S` via existing `settings-launcher`. This handoff should NOT import or implement all Phase 4 shortcuts; keep the `#settings-launcher` and modal-open contract intact for later integration. Report any branch-conflict issues rather than silently merging.

**Likely allowed paths, only as needed:** `templates/index.html`, `static/voice_input.css` (or one narrowly scoped `static/settings.css`), `static/voice_input.js` (minimal compatibility only), small focused `static/settings.js` if it keeps behavior separate, `app.py` for an appearance-only JSON save route only if necessary, and directly related tests/docs (`tests/browser/voice_input.cjs`, `tests/browser/personalization.cjs`, `tests/browser/keyboard_shortcuts.cjs`, `tests/test_personalization.py`, `tests/test_themes.py`, `tests/test_voice_input.py`, plus a focused settings test if warranted). If changing server chat-page initial context is necessary, touch only the minimal authenticated home-context code needed, not unrelated routes/providers. Use minimal compatible implementation; no broad refactor.

**Important:** Source in `main` may not include Phase 4 source changes. Develop Feature 35 independently and leave unrelated Phase 4 implementation alone. If source diverges substantially or directly conflicts, report the collision and stop rather than merging another branch.

## 8. Focused acceptance and tests (report every item)

| ID | Required acceptance |
| --- | --- |
| S01 | Account-menu Settings opens the same native modal with **Appearance / Personalization / Voice Input** tabs and Close/Escape/focus return works |
| S02 | Modal is compact, attractive, responsive and genuinely usable in all seven themes, including 320/390px and 200% zoom |
| S03 | Theme picker displays all seven current saved names, local preview works, unsaved Close/Escape reverts and Restore Default only previews until Save |
| S04 | Confirmed theme save persists to the existing account appearance, syncs with Dashboard on fresh navigation, and no accidental other account update |
| S05 | Theme rejected/uncertain save never claims success, never auto-retries, and permits safe verification |
| S06 | Tone picker has only the four supported choices, saves through existing endpoint, and synchronizes with Dashboard / subsequent requests without touching prior AI messages |
| S07 | Welcome list count and add/edit/delete controls work with <=30, <=100-character validation, normalized uniqueness, confirm-delete, empty/default and unsupported states |
| S08 | Personalization failure, stale state, unsaved text, uncertain outcome and in-flight actions cannot silently erase drafts or duplicate server writes; no erroneous retry |
| S09 | Appearance and Voice remain usable if personalization migration missing; prior data with missing fields remains safe |
| S10 | Voice mode options, page-local behavior, 60-second recording, permission/cancel/transcribe/no-auto-send, audio safeguards unaffected |
| S11 | Existing Account menu entries, Tools, Dashboard/Profile, authentication, CSRF, owner scoping, welcome rotation and other features unchanged |
| S12 | Keyboard `Alt+S` launcher contract preserved for later Phase 4 merge; no new shortcut map or dialog conflict |

**Verification:** Execute relevant Python unit tests and focused browser tests, including existing personalization/theme/voice suites and new Settings-specific scenarios. Test mock account A/B isolation and a rejected/uncertain save; no Supabase credentials or real user data. Test native keyboard/tab/escape behavior, pending save, reload, selected theme visible after navigation to Dashboard and back, welcome messages in new chat after reload, and mobile/focus. If possible inspect real rendered screenshots; report `NOT RUN` for unsupported visual/live tests. Mocked tests are **not** proof of live Gemini/Groq/Supabase integrations. Work must not mark feature complete or ready to merge; user local acceptance is still required.

## 9. Exact Work permission and report

**When the user pastes the short Work prompt**, Work is explicitly authorized to:
1. Re-read this full handoff and inspect current target-branch HEAD and latest relevant source files.
2. Edit only the approved Feature 35 implementation paths, direct tests and narrowly relevant docs on the **existing `feature/phase5_settings_preferences` branch**.
3. Run focused checks, review diffs, commit with the **exact message** `refine phase 5 settings and preferences`, then **push only `feature/phase5_settings_preferences`**.
4. Return branch + implementation commit SHA/link, changed files, concise summary, per-item **S01–S12 PASS / FAIL / NOT RUN**, tests and screenshot observations, blockers, and checks to repeat in user's local VS Code/browser. **STOP**.

**Not authorized:** merge into `main`, write to `main`, create/delete other branches, force-push, commit secrets, execute SQL/migrations, change database schema/data by hand, broaden into Profile/Admin or unrelated Phase 4 functionality, alter security or provider request behavior, or continue to another feature. Handoff preparation commit is not the implementation commit; final review and merge remain separate user-controlled steps.
