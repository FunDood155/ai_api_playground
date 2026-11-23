# TARVX HANDOFF — UI-2026-11-23-01: Remove auth branding accent line

**Status:** Ready for Work  
**Repository:** `FunDood155/ai_api_playground`  
**Reviewed:** `main` at `e2932eb956a2153a6d99585b4ac5e4e2d585462b`; existing Work branch `feature/ui-redesign` at `dd782a1c395e8793f76a9f6c09df02cd411dbc0d` (recheck latest before editing)  
**Work branch:** `feature/ui-redesign` — use the existing branch; do not create another branch  
**Required implementation commit message:** `remove auth line`

## 1. Objective
Remove the **short horizontal light-blue decorative line underneath the TARVX logo** in the branding panel on **both Login and Register** pages, as indicated in the user's screenshots. This is a visual-only change.

## 2. Scope and relevant files
- Confirm the source in `static/tarvx.css`: the shared `.auth-intro::before` rule currently draws a 42px × 2px blue bar.
- Remove that decorative line. Keep the logo, headline, descriptive text, form and card visually balanced. Make only minimal spacing adjustments if removal leaves an awkward gap.
- `templates/_auth_identity.html`, `templates/login.html` and `templates/register.html` are references for the shared layout; edit them only if genuinely necessary.
- Do **not** redesign the auth pages, add other decorative elements, or modify unrelated UI. Preserve any existing unrelated content on `feature/ui-redesign`.

## 3. Acceptance criteria
- No short blue line remains below the TARVX logo on **either** auth screen.
- Logo alignment, heading position, typography, forms and responsive layout remain clean and functional.
- Both desktop and narrow/mobile layouts behave as before apart from removal of the line.

## 4. Security and compatibility
No changes to authentication logic, sessions, registration validation, backend, API providers, user data, database, dependencies or deployment settings.

## 5. Authorized operations and stop condition
- **GitHub:** Inspect the latest `feature/ui-redesign` branch and reconcile current code. Implement only this UI fix on that **existing** branch; commit with the exact message `remove auth line`; push to `feature/ui-redesign` only.
- **Supabase:** No changes authorized.
- **Vercel:** No deployments or configuration changes authorized.
- **No PR, merge, direct application-code commit to `main`, force-push, history rewrite or unrelated cleanup.**
- **Stop after** the implementation commit has been pushed and its changed files verified.

## 6. Tests and verification
Check both Login and Register rendered UI, including desktop and narrow/mobile widths (e.g., 390px and 320px) if browser tooling is available. Check that the short accent line is gone, spacing is acceptable, inputs and buttons remain usable, and no other decoration is accidentally removed. Run any relevant, readily available auth UI checks. Report any unavailable checks as **NOT RUN**.

## 7. Completion report
Report branch, commit SHA, files changed, visual/test checks actually run and outcomes, confirmation of push, and any remaining manual verification. State explicitly that Supabase and Vercel were unchanged.
