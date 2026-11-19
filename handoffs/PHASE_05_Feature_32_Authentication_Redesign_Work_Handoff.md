# TARVX — Phase 5, Feature 32: Login & Registration Redesign — Work Handoff

**Status:** User-approved handoff preparation, NOT implementation. Work may implement only after the user sends the accompanying explicit Work prompt.
**Repository:** `FunDood155/ai_api_playground`
**Verified base:** `main` at `41be4079959e7b2a5efe0d0d74633129e355bf9d` (verified 20 November 2026; recheck before Work edits)
**Existing target feature branch:** `feature/phase5_auth_redesign` — this branch contains the handoff and design image; do not create another branch.
**EXACT implementation commit message:** `redesign phase 5 authentication pages`
**Scope:** One combined, narrowly scoped visual redesign of both public Login and Register pages, with Logout functionality preserved and regression-checked. No auth/backend feature work.

## 1. Approved login visual reference — required

The user explicitly chose this final visual concept after multiple rounds of feedback. **Open the attached screenshot below before editing any HTML/CSS**. It is the visual acceptance source for desktop proportions, mood, layout, typography, rounded framing, colors, and details.

![USER-APPROVED TARVX LOGIN REFERENCE — branding left, form right, subtle navy-charcoal background, rounded outer panel, muted steel-blue accents](assets/PHASE_05_Feature_32_Approved_Login_Reference.webp)

[Open/download reference image](assets/PHASE_05_Feature_32_Approved_Login_Reference.webp)

This repository copy is a compressed and resized visual reference of the exact user-uploaded screenshot (same composition and appearance; original screenshot was 1678×937). It is **reference documentation only**, not an in-app background/image. **Recreate with responsive HTML and CSS, not a screenshot overlay.** The existing TARVX branding SVG assets are authoritative for the actual mark/wordmark; do not imitate or replace them with the approximate generated logo in the reference.

### Non-negotiable two-page mirror

- **Login:** branding/product-info section on LEFT; login form on RIGHT, as pictured.
- **Register:** the **same exact visual language**, horizontally **flipped**: registration form on LEFT, branding/product-info section on RIGHT.
- On desktop both sides are contained within one unified, centered, polished two-panel surface with **clearly curved/rounded outer edges and rounded corners**, fine subdued outline, subtle separation, and dark inner backgrounds matching the overall TARVX auth theme.
- Keep two pages coherent. Do not move both forms to the same side or redesign registration in an unrelated style.
- **No fighter jets, pilots, people, mountains, stock imagery, scenic artwork or giant illustrations** anywhere on these auth pages. Remove the existing `tarvx-auth.webp` image from their rendering, but do not delete shared/legacy static assets unnecessarily.

## 2. Approved style and content

**Color:** Dark charcoal/navy-black, not full black; materially **less blue** in the branding panel than the earlier concept. Use very subtle slate/blue light accents and gradients, not saturated/glowing blue everywhere. The outer background must coordinate with the panel and the app's TARVX/Stealth identity; rounded card must not look like a foreign rectangle pasted over a different wallpaper.

**Blue accent placement:** mainly the tasteful metallic/steel-blue gradient on primary Log in / Create account buttons; blue for Register / Log in text links, small brand/line highlights and understated focus states. Keep typography predominantly white/off-white and supporting copy muted gray. No harsh neon, intense blue fog or broad blue panel fill.

**Desktop composition:** Similar to screenshot: spacious centered card, roughly balanced left/right halves, strong but quiet frame radius, thin cool-border, ample breathing room, clear vertical alignment. On login, panel shows brand mark + wordmark at top, subtle short blue rule, heading **“Your AI workspace, organized.”**, short description such as **“A unified space to chat, create, and build with AI — keeping your ideas, tools, and work in sync.”**, and compact subtle display-only feature chips **AI Chat** and **Projects**. Keep features as truthful visual descriptors, not misleading clickable destinations. Use restrained thin decorative curves/diagonal shapes and minimal glow as in reference; don't make the panel mostly blue.

**Login form side:** Headline **“Welcome back”**; secondary copy **“Log in to continue your conversations.”**; clearly labeled **Username** and **Password** fields with subtle existing-style icons and functioning password-visibility button; wide rounded **Log in** button with small arrow if suitable; below **“Don't have an account? Register”** with link accent. Match screenshot form rhythm and overall sizing. Actual labels must remain accessible even if the visual design emphasizes placeholders.

**Registration form side:** Mirrored composition with **“Create account”** or **“Create your account”**, appropriate short subtitle, Username/Password fields, existing password rules hint, matching blue button **Create account**, and existing **“Already have an account? Log in”** link. Keep register card size balanced despite its additional password hint. Use the same branding block and copy on right.

**Responsiveness:** At tablet widths allow sensible proportional resizing and text reflow without cropping. On mobile/small screens prioritize the form, retain recognizable TARVX branding within a compact header/short introduction, and avoid two tiny columns or large forced artwork. The two desktop panels must remain mirrored; mobile can stack/condense rather than create side-scrolling. Avoid clipped focus rings, overlapping text and buttons, blank expanses, or content inaccessible to keyboard.

**Accessibility/performance:** Respect readable contrast, labels, tab order, visible focus/hover/pressed/disabled states, zoom up to 200%, reduced-motion preference, keyboard/mobile touch targets. Use existing CSS/Jinja/vanilla JS. Prefer CSS shapes/gradients and existing branding SVG, not large new images, fonts, frameworks or animation dependencies.

## 3. Authentication and behavior MUST remain unchanged

This is a **visual-only frontend redesign**:
- Keep the current Flask login/register/logout routes, redirects, validation, session lifecycle, password hashing, rate/validation/security rules, CSRF handling, server ownership/isolation, and the same actual form fields/name attributes and POST semantics. **Do not change backend authentication code, schemas or SQL.**
- `static/auth_forms.js` already supports password show/hide, pending-submit indicator, one in-flight POST, in-place error handling, retaining typed form values on rejection, refreshing a rejected CSRF token and same-origin redirects. **Preserve all behavior** rather than rewrite its logic; change JS only if absolutely necessary for compatibility, not as a new feature.
- Password content must never be copied to HTML attributes, logs, error responses, local/session storage or a query string. Error messages must remain visible and readable in the new card without moving key controls out of reach.
- Preserve registered username length limit, password min/max constraints, native form support when JS is disabled, autocomplete identifiers, username retention behavior, and accessibility semantics. Preserve successful register→login and login→chat navigation. Logout still logs out and remains unmodified.
- No password reset, OAuth, MFA, account verification, remember-me, new form fields, dashboard changes or login API changes in this handoff.

## 4. Inspected source and likely files

Reinspect current branch and relevant files first. Expected changes are limited to:
- `templates/login.html` — reorganize branding, login form markup to achieve screenshot layout.
- `templates/register.html` — matching **reversed** section order / CSS layout, same shared appearance.
- `static/style.css` (scoped `.auth-page` styles) and `static/tarvx.css` (scoped auth branding/background overrides) — coordinated, narrow visual changes. A narrowly scoped new CSS file is acceptable only if it prevents cascade conflicts; otherwise prefer existing styles.
- `tests/browser/auth_smoke.cjs` — update obsolete geometry/image expectations and extend visual + behavioral tests as needed.
- Touch `static/auth_forms.js` only if required for the approved presentation, and preserve all current behavior. No backend edit.
- Do not edit/delete legacy `static/tarvx-auth.webp`, `static/auth_mountains_*.png`, source theme files unrelated to auth, chat composer, desktop sidebar, dashboard, settings, or other phases.
- This handoff's attached `.webp` asset is **only** the design reference; it is not a runtime dependency.

Existing live code at the inspected `main` uses `templates/login.html`, `templates/register.html`, `static/auth_forms.js`, and auth selectors across `static/style.css`/`static/tarvx.css`; existing browser auth coverage is in `tests/browser/auth_smoke.cjs`. Align with the actual checked-out branch; do not assume old screenshots prove the running code.

## 5. Focused acceptance and tests

1. **Desktop rendered screenshots (mandatory when browser is available):** Compare actual login page against attached approved image: content positions, spacious margins, rounded outer card, reduced blue, subtle decorative wave, consistent form column and clean typography. Check register is the same visual concept with **form left + branding right**, not a different design. Capture/inspect both screenshots if possible; if browser/screenshot runtime unavailable, mark visual check **NOT RUN** rather than claiming it matched.
2. **Responsive:** Test both pages at roughly desktop (1366px), tablet (768px), mobile (390px and 320px). No unwanted horizontal scroll or clipping; form accessible at zoom; links, buttons and focus visible. Both routes must render all required fields and branding.
3. **Form behavior:** Validate CSRF present, password reveal/re-hide, tab order, Enter/submit, pending spinner/disabled state, rejected credentials and register validation preserve form entries, no reflected/persisted password, single POST despite rapid clicks, network failure and expired CSRF recovery, same-origin redirects and register/login links.
4. **Security and regression:** Exercise existing targeted auth/server/security tests where runnable, along with `tests/browser/auth_smoke.cjs`; verify logout still works. No database changes, live credentials, server-key exposure, new auth behavior or migration.
5. **Completion truth:** Provide exact tests executed and pass/fail/not-run results; mocks are not proof of live Supabase auth. Actual final UI acceptance remains with the user's local screenshots. If the render looks substantially different from reference, adjust within approved visual scope and rerun focused checks; if a key conflict demands unrelated changes, stop and report.

## 6. Authorized implementation actions (only when user sends Work prompt)

Use the **existing** `feature/phase5_auth_redesign` branch with this handoff+image already committed. Recheck branch HEAD first. Work may edit only approved frontend templates, scoped styles, directly related tests (and minimal compatible documentation), then **commit exactly `redesign phase 5 authentication pages` and push ONLY `feature/phase5_auth_redesign`**. Return full implementation SHA/link, files changed, behavior kept, tests performed/not run, visual screenshot evidence and any open concerns. **STOP after pushing; do not merge.**

**Explicitly NOT permitted:** Modify or push to `main`, merge/rebase unrelated branches, create/delete branches, force-push, run migrations, alter production/database/auth logic, change secrets, add dependencies, refactor unrelated files or implement other Phase 5 features. Handoff/image commit itself does not authorize implementation. Main Chat will review Work's report and user's local browser acceptance, and integration needs separate explicit approval.
