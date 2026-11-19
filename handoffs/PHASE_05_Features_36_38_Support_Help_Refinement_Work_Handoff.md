# TARVX — Phase 5, Features 36–38: Support Theme Consistency & Help/About Refinement — Work Handoff

**Status:** Handoff preparation explicitly approved by the user; **implementation begins only after user sends the separate Work prompt**.
**Repository:** `FunDood155/ai_api_playground`
**Verified base:** `main` at `41be4079959e7b2a5efe0d0d74633129e355bf9d` (verified 20 November 2026; recheck latest before implementation).
**Existing Work branch:** `feature/phase5_support_help_refinement`. This handoff is committed there. **Use it; do not create another branch**.
**Required implementation commit message (exact):** `refine support theme and help about`
**Delivery:** One focused implementation for **Features 36, 37 and 38**, then report and stop. No merge.

## 1. Purpose, approved requirements, exclusions

User feedback:
- **36 — Feedback & Support** and **37 — Error Reporting & Diagnostics** work correctly; user requests **one small theme-continuity fix only**. Chat in TARVX Stealth uses a dark mountain landscape, but navigating to Feedback & Support (both Report an Error and Share Feedback) shows a plain dark background instead. The page already uses theme colors; they want the **same TARVX landscape treatment as chat** without changing layout or functionality.
- **38 — Help & About** content was written before many features were implemented. User wants **accurate refreshed Help information, much better readability, and warmer/stronger, more personal About wording** while retaining a compact polished popup.
- **39 — Guided Tour** is a separately planned, **larger full redesign**. The user expressly decided **NOT to combine Feature 39** with this work. **Do not redesign, rewrite, reorder, or extend walkthrough steps, tour overlays, selectors, tour lifecycle or onboarding.** Preserve the existing “Take a guided tour” action in Help.

The user approved the proposal to **combine 36+37+38 in one handoff and keep 39 separate**. The visual direction for Help is *task-oriented, clear grouped sections, short text, subtle spacing/dividers, no giant technical paragraphs*. About copy should sound like a human-built project, not a generic product catalog.

**Strict scope:** visual/CSS consistency for the support page; textual + small presentation refinement inside the existing Help & About dialog. Nothing else. The screenshot examples are account-specific and should not be embedded in the public repository or used to hardcode user data.

## 2. Features 36–37 — support background follows selected theme

**Verified source facts on `main`:**
- `templates/support.html` already renders `<html data-theme="{{ preferences.appearance }}">` and loads `static/themes.css` + `static/support.css`.
- `feedback_support.py` gets the authenticated user's account and passes `safe_preferences(account)` to the support template. There is no need to modify how the theme is read from the account.
- `static/support.css` sets `body { background:var(--bg,...); }` without the special TARVX Stealth landscape.
- `static/tarvx.css` currently scopes the mountain treatment to `.tarvx-chat-page` and `.tarvx-dashboard-page` only; Support doesn't load that stylesheet. On the chat page, layers are a dark gradient plus `tarvx-landscape.webp` bottom-centered, cover/fixed, and the normal base background variable.

**Required:**
1. When account's current theme is `tarvx`, Feedback & Support should display the **same dark mountain landscape and comparable gradient intensity/position/viewport fill as TARVX Stealth chat**, not merely the base `--bg` color. Keep the page legible on top of it.
2. Apply equally to **Report an Error** and **Share Feedback** modes, to the initial `/support` route, supported `/support/context` recovery entry and the completed/confirmed-receipt dialog lifecycle. Background must not disappear when changing tabs, reloading, scrolling, or returning to a clean form.
3. For the other six saved themes (`dark`, `light`, `espresso`, `aqua`, `forest`, `plum`) preserve the **current existing theme colors and backgrounds**; no universal wallpaper.
4. **Preserve support page structure**: existing ~720px layout, header, Back to Chat, category tabs, inputs, diagnostics consent, error messaging and success confirmation. Do not redesign the form, add a chat sidebar or create a new dashboard.
5. Implement as **small support-scoped CSS/template changes**. Prefer styling `html[data-theme="tarvx"]` + an explicit Support page body class or equivalent narrow selector in `static/support.css` (which already loads for Support). Use existing asset `static/tarvx-landscape.webp`; do not duplicate or commit new wallpapers. If factoring shared styles is safer, keep the diff minimal and avoid changing how the chat and dashboard currently look.
6. On mobile and short screens, avoid wallpaper tiling, bright seams, missing fallback color, blank overscroll or form background contrast problems. The wallpaper is decorative, not interactive. No unnecessary animations.
7. No changes to support API payloads, CSRF, privacy, forms, validation, rating, report types, error classification, diagnostics, rate limits, idempotency, submission receipt/retry or database schema. The appearance mismatch is not a request to rebuild Features 36 or 37.

## 3. Feature 38 — rewrite Help as a clear, current feature guide

**Verified current UI:** `templates/index.html` includes `#help-about-dialog` with **Help** and **About** buttons and `.help-about-content`. `static/onboarding_help.js` already handles tab switching, opening from the account menu, guided-tour actions (via existing code), Close/Escape and focus return. `static/style.css` contains modal size/scrolling/theme styles. Keep this same dialog: **no new route/modal and no extra layer over it**.

**Design and content direction:**
- Retain the title **Help & About**, current two tabs, Close, accessible scroll region and existing guided tour button with its handler. Do not change its destination or transform it into a redesigned Feature 39 tour.
- Rewrite the Help body with **short, plain-language, scannable task-oriented sections** rather than one long series of technical implementation details. Prefer subtle section titles, a brief description, compact spacing or a restrained divider; use small icons sparingly if useful, no colorful cards or heavy redesign. A few optional semantic `<details>` disclosures may hold truly technical caveats; make basic instructions readable without expanding everything.
- The approved outline is:
  1. **Getting started**: start a chat/starter prompt, pick model, send, explore; keep existing “Take a guided tour” control.
  2. **Conversations & Projects**: search and search-result highlights, new/chat history, rename/pin/archive, Projects/Memory and drafts—describe existing data limitations accurately (drafts are per browser-tab, not cross-device sync).
  3. **AI Models & Fallback**: concise difference between model choice and backup plans, link users conceptually to **Tools → Models & Fallback**, mention quota/availability; no fragile or misleading provider counts/claim that automatic fallback includes Gemini. The reviewed current text states Auto chooses eligible non-Gemini models; preserve that truth unless implementation inspection finds changed behavior.
  4. **Messages & Productivity**: copy, regenerate, response versions, edit/delete sent prompts, search and exports; optional succinct mentions of prompt assistance/quick prompts, navigation and keyboard shortcuts where actually implemented.
  5. **Audio Features**: current Voice Input (up to **60 seconds**, transcription becomes editable draft, never auto-sent) and Read Aloud (where supported, normal safeguards/limits). **Verify real limit from the branch**; `main` may still have 1,200 characters and Phase 4 separately plans 3,000. Do NOT hardcode Phase 4's 3,000 limit as live until it is merged. If uncertain, omit exact Read Aloud character limit; retain accurate high-level behavior.
  6. **Personalization & Settings**: themes, response tone, welcome messages and where they can actually be managed. `main` currently has the voice model in Settings and full tone/theme/welcome controls in Dashboard → Profile. Feature 35 separately plans a richer Settings modal but is **unmerged**; do not falsely claim it is live on this branch. Describe current navigation accurately and keep text readily amendable after its later merge.
  7. **Support & Privacy**: how to report an error/share feedback via account menu; do not include private prompt content, credentials/API keys or promise a personal reply; note that AI output should be checked for important information.
- **Priority is clarity over completeness**: a few small paragraphs or simple grouped rows, not exhaustive documentation of every possible feature or backup-limit edge case. No fabricated settings, features, providers, workflow steps, release status, statistics or account-sync guarantees.
- Leave the dedicated keyboard shortcuts guide under Tools as the place for **all** shortcuts. Briefly mention `Alt + /` and Enter/Shift+Enter accurately; **do not duplicate its full list** or redesign keyboard shortcuts in this task.
- If link-style navigation to existing pages (Dashboard, Support or Tools) is added, make sure controls are real and safe, not decorative/dead links; avoid new JS mechanisms if simple informative text is sufficient.

### Integration with pending independent work

At preflight, **Phase 4 Audio & Productivity**, **Phase 5 Feature 32 Auth**, **Feature 33 Dashboard**, and **Feature 35 Settings** are on separate feature branches. Feature 39 tour redesign is not part of this handoff. **Do not merge/cherry-pick their branches or include their pending work**. The Help text must describe features truly available in this branch and remain robust to future integration; report any copy that will need updating after subsequent merges rather than claiming unfinished UI exists.

## 4. Feature 38 — About tab text and light visual polish

Use the user's approved direction: **stronger and slightly casual, with a personal human-built quality**, not stiff marketing or made-up organizational claims.

Recommended copy (may adjust punctuation only to fit the UI; preserve the tone):
- Heading with existing mark: **TARVX — AI API Playground**
- Short lead line: **One workspace. Multiple AI models. Your way of working.**
- Core introduction: **“TARVX is an AI playground built for people who want more control over their AI experience. Chat with different models, organize conversations, work with projects, and explore ideas—all in one focused workspace.”**
- Personal origin/story: **“What started as a hands-on development project continues to grow through experimentation, feedback, and plenty of refinement. The goal is simple: make powerful AI tools feel practical, organized, and enjoyable to use.”**
- **Built with**: retain the actual existing Python/Flask/Gemini/GroqCloud/OpenRouter/Supabase PostgreSQL/Jinja2/HTML/CSS/vanilla JavaScript technology list, consistent with checked code.
- **Explore the project** / **View TARVX on GitHub**: keep existing exact repo link `https://github.com/FunDood155/ai_api_playground`, with safe external-link attributes.

Styling: improve lead hierarchy, paragraph line length, contrast, heading spacing and narrow-screen wrapping. Keep TARVX logo, modest panel dimensions, current Help/About switch and the understated theme-aware look. A single compact scroll region is fine; no splash art, badges, large animation or whole-chat redesign.

## 5. Preserve existing UX, security and accessibility

- Do not touch `static/walkthrough.js`, `static/walkthrough_steps.js`, `templates/_walkthrough.html`, tour backend, tour status, prerequisites or tour onboarding behavior. **Feature 39 comes after its own user report.** The Help guided-tour button remains linked to the existing tour exactly as before.
- Preserve account-menu Help/About launch and the keyboard `Alt + H` contract expected from Phase 4, Close/Escape, native dialog trapping, focus restoration, default Help tab, no cross-dialog overlap, and Help/About toggle state.
- Maintain correct accessibility of any newly introduced disclosure, lists, headings, links, role/label behavior and focus. Avoid replacing clear semantic HTML with clickable non-button boxes.
- Maintain all seven TARVX themes with readable backgrounds/foregrounds and compact layout at desktop, ~768px, 390px and 320px. At short heights or 200% zoom, Help content should scroll *inside the dialog* while header/tabs/Close remain accessible; Support form should remain keyboard accessible.
- Do not change user data, session CSRF logic, ownership or API authorization; use only existing style tokens and installed CSS/JS. No new framework/library/database migration/dependency.

## 6. Likely files and change boundaries

Inspect latest relevant files again before implementation:
- **Support UI:** `templates/support.html`, `static/support.css`, and **read-only reference** `static/tarvx.css`/ `static/themes.css` for the existing TARVX mountain-gradient recipe. If a tiny shared style change is necessary, limit it to Support-scoped behavior.
- **Help/About UI:** `templates/index.html` (Help & About dialog content only), `static/style.css` (only Help/About selectors), `static/onboarding_help.js` (do not alter unless tiny compatibility repair is actually necessary).
- **Tests:** `tests/browser/feedback_support.cjs` for background consistency and themes; the existing browser guide/Help coverage in `tests/browser/walkthrough.cjs` and `tests/browser/keyboard_shortcuts.cjs` as relevant; targeted theme tests `tests/test_themes.py` and support tests `tests/test_feedback_support.py`.
- **Docs:** small updates to `docs/feedback-support.md` or an existing relevant Help doc if necessary. Do not modify walkthrough-specific docs to imply Feature 39 redesign has happened.

**Do not modify:** Support backend `feedback_support.py`, Support JS `static/feedback_support.js`, privacy/security/limit logic, chat messaging, AI model logic, profile/settings/dashboard modules, migration scripts, account menu layout, unrelated responsive CSS, external assets, guided-tour source files. If backend or migration change appears necessary, stop and report why rather than expanding scope.

## 7. Required focused acceptance and verification

Mark each acceptance item **PASS, FAIL or NOT RUN** with concrete evidence; don't make global “all good” claims without checks.

| ID | Test/acceptance requirement |
| --- | --- |
| U01 | TARVX Stealth Support uses **matching chat mountain + dark overlay** instead of plain background, in Report an Error, Share Feedback and contextual Support entry |
| U02 | TARVX wallpaper persists across scrolling, tabs, page refresh, successful receipt modal and clean form; background doesn't obscure forms |
| U03 | Six other themes preserve their own original Support backgrounds/colors, with no wallpaper bleeding into them |
| U04 | Existing Support forms/buttons, field validation, consent/diagnostics, correct submit and receipt/recovery behavior remain intact |
| H01 | Help is rewritten into the approved compact task-oriented outline, with clear readable headings/spacing and relevant currently implemented features |
| H02 | No stale, misleading or unmerged Phase 4/5 claims in Help; current Voice limit, drafts, model fallback and saved settings are accurately explained |
| H03 | About is warmer and more personal, with strong lead, factual technology list and working GitHub link |
| H04 | Existing Help/About switch, Close, Escape, initial Help tab, keyboard focus, scrolling and account-menu launcher still work |
| H05 | Existing **Take a guided tour** works exactly as before; tour implementation is unchanged; no Feature 39 redesign attempted |
| H06 | TARVX and other themes, narrow mobile/short desktop/zoom layouts remain readable, accessible and free of clipping / unexpected overflow |
| S01 | No changes to database, CSRF, authentication/ownership, Support API privacy semantics, backend/personalization/tool logic or unrelated chat features |

**Run actual available tests:**
- Focused Python test runner or explicit `tests/test_feedback_support.py`, `tests/test_themes.py`, and `tests/test_walkthrough.py`/related as appropriate.
- Browser `node tests/browser/feedback_support.cjs`, and relevant `node tests/browser/walkthrough.cjs` for Help/Guided Tour, `node tests/browser/keyboard_shortcuts.cjs` for launcher/keyboard integration where relevant. Update/add focused assertions for TARVX-only landscape and Help/About text/semantics without locking tests to exact long copy.
- Inspect actual rendered screenshots for TARVX Support vs chat at desktop and mobile; view Help and About independently and test scrolling/keyboard. If a browser/Playwright runtime is unavailable, explicitly report **visual checks NOT RUN**, not PASS.
- Keep synthetic fixture test data only, with no user credentials, real chat content, or actual support submissions. Mocked test passes do not constitute a live Supabase test. User local screenshot review and actual application smoke tests are still required.

## 8. GitHub actions, approval and completion report

**Permission on receipt of the explicit Work prompt:** Read full handoff and current repository; use only the existing `feature/phase5_support_help_refinement` branch. Modify **only** approved Support styling/templates + Help/About content/scoped styles, focused tests/docs; run checks; review diff; **commit EXACTLY `refine support theme and help about` and push only `feature/phase5_support_help_refinement`**, then stop.

**NOT authorized:** modifying/pushing/merging `main`, merging or cherry-picking Phase 4 / other Phase 5 branches, creating/deleting branches, force-push, migrations, database operations, modifying backend Support functions or diagnostics, rewriting Feature 39 guided-tour content/source, adding new features or dependencies, redesigning entire app/page.
**Important:** Handoff-file commit is separate from implementation commit and does not itself grant permission to edit source. Final review, local testing and merge approval remain user-controlled.

Completion report must include target branch, implementation commit SHA/link, changed file list, per-item U01–S01 status, executed tests/results, screenshots or visual verification limitations, unresolved integration/content caveats, and any local tests the user should run. **Stop after pushing; do not self-approve or merge.**
