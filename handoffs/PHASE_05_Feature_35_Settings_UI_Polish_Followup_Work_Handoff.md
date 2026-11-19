# TARVX — Phase 5, Feature 35: Settings UI Polish — Focused Follow-up Work Handoff

**Status:** Approved for handoff preparation by the user; source implementation starts ONLY after the user provides the accompanying Work prompt.
**Repository:** `FunDood155/ai_api_playground`
**Existing branch (MUST reuse):** `feature/phase5_settings_preferences`
**Verified base implementation HEAD:** `64295211eb4a2358ea53493bc6a70c785668f15d` — `refine phase 5 settings and preferences`. Reinspect HEAD before editing; this handoff itself will add one documentation commit on top of that implementation.
**Exact Work implementation commit message:** `polish phase 5 settings modal`
**Objective:** One tightly scoped **visual/UI consistency follow-up** on already implemented Feature 35. Preserve functionality and existing account preference contracts. No broader feature redesign, no branch creation and no merge.

## 1. User's feedback and definitive visual direction

The Feature 35 Settings implementation works and the user likes the seven-theme **palette swatch idea**. However, the modal is visually less polished than the rest of TARVX, feels awkwardly sized, and its Personalization tab looks much worse than **Dashboard → Profile → Personalization**.

The user supplied four screenshots in Main Chat on November 20, 2026:
1. Current Settings → Personalization: loose unbordered text rows, large **Edit**/**Delete** buttons, separate add field/button, uneven spacing.
2. Current Settings → Appearance: palette swatches are liked; modal is compact but its dimensions visibly change when previewing TARVX Stealth versus another theme.
3. Current Settings → Voice Input: model selector and paragraphs need typography/layout polish.
4. **Dashboard → Profile → Personalization: APPROVED VISUAL REFERENCE** — tidy bordered message rows, icon-only pencil/trash actions, compact input with integrated **+ Add**, calm spacing/dividers, a clean AI response tone picker.

**Task: bring the Settings UI up to Dashboard quality by REUSING Dashboard's established visual patterns**—not by copying the entire Profile page and not by inventing a third design. Do not put user's private welcome-message text or screenshots into repository files/tests. Use synthetic fixture messages in tests.

The following requirements are approved:
- Keep the existing three Settings sections **Appearance / Personalization / Voice Input** and all functional controls and account bindings.
- Improve and stabilize the modal's overall dimensions and responsive behavior.
- **Do not remove the theme palette/swatch selection**; enhance it.
- Make Voice Input styling feel coordinated with Dashboard/Settings.
- **Clicking outside the Settings panel (on the backdrop) closes it**, subject to the **same unsaved-editor, preview and in-flight/uncertain-save safety as Close/Escape**.
- Do not redesign Dashboard, global chat, account menu, themes, or providers.

## 2. Shared modal shell — size, balance, tabs and theme stability

**Target desktop appearance:** A balanced, modern TARVX Settings modal around **540 CSS px wide** (an approximate design target, not a magic fixed-size screen requirement), bounded by the viewport, with a clean rounded outer frame, restrained border, consistent interior padding and a compact fixed header containing **Settings** and **Close**. Tabs should be one clear horizontal row when room permits, with visible selected state and good keyboard/touch targets.

- Current `static/voice_input.css` has `#settings-dialog { width:min(480px,calc(100vw - 24px)); ... }`. Refine using explicit `box-sizing: border-box`, an appropriate width/max-width that does **not change when the active account theme changes**, viewport max-height and a reliable internal scroll region. Avoid excessive empty vertical space when switching tabs; sections can have different natural content heights, but **the same tab must not jump in width or noticeably grow/shrink due solely to previewing themes**.
- Set predictable typography (font family/inheritance, font sizes, labels, line-height), column gap, border sizing, radius, margins and scrollbar reservation such that theme tokens/color changes do not alter geometry. Account for native dialog box model, `min-width`, text wrap, scrollbar appearing/disappearing, and CSS specificity. Diagnose the actual source of the reported roughly 0.5 cm box-size change before fixing; do not add arbitrary magic offsets or hardcode per-theme pixel tweaks.
- **Retain all seven themes**, including light/aqua contrast and TARVX Stealth. Their colors should update on preview, but the Settings panel should maintain stable dimensions and corner curvature. Don't redefine theme palettes or modify global theme CSS unless a truly settings-scoped cascade fix requires it.
- On 320px/390px mobile, tablets, low-height viewports and 200% zoom: no horizontal clipping, text collisions, buttons outside viewport, or inaccessible Save/Close. Keep content scrollable and keyboard-focusable. Fine/compact layout without microscopic touch targets.
- Tab switching may adapt panel height to legitimate content but must not visibly reflow side to side. Do not use a single giant empty fixed-height container. Existing `role=tablist/tab/tabpanel` semantics, arrow/Home/End, focus, and selected states must keep working.

## 3. Personalization — mirror Dashboard's proven visual patterns

**Read-only visual reference:** `templates/_personalization.html` and scoped styles near `static/dashboard.css`'s `#profile-personalization`, `#greeting-list`, `.personalization-row-actions`, `.personalization-input`, `#greeting-apply`, `#response-tone-trigger`. Work should **inspect these files** and adapt their layout to the smaller modal. Avoid importing the entire Dashboard stylesheet or using duplicate global DOM IDs/independent state.

**Welcome messages:**
- Header **Welcome messages** with accurate **N / 30** count aligned at the right.
- Replace the plain Settings `<ul id="settings-greetings">` rows with a compact **single bordered list**: tidy full-width rows, subtle separators, readable wrapped message text, consistent row height, max-height with internal scroll when long. Empty/default greeting remains safely distinguishable from a stored editable message.
- Replace visible full-text **Edit** and **Delete** buttons with small understated **pencil and trash icons**, aligned to the right like Dashboard. They must be real accessible `button` elements with individual meaningful `aria-label`/title, visible focus and adequate touch hit targets. **No delete on one click:** preserve item-specific confirmation. Never use HTML injection for message contents.
- Use Dashboard-like **Add a welcome message** editor with message length counter aligned on same header line, concise text field, restrained placeholder, and **integrated `+ Add` / `Save changes` action at the right of the field**. Show **Cancel editing** only while editing. Ensure 100-character and long/unbroken text, narrow screens, focus, and on-screen keyboard do not overlap input and button.
- Clearer vertical separation between welcome list/editor and tone controls. Keep one compact message-status/error area; do not create large empty banners.
- Keep existing functionality: 30-item max, Unicode-normalized distinct messages, 100-codepoint max, add/edit/delete confirmation, server-authoritative saves, pending/uncertain-operation protections, saving failure retention, draft-discard confirmation, and one shared account source of truth with Dashboard.

**AI response tone:**
- Place **AI response tone** in a clean separate subsection using the **same visual language as Dashboard's tone selector** (calm full-width picker, readable current value, subtle chevron, short description beneath). The user prefers Dashboard's well-spaced treatment, not the current plain bordered native control visually disconnected from the rest of the modal.
- Keep only the actual four supported tones and the existing immediate-save behavior. If adapting the Dashboard's custom selector, do not naively copy its IDs or entire JS implementation: ensure keyboard navigation, escape, focus management and native-select accessibility/fallback. A styled native select matching Dashboard visually is acceptable if it avoids fragile duplicate dropdown logic while faithfully matching the reference.
- Existing brief tone description and the “Manage all personalization in Dashboard” link stay. No added giant previews, restore-default manager or duplicated Profile features.

## 4. Appearance — preserve the palettes, stabilize layout

- **Keep seven swatches/theme radio choices**, 2-column compact grid on normal desktop, neatly responsive on narrow screens. Maintain correct saved vs preview selection, visible selected/check state, labels and keyboard/touch support.
- Polish uniform padding, radii, swatch dimensions and consistent row heights; avoid scrollbars or grid min-content sizing making the dialog change width when selecting TARVX versus another theme.
- **No change to theme preview/save semantics**: preview local only; Save Theme persists existing account appearance; Restore Default previews until saved; Close/Escape/outside dismissal discards unsaved theme preview and restores confirmed saved theme. Preserve explicit save guard, rejected/uncertain results and Dashboard synchronization.
- The reported **theme-dependent modal growth** is a required bugfix: verify same Settings tab's `getBoundingClientRect()` dimensions across all seven previewed themes (with representative label/content) and ensure there is no noticeable unintended jump. A small natural difference from text rendering is acceptable only if it is not visually perceptible; aim for stable width and layout. Never fix by force-resizing the chat page.

## 5. Voice Input — neat, compact controls only

- Keep current **Auto (recommended)**, **Fast — Whisper V3 Turbo**, **Accuracy — Whisper V3**, `#voice-mode` behavior and **page-local** selection. Do not change active recording behavior or persist this choice to the account.
- Redesign only this Settings tab's visual layout: one clear header/label, refined full-width selector using current theme tokens, 1–2 short muted helper sections rather than cramped paragraphs, comfortable line-height and spacing; keep the safety facts that Auto/Fast use Turbo, Accuracy uses Whisper V3, limit is 60 seconds, Stop transcribes to an editable draft without auto-send, Cancel before Stop discards and a submitted upload may consume quota.
- Don't add microphone test buttons, recording controls, extra speech features, heavy banners, or implement the Phase 4 microphone timer here. No permission or API calls on opening Settings.

## 6. Backdrop/outside-click dismissal — explicit required behavior

The existing `static/settings.js` `close()` routine checks `busy`, `discardEditor()`, `selectTheme(savedTheme)`, resets editor and closes dialog; Escape uses `dialog.oncancel` and `#settings-close` calls `close()`. Reuse **this same central safety path** rather than creating inconsistent shortcuts.

**Required behavior matrix:**

| Situation | Expected behavior after clicking the actual outside/backdrop area |
| --- | --- |
| No pending changes | Closes promptly; focus returns to existing account/settings opener |
| Unsaved theme preview only | Close, silently revert to saved theme (same as current Close/Escape) |
| Unsaved welcome editor text | Ask the existing discard confirmation; **Cancel stays open and retains text**, Confirm closes |
| In-flight server save | Stay open; no premature resolution or dropped warning |
| Uncertain/unverified server save | Do **not silently dismiss/lose the warning**; keep safe verification or an explicit warning-aware exit path; do not claim success |
| Internal clicks, scroll, drag starting inside, tab/picker interactions | Never close accidentally |

Use native `<dialog>` correctly and handle only genuine backdrop clicks (e.g. pointerdown/up or click with coordinate check against dialog bounds) in a way that works on mouse/touch without interpreting an inside click as outside. Do not add a separate overlay/modal. Respect keyboard Escape and Close behavior, focus return, current native modality and existing save/uncertain semantics. Clicking the backdrop must **never initiate account writes or discard a draft without confirmation**. If `window.confirm` is already used for unsaved text, retain its semantics; do not accidentally make Escape bypass it.

## 7. Strict code boundaries and safety

**Current reviewed source (implementation `64295211eb4a2358ea53493bc6a70c785668f15d`):**
- `templates/index.html` Settings dialog markup around lines 1010–1060.
- `static/settings.js` (170 lines): account theme, tones, welcome messages, tabs, save guards, confirmed/uncertain states, Close/Escape.
- `static/voice_input.css`: shared Settings dialog styles and the current 480px layout.
- `static/voice_input.js`: current account-menu launcher and native dialog focus return; **prefer leaving unchanged**.
- **References only (do not redesign):** `templates/_personalization.html`, `static/dashboard.css`, `static/personalization.js`, `static/themes.css`.
- **Existing tests:** `tests/browser/personalization.cjs` has Settings flow, theme switching, rejected/uncertain saves, greeting validation, narrow renders. Update/add narrowly targeted Settings assertions and screenshot checks here or in a small focused Settings browser test. Existing `tests/test_personalization.py` and `tests/test_themes.py` cover backend consistency.

**Likely modified:** `static/voice_input.css` (Settings-scoped rules), `templates/index.html` (Settings-only content/semantics), `static/settings.js` (row controls, editor UI interactions and outside click only), plus focused browser tests and minimal related docs if necessary. If a separate settings-only stylesheet is justified for isolation, wire it explicitly and keep it scoped. Do not make blanket CSS selector changes for the app or copy Dashboard-specific IDs. Avoid unrelated `static/style.css` or `static/dashboard.css` edits.

**Nonnegotiable preserved behavior:** Account ownership/auth, CSRF, same saved Supabase fields as Dashboard, state initialization, safe save verification, one write in flight, unknown outcomes, theme preview vs save, registration/login/logout, other account-menu entries, composer/drafts/microphone, provider routing, Help/About, Dashboard visual appearance, project data. No changes to endpoints, schemas, migrations, secret handling, provider operations, new models, or all-theme definitions. If a visual approach requires backend modification, stop and report instead of broadening scope.

**Important branch rule:** This work occurs as a follow-up on the **already implemented Feature 35 branch**. Do not create another feature branch, rebase from `main`, pull in the unmerged Phase 4 or other Phase 5 branches, or change other features. Main Chat will review the result before the user performs local acceptance.

## 8. Required acceptance checklist — all items individually reported

| ID | Acceptance |
| --- | --- |
| UI01 | Settings modal appears refined, proportionate, rounded, and consistent with TARVX Dashboard in all seven themes |
| UI02 | Same tab does not visibly change modal dimensions when previewing TARVX Stealth vs six other themes; root cause verified with measurements |
| UI03 | Three tabs and header remain compact, keyboard-operable, no overflow at desktop/768/390/320px or 200% zoom |
| UI04 | Welcome list is bordered/separated like Dashboard, wrapped text readable, pencil/trash accessible icon actions and explicit item-delete confirmation retained |
| UI05 | Welcome editor matches Dashboard pattern with integrated action, correct counts, safe edit/cancel and long text behavior |
| UI06 | Tone section has refined Dashboard-like selector, correct saved value, four options and existing immediate-save/description behavior |
| UI07 | Appearance retains all seven palette swatches, selected state, Restore Default preview vs Save, and confirmed/account-synced theme |
| UI08 | Voice model selector and explanations are compact and polished while transcription selection and 60-second/no-auto-send safeguards remain unchanged |
| UI09 | Outside click closes when clean and restores keyboard focus; theme-only preview reverts reliably |
| UI10 | Unsaved text confirmation, in-flight and uncertain saves remain safe on outside clicks, Escape and Close; no silent loss or replay |
| UI11 | Internal clicks, selector dropdown interactions, drag gestures, theme previews and mobile touch do not accidentally dismiss Settings |
| UI12 | Dashboard/Profile remains visually unchanged; saved tone/messages/appearance persist and match Settings after reload, without backend/ownership/CSRF regressions |

**Tests required where runnable:**
- Focused Python tests for themes/personalization/account boundaries, and existing `node tests/browser/personalization.cjs` Settings scenarios (including rejected/uncertain results).
- Browser tests for all 7 themes: after each theme preview, record dialog `width`, `height`, `left/top` with the **same active tab**; verify stable practical layout rather than simply no JS exception.
- Outside-click tests on real backdrop for clean, dirty-theme, dirty-editor (confirm cancel and accept), pending write and uncertain write; test inside clicks and Escape behavior, focus restoration after close, plus 320px touch/zoom.
- Rendered screenshot inspection comparing **Settings Personalization vs Dashboard Personalization** at desktop and mobile. Capture Appearance, Voice Input and seven-theme modal screenshots if browser environment permits. Source/CSS inspection alone is **NOT** visual verification. If browser runtime unavailable report visual check **NOT RUN**.
- JavaScript syntax checks; no changes to live Supabase credentials or user data. Mocked tests are not actual live account verification. Final acceptance requires the user's local VS Code/browser tests.

## 9. Work permission after user pastes the implementation prompt

The user's instruction to **create this handoff** authorizes **only this Markdown-file preparation commit**. Once the user sends the separate Work prompt, Work is explicitly authorized to:
1. Read this file and inspect current head of `feature/phase5_settings_preferences` plus existing implementation.
2. Implement **only** the focused Feature 35 UI polish on that **same branch**.
3. Run focused tests/visual checks, review the diff and **commit exactly `polish phase 5 settings modal`**, then **push only `feature/phase5_settings_preferences`**.
4. Return the full implementation commit SHA/link, changed files, **UI01–UI12 PASS/FAIL/NOT RUN**, tests and screenshot results, root cause of size shift, unresolved risks and local checks still needed. **STOP**.

**Not authorized:** create/delete/rebase branches; edit, merge or push `main`; force-push; execute migrations; modify account database rows or schema; change backend preferences/protection; change global Dashboard layout; merge other features; introduce dependencies; auto-approve UI. The user controls eventual acceptance and GitHub integration.
