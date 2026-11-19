# TARVX — Phase 5, Feature 33: Dashboard Usability & Presentation Refinement

**Handoff status:** User-approved PREPARATION ONLY; this file does not authorize implementation until the user submits the matching Work prompt.
**Repository:** `FunDood155/ai_api_playground`
**Verified base:** `main` at `41be4079959e7b2a5efe0d0d74633129e355bf9d` (`merge phase 3 dropbox attachment`). Recheck both branch heads before implementation.
**Existing implementation branch:** `feature/phase5_dashboard_refinement` (contains this handoff; use this branch only).
**Implementation commit message — EXACT:** `refine phase 5 dashboard usability`
**Delivery:** ONE combined Feature 33 implementation, one focused commit/push, followed by Main Chat review and the user's local acceptance.

## 1. Goal, source evidence and approved boundaries

The user reviewed six current TARVX dashboard screenshots. Existing **Overview KPIs and charts, Analytics charts/tables other than the named areas, and the Activity heatmap/records/history otherwise look good**. The problem is duplicated, oversized usage summaries, a lengthy 50-row attempts table, text-heavy model/fallback summaries, opaque data-coverage terminology, and machine-readable dates in Activity highlights.

**The user's explicit choice is ONE handoff covering all agreed Feature 33 refinements, not separate subhandoffs.** All changes must be completed and individually verified. Do not omit the lesser UI adjustments just because the others work.

The screenshots contain account-specific activity data. **Do not copy/publish private screenshots or hardcode their numbers into public repository files.** Treat the following requirements as the complete visual/functional description; render and capture synthetic/offline screenshots where possible.

**Strictly untouched:**
- Feature 34: Profile & Account Preferences — user says it looks excellent.
- Admin tab/panel — deliberately postponed.
- The existing Overview dashboard outside the two bottom usage panels.
- The rest of the Activity tab outside the named date display and duplicate panels.
- Unrelated app behavior, provider selection/fallback routing, auth, billing/quota, exports' payload semantics, database schema, stored data, or user ownership.

## 2. Overview — make response-regeneration and edited-prompt usage useful

At the inspected `templates/dashboard.html`, the two sections are rendered in a loop **after** the entire tab `if/elif` structure (roughly lines 529–540). This causes the same cards to recur on Overview, Analytics and Activity.

**Required:**
- Show exactly one **Response regeneration usage** summary and one **Edited prompt generation usage** summary **only on Overview**. Remove these two duplicated footer sections from Analytics, Activity and any other tab without deleting their data, formulas, API output, or historical record handling.
- Replace each current large, sparse full-width panel with a **compact, clean dashboard card**. On desktop, two adjacent equal-height cards; on narrow screens, stack naturally. Don't create a large new chart or fake trend.
- Each card clearly presents the four **already available** measures, using real current values: **Requests**, **Saved versions**, **Recorded model attempts**, **Known tokens**. Counts should be readable and aligned; retain distinction between request count and successfully saved versions.
- Keep existing selected-date-window semantics. Explain that these are recorded regeneration/edit generations and are separate from ordinary chat-turn totals/charts (avoid double-count claims).
- Move verbose repeated disclaimers into **one small, accessible expandable "How these are counted" explanation** near/below both cards. Include missing-token/reporting caveats (including `without_token_totals`) in a readable form; the explanation must not quietly treat unavailable metadata as zero or promise all historical activity is represented.
- Honor empty/zero/missing states. Do not alter `regeneration_usage` calculations or its query/ownership guards. It is acceptable for the backend to continue loading those stats on other tabs if that avoids unrelated logic changes; the visual duplication must be gone.

## 3. Analytics A — recent model attempts default 10, progressively reveal up to 50

**Current:** `dashboard_metrics.py` `build_dashboard(...)` already sorts and bounds `attempt_rows` to **at most 50**; `templates/dashboard.html` renders every row. Preserve model/date/status/time columns, UTC timestamp semantics, chronological newest-first order, existing period filter and server-side ownership.

**Required behavior:**
- Display at most **10** attempt rows on initial Analytics render (or all rows if fewer than 10).
- Below the table, display a compact, keyboard-operable **Show 10 more** control when more loaded records exist. Each activation reveals the next 10: 10 → 20 → 30 → 40 → 50, capped at the number actually available. Never fabricate rows or assume there are 50.
- Add **Show fewer** (return to first 10) or equivalent clean collapse affordance after expansion; preserve row order. Provide an unobtrusive, truthful count, e.g., `Showing 10 of 27 recent attempts`. Explicitly communicate these are the *up to 50 currently retrieved* attempts for the chosen period, **not every historical attempt**.
- Use an in-page enhancement (prefer tiny vanilla JS in existing `static/dashboard.js` or equivalent; no new backend endpoint, DB paging, dependency, network call, or separate time filter).
- Ensure hidden rows are genuinely removed from visual and keyboard navigation (not just dimmed), screen-reader count updates are sensible, and empty-state row persists for zero attempts. Avoid table layout or scroll glitches on mobile. If JavaScript is disabled, the server-rendered table must remain accessible and truthful (it may show all 50 rather than leaving hidden data inaccessible).
- Preserve the exact existing 50-row bound for Analytics; **CSV/JSON exports are independent**, and their content/payload limits must remain unchanged.
- Update the old `Up to 50 most recent ...` helper line to a concise truthful explanation matching the new control. Do not relabel this as a seven-day filter.

## 4. Analytics B — simplify two existing model/fallback panels

Affected existing `Preferred model selection`, `Fallback effectiveness`, and its nested `Most-used backup models` section.

**Preferred models:**
- Preserve every model label and recorded request count; show tidy, compact rows with right-aligned values and **subtle proportional bars** if practical without extra dependencies. Bars must use the *existing count data*, not invented averages/quotas. Treat zero total / missing metadata safely.
- Reduce text clutter to a short plain description or accessible disclosure. Keep the comparison meaning (preferred vs actual model shown elsewhere) accurate; do not conflate preference with final model selection.

**Fallback effectiveness:**
- Present readable, concise core metrics: **Model switches** (`stats.fallback.events`), **Requests with multiple attempts** (`multi_attempt_requests`), **Successfully recovered** (`rescued`), and **Total attempts** (`attempts`). Favor compact statistics/tiles/rows, not a dense text paragraph.
- Keep `Most-used backup models` as a short, clearly labeled ranked list with the existing **attempt** counts, including unsuccessful attempts as the code does today. Do not reclassify them as successful replies or assume every multi-attempt request is a model switch.
- Prefer a brief `What these mean` disclosure for nuances rather than long always-visible explanations. Preserve legitimate no-data states, long model names, the current math/selection semantics and responsiveness.
- Keep the existing two-panel presentation (side by side on desktop; stacked on mobile), with theme-token styling, readable contrast and no excessive decorations.

## 5. Analytics C — clarify Reports and Tracking Coverage

The user finds the existing card confusing although the functions themselves work; **retain the functions and improve discoverability and explanations**.

- Rename the UI heading from `Reports and tracking coverage` to **`Data completeness & exports`** or a near-equivalent plain title.
- Explain near the metrics, **clearly and briefly**, that a fraction such as `57 / 57` means **57 of 57 completed AI responses in the selected period have that specific recorded metadata**, NOT provider quota or remaining requests. This is a *meaning example*, not literal data to display; all counts must be dynamic.
- Retain distinct coverage types **Actual AI models**, **Token counts**, **Generation times**. Display accurate numerator/denominator and progress bars with accessible labeling; handle zero response denominator without division by zero or deceptive `100%`. Preserve any unavailable/unknown historical metadata meaning; don't treat missing as known zero.
- Place **CSV report** and **JSON report** controls logically and add one-line, accurate format hints (CSV = tabular request metadata; JSON = structured usage/report metadata, including additional included fields as implemented). Preserve selected window, custom `from`/`to` values and existing download behavior.
- Keep existing `Performance trends and reporting notes` data in a small disclosure, with a clearer heading such as `Trends & reporting details`, and maintain caveats on prior-period comparisons and UTC dates.
- Keep the honest quota statement **Remaining API quota: Not tracked**, but make it unobtrusive and not confused with metadata coverage. Do **not** add quota estimation or new tracking.
- Do not alter `/dashboard/export` CSV columns, formula-injection guards, JSON structure, privacy exclusions (no prompt/reply bodies), authorization or file names; no new export format.

## 6. Activity — only two readable dates and remove duplicate summaries

- Change the **Most active day** highlight from ISO string (`YYYY-MM-DD`) to a readable **weekday/day/month/year** presentation such as `Thu, 15 Oct 2026`.
- Change **Most active week** from ISO week code (`YYYY-Www`) to the **Monday–Sunday date range**, e.g., `12–18 Oct 2026`; include years where crossing months/years makes that necessary. Use true ISO week semantics, including week 1 crossing calendar years and week 53 when valid; do not simply concatenate arbitrary string slices or assume the ISO week’s calendar year.
- Maintain **UTC** semantics and the exact existing busiest-day/week selections and prompt counts. Preserve `Unavailable`/empty fallbacks. A *small pure formatter helper* is permissible if Jinja alone cannot safely format the dates; no historical record mutation.
- Do not change the Activity heatmap, recent-conversations UI, record categories, any other highlighted stats, or their calculations.
- Remove the already described duplicate regeneration/edit summaries from Activity (Overview remains their single UI home).

## 7. Implementation guardrails and likely files

**Latest inspected baseline:** `templates/dashboard.html` (all named display sections), `static/dashboard.css` (scoped dashboard/Analytics/Activity styles), `static/dashboard.js` (client-side enhancement candidate), `dashboard_metrics.py` (currently computes `attempt_rows[:50]`, immutable stats semantics), `app.py` (routes `/dashboard` and `/dashboard/export`), `tests/browser/dashboard_loading.cjs`, `tests/test_dashboard.py`, `tests/test_activity.py`.

Prefer **HTML/Jinja + dashboard-scoped CSS + a small vanilla-JS enhancement**. If date formatting needs pure server-side formatting, adjust only a narrowly scoped helper in the existing dashboard module; document why. No redesign of the backend metrics engine, no new endpoints or database interactions if avoidable. Do not touch `app.py` unless absolutely necessary within this scope; if backend behavior requires unrelated change, stop and report to Main Chat.

Preserve server-side ownership, archived/historical records and missing metadata, stored period filter behavior, all seven application themes as actually supported, all dashboard charts, accessible forms/table, responsive scrolling and user preferences. Never hardcode user screenshot values, real usernames, model preference data or secrets. Do not assume a committed migration has been applied.

**Cross-branch independence:** Auth redesign is on `feature/phase5_auth_redesign` and Phase 4 is on `feature/phase4_audio_productivity`; neither is merged into the inspected `main`. This Feature 33 branch starts from the inspected `main` and must not merge, cherry-pick, rebase onto, or edit those other branches as part of this task. Stop if concurrent changes create a material collision.

## 8. Required acceptance checklist and focused verification

Work must check **ALL** the following individually and report each PASS / FAIL / NOT RUN with evidence:

| ID | Acceptance criterion |
| --- | --- |
| O1 | Overview retains unchanged existing KPIs/charts and displays both compact usage summaries in **two columns desktop**, one column mobile |
| O2 | Both summaries show correct live requests/saved/attempts/known tokens and one expandable explanation; no fabricated counts or erased unknowns |
| O3 | Regeneration/edit summary panels **do not appear** on Analytics, Activity, Profile or Admin |
| A1 | Recent attempts default to first 10 (or fewer if fewer exist), preserve latest-first ordering, original columns and selected period |
| A2 | Show 10 more steps correctly to max 50/available; Show fewer resets; empty state and zero/under-10 cases work; count is accurate; no JS accessibility regression |
| A3 | Preferred model and fallback panels are compact, truthful, complete, with long labels/mobile and no-model states |
| A4 | Fallback events/multi-attempts/recoveries/backup attempt counts keep original separate meanings |
| A5 | Reports panel clearly explains fractions and formats; CSV/JSON exports and date filters are unchanged; unknown quota remains untracked |
| T1 | Most active day displays readable weekday/date/year; most active week displays correct ISO Monday–Sunday range including year boundaries |
| T2 | Activity heatmap, personal record counts, recent conversations, unchanged layout and UTC semantics still work |
| P1 | Profile and Admin panels unchanged; no collateral dashboard header/theme changes |
| S1 | Auth, ownership isolation, missing historical metadata, safe CSV/JSON exports and all relevant existing statistics remain intact |

**Tests to run when tools are available:** Focused Python tests `tests/test_dashboard.py`, `tests/test_activity.py` and relevant export/authorization tests; `node tests/browser/dashboard_loading.cjs` with the repository's existing test harness; add/update focused browser assertions for 10→20→... row visibility, empty case, tab-specific summaries, report controls, and mobile/themed layout. Test complex ISO date formatting including year boundaries separately. Verify HTML/Jinja render on all tabs without template errors. If practical, run the broader related regression suite and inspect rendered screenshots for desktop, tablet and mobile across supported themes.

**Testing truth:** Source inspection is not a browser test; mocked unit tests do not prove real Supabase operation. If the browser harness is unavailable, mark rendered UI checks **NOT RUN**, do not claim visual acceptance. Do not require or access real user data or secrets to test.

## 9. GitHub authorization, Work execution and completion report

This Markdown handoff's own preparation commit **does not grant implementation permission**. Only the user's subsequent submission of the short Work prompt activates these actions:

- Recheck branch HEAD, file contents and related previous commits, then implement the **full combined Feature 33 scope** on the existing `feature/phase5_dashboard_refinement` branch.
- Edit only directly required dashboard templates/styles/JS, narrowly relevant pure helper if necessary, tests and documentation.
- Run focused tests and UI checks when supported, review the final diff, then **commit exactly `refine phase 5 dashboard usability` and push ONLY `feature/phase5_dashboard_refinement`**.
- Report branch, full commit SHA/link, modified files, O1–S1 acceptance status individually, tests passed/failed/skipped/not run, screenshots/visual verification, residual risks, and local user tests still needed. **Stop after pushing.**

**Not authorized:** edit/push/merge `main`, merge another feature branch, create or delete branches, force-push, execute migrations, modify database records/schema or admin functionality, modify Profile, change auth/routing logic, add dependencies, alter exports' contracts, implement Feature 34 or other roadmap items. Final acceptance/merge requires user authorization after Main Chat review and local verification.
