# TARVX — MODEL_04: Tools Drawer & Chat Header Visual Polish

**Status:** User-approved handoff preparation. Implementation is permitted only by the accompanying explicit Work task.
**Repository:** FunDood155/ai_api_playground
**Existing branch:** `feature/ui_fine_tuning`
**Baseline inspected:** `17a652029fa4895ac85d6a7274181094c7494eac` — `polish tools controls and chat recovery`
**Prior handoff:** `handoffs/MODEL_03_Tools_Polish_And_Existing_Chat_Recovery_Work_Handoff.md`; do not replay or replace MODEL_03 implementation.
**Implementation commit message (EXACT):** `refine tools drawer and chat header appearance`
**Cadence:** ONE limited visual-polish implementation and test cycle, one focused commit, push to the existing branch only. User performs real local acceptance.

## 1. User evidence and approved outcome

User inspected local TARVX screenshots (Stealth theme) of an icon-only Tools button, scrolled chat with a sticky TARVX / AI API PLAYGROUND header, and the Custom Tools list containing draggable Backup 1/2/3 cards. The user confirms the **existing drag-and-drop works correctly**. Requests:

1. The sliders Tools button should visually match the left sidebar-toggle button: **transparent, borderless at rest**; subtly brighter hover; clear open, focus and touch behavior.
2. The TARVX/AI API Playground sticky toolbar must preserve the **background landscape image / sky appearance during scrolling**, instead of changing to a visibly solid dark horizontal bar. **Scrolled chat content (text, tables, code) must NOT bleed through the toolbar.** Brand, controls and divider remain clear.
3. Widen the right Tools drawer from its current ~300px to **about 380px on desktop**. A Custom backup card should visually use **one horizontal row:** drag handle · “Backup N” · model dropdown · small trash/delete icon (replacing the text `Remove`). Preserve selectors and actual drag logic; maintain usable responsive fallback on narrower screens.
4. Remove the redundant **`View data policies`** link that sits immediately above the already present **`Provider details & data use`** disclosure. Keep a short relevant provider warning and the full substantive policy/recipient information accessible through the native disclosure; eliminate wording duplication only where safe.

The user did NOT request any change to Automatic routing priority, backup values, mode semantics, the 3/6 cap, global saving, consent, API activity, provider selection, existing chat recovery or other product features.

## 2. Grounded implementation baseline

At inspected HEAD:
- `static/style.css`: `.chat-toolbar` is `position:sticky; top:0; z-index:20; max-width:800px` with `background:var(--bg, #111)`; its `::before` covers the strip above it (`--toolbar-top-cover`). `#sidebar-toggle` uses transparent background, no border, and `var(--hover)` on hover. `#tools-toggle` already has a sliders SVG but gets its default button background/border from another stylesheet and has an explicit open-state background.
- `static/tarvx.css`: Stealth page uses layered `linear-gradient(...)` and `url("tarvx-landscape.webp") center bottom / cover fixed` on `.tarvx-chat-page`. A specific `html[data-theme="tarvx"] .chat-toolbar { background:var(--bg); border-bottom:1px solid var(--border); }` enforces the solid strip.
- `static/prompt_automation.css`: `#tools-sidebar` width is `300px` with `max-width:calc(100vw - 20px)`; desktop `@media(min-width:1200px)` reserves `300px` in `body.tools-open .chat-main` and other launcher positioning. `#fallback-settings [data-backup-row]` currently renders drag handle on the left spanning two rows, label and Remove on the first row, dropdown on the second row.
- `templates/index.html`: `#tools-toggle` has the existing sliders inline SVG, correct `aria-label="Tools"`/`title="Tools"` and `aria-expanded`; Custom backup markup has `.fallback-drag-handle`, `label`, `select[data-fallback-slot]` and `[data-backup-remove]` text Remove.
- `static/chat_page.js`: MODEL_03 maintains staged drag reorder, long-press touch and keyboard Alt+Up/Down equivalent; Save still explicit and protected by global revision/recipient review.
- `static/prompt_automation.js` owns Tools open/close, backdrop, mobile drawer focus/inertness, `Alt+R` and other sections. Avoid altering if CSS/markup alone suffice.
- `tests/browser/message_appearance.cjs` presently EXPECTS an opaque sticky header. Replace/adjust those assertions deliberately to test the new wallpaper-matched visual contract and prevent content bleed-through.
- `tests/browser/mixed_fallback.cjs` tests Custom/Auto/Off, reordering, save, privacy and responsiveness. Extend as needed; do not weaken existing behavioral guards.

Recheck actual branch HEAD and latest files before editing; stop and report any concurrent conflict affecting these files.

## 3. Acceptance A — match Tools icon to sidebar toggle

- Preserve the sliders SVG and existing `#tools-toggle` ID, size/position, title, accessible name, `aria-controls` and `aria-expanded`.
- At rest, background fully transparent and border absent, matching `#sidebar-toggle`, without a visible box. Fix competing `.tools-launcher button` base styles via the *narrowest appropriate CSS selector*.
- On hover/fine pointer, show a subtle theme-token hover fill (`var(--hover)` or equivalently understated), no layout shift. In open state, a subtle but discernible highlight; no always-visible heavy border.
- Keyboard `:focus-visible` retains a clear ring; touch targets remain at least 44×44px where applicable. In all seven themes contrast stays readable.
- Do not change left sidebar toggle functionality, Tools panel open/close, focus trap, ESC, backdrop or shortcuts.

## 4. Acceptance B — image-matched, text-masking sticky chat header

- In TARVX Stealth, the sticky bar and its `::before` top-coverage region should **look like a seamless continuation of the page's fixed landscape background** at every scroll position, including over dark sky or mountain portions. Avoid a noticeably darker, solid strip.
- **Do not simply use `background:transparent` on a sticky element**: that exposes long AI responses, Markdown tables and code as they scroll behind the header. Use a correctly aligned, opaque-to-content, wallpaper-matched backing layer (e.g., replicate the page's fixed layered wallpaper positioning and overlay in the header/pseudo, or another robust equivalent).
- Match page background image alignment, scaling, gradient, zoom/resize and fixed viewport positioning; avoid double-darkening, shifting seams, patterns that jump at scroll, or a flat color that covers the sky. Keep the toolbar/brand/buttons/divider visible and readable.
- Preserve existing sticky behavior and top-cover masking, including dynamic viewport widths, Tools open/closed, left sidebar toggled and mobile. No scrolled text visible inside the toolbar or covered region.
- Other six themes (dark, light, espresso, aqua, forest, plum) retain their correct solid theme surfaces/readability and do not suddenly inherit TARVX's landscape. Maintain dark/light contrast; no broad global CSS repaint.
- Keep toolbar dimensions/brand position and scrolling/navigation alignment; do not alter chat typography, Markdown tables, composer placement, scroll-to-message/search jump, or message-action controls.

## 5. Acceptance C — wider drawer and one-line Custom backup rows

### Drawer width
- Set a **desktop target of approximately 380px** for existing `#tools-sidebar`, rather than 300px. On narrower widths, clamp to available viewport space and keep the current modal/overlay interaction; do not force desktop 380px if it makes the chat unusable.
- Synchronize all width-dependent desktop layouts: `body.tools-open .chat-main` right reserve/margin, any launcher offset rules, scrollbar boundaries, viewport resize effects. Favor one shared CSS width variable to prevent 300/380 mismatches.
- Opening/closing the drawer, sidebar collapse, user-prompt navigation and chat scroll position must remain sensible; no horizontal document scroll, clipped composer, overlapping fixed controls or inaccessible content.
- Panel continues vertically scrollable; its sticky header and five aligned top-level disclosures remain working.

### Backup cards
- For the desktop ~380px panel, use **a single horizontal line** containing:
  1. Existing grip/drag handle.
  2. `Backup N` label.
  3. Native model selection control with available flexible width.
  4. Compact **trash/delete icon** action (instead of text `Remove`).
- The native select still uses a meaningful accessible label and keeps the real full option text; visually truncate the selected label if necessary (use ellipsis instead of overflowing). Preserve selected model name, no unintended clipping of control itself, dropdown arrow or delete icon.
- Delete icon is a regular real button with `aria-label="Remove Backup N"` and descriptive `title`, visible focus state, hover feedback and minimum comfortable touch target (44×44px on coarse/touch). Do not replace with a decorative icon or change removal behavior.
- Each card fits compactly without excessive vertical whitespace. Don't unnecessarily shrink font/targets to make the row fit.
- At mobile widths where one line would make controls unusable, allow an intentional responsive stacked/2-row fallback; retain touch-safe grip, selectors and Remove behavior. The one-line requirement is for adequately wide desktop drawer.
- **DO NOT REWRITE THE WORKING DRAG SYSTEM**: preserve pointer/touch long-press, drag target and edge autoscroll, Alt+ArrowUp/ArrowDown keyboard reorder, ARIA feedback, staging and explicit Save. Moving cards must change staged values and not POST; Remove/Add, 6→3, uniqueness/eligibility and revision checking stay as already tested.
- Verify primary selector and non-Custom mode previews remain untouched.

## 6. Acceptance D — remove redundant policy link, keep real warnings

- Remove `#fallback-policy-open` / the visible `View data policies` link/button in the small warning area *immediately before* the existing `#fallback-provider-details`; also remove its obsolete listener/styling and tests tied only to that link. Do not leave an inert empty link or orphan accessibility reference.
- Keep concise accurate warning visible where relevant, e.g. `Cross-provider sharing · OpenRouter`, with correct detection when only one provider or upstream policies apply; do not hide material risk.
- Preserve the immediately adjacent keyboard/touch-accessible native `Provider details & data use` disclosure. When opened it must still explain, at least once, the **exact selected recipient order and key-source per provider**, sharing of prompt and owned chat context, possible quota consumption, provider policies and OpenRouter upstream/NVIDIA data-use considerations.
- Avoid repetitive paragraphs that re-state the exact same disclosure in the currently long expanded content, but **do not drop unique warnings, accurate consent, provider identity, privacy material, or user choice to inspect**.
- Keep existing composer `Details`/provider disclosures, recipient confirmation dialogs, account consent, exact model order and any security-relevant review on Save/Send unchanged.

## 7. Scope / preservation (Acceptance E)

Expected directly relevant files ONLY:
- `static/style.css` — toolbar Tools button override, sticky header base styles only where necessary.
- `static/tarvx.css` — Stealth landscape-matched toolbar/background, while preserving other themes.
- `static/prompt_automation.css` — drawer width/responsive reserve, Custom one-row layout, icon-only Remove, eliminate obsolete link styles.
- `templates/index.html` — replace backup Remove text with accessible compact trash SVG; remove redundant policy link markup if currently present. Preserve sliders SVG, selectors/handles and all other Tools markup.
- `static/chat_page.js` — only if needed to retire redundant View data policies listener, update/remove tooltip/ARIA names or preserve existing behavior with new markup. NO rework of reorder implementation.
- `static/prompt_automation.js` — only if a width-dependent behavior truly requires it; preserve drawer state/focus.
- `tests/browser/message_appearance.cjs`, `tests/browser/mixed_fallback.cjs`, `tests/browser/prompt_automation.cjs` — adjust/add focused assertions, not unrelated behavior.
- `docs/model-fallback.md` and directly relevant UI documentation (short accurate note) if necessary.

**No backend Python/API, Supabase queries/writes, SQL/migrations, model selection/routing priority/attempt cap, provider integrations, account save, automatic saving, authentication, message persistence, recovery, exports, dashboard, or unrelated UI features.** No new dependencies. Avoid large stylesheet refactors, non-theme token hardcoded backgrounds or unrelated dark/light redesigns.

## 8. Focused tests and exit criteria (Acceptance F)

T1. All seven themes × viewport 1648/1366/390/320: sliders Tools button transparent and borderless at rest; hovered subtle; open state clear; keyboard focus visible; ARIA and tooltip intact; remains on the correct toolbar side.
T2. TARVX Stealth initial sky and scroll over long replies/tables/code: header matches fixed landscape at top/mid/bottom, no dark opaque bar/seam and **no readable scrolling text inside header**. Check top coverage, Chrome zoom/resizing and Tools open/closed. Six other themes preserve solid readable sticky header. Verify sidebar and jump-to-message navigation.
T3. Right Tools drawer visually ≈380px on desktop; chat reserve matches drawer width; no clipping of composer, left sidebar, header or scroll gutter. Narrow drawer remains mobile-friendly; close/ESC/focus/backdrop/inert preserved.
T4. Custom Primary, Backup 1–5 (where eligible) display compactly. Desktop each backup row shows grip, Backup N, model selector and trash button aligned on one line; long model names are still discernible/accessibly available; no overflow. Mobile fallback usable.
T5. Pointer drag, touch long-press drag, keyboard Alt+Up/Down, Add, Remove by icon, 6→3 explicit reduction, distinct model validation, disabled in-flight controls, unsaved staging and Save/reload all preserve exact selected ordering and behavior; no drag-triggered request.
T6. Short provider warning still appears when relevant; expanded Provider details includes complete accurate recipient/policy/quota information without redundant paragraphs. The extra View data policies link is gone. Existing consent remains unchanged.
T7. No regressions in New Chat and existing-chat pages, message typography, editing/regeneration, code-block scrolling, model preview, user prompt navigation, UI_09 recovery notices, Tools other four sections and the seven themes.

Run `node --check` on any touched JS, focused Playwright/browser tests above, and a short relevant regression suite. Run browser tests where possible. **Mark failed or unavailable browser tests NOT RUN/FAIL accurately**, never claim visual acceptance from code inspection alone. Screenshots at 1648px desktop, 1366px desktop and 390px mobile are valuable for the user's review. No live provider/db operations are required for this visual-only change.

## 9. Authorized GitHub actions and Work completion report

Implementation starts after explicit Work prompt. Work may inspect/edit/test ONLY approved code on the existing `feature/ui_fine_tuning` branch. Commit once with EXACT message `refine tools drawer and chat header appearance` and push ONLY to `feature/ui_fine_tuning`. No branch creation/deletion, no `main` changes, no merges, no rebase/reset, no force-push, no migrations, no unrelated commits or secrets.

Report: starting branch/head; changed files with purpose; implementation commit SHA and push confirmation; A–F status individually; commands and pass/fail/not-run counts; known limitations in landscape masking/mobile one-line fallback/drag; what was visually verified vs not checked. Stop. User will test locally and decide final approval or another focused refinement.
