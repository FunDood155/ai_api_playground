# TARVX — MODEL_02: Compact Models & Fallback UI and Correct Automatic Priority

**Status:** User-approved refinement scope. Work starts ONLY after the user submits the accompanying Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing implementation branch:** feature/ui_fine_tuning
**GitHub baseline inspected:** 68d4c3fb8a9bf3f9b96c35ee9f86b0faf5a311b6 (`polish message appearance and action icons`)
**Implementation commit message (EXACT):** `refine automatic and custom fallback controls`
**Cadence:** ONE integrated implementation and test cycle, one focused commit, push to existing feature branch only. User performs real local UI review and authorizes any follow-up refinement.
**Dependency:** MODEL_01 global fallback implementation (`fallback feature redesigning`) is present as commit `32b03e991087a3...`; UI_08 message appearance is present as `68d4c3fb...`. UI_09 loading/recovery is a QUEUED handoff, not a prerequisite; do not begin it during this task. Re-read actual latest HEAD before modifying anything.

## 1. User report and approved outcome

The user provided three real local TARVX screenshots of Models & Fallback in the existing right-side Tools drawer and composer-primary confirmation dialog. Problems:
- Drawer contains long policy paragraphs, a huge single-line arrow-separated recipient chain, several unrelated buttons, and excessive spacing in a narrow (~250–300 px) panel.
- Automatic prepends the separately saved primary even if it is Gemini, causing Gemini 3.6 Flash to appear first despite all Gemini models deliberately being placed at the END of the reviewed nine-model priority order.
- Custom shows up to five backup dropdowns but has NO primary selector in the Custom sequence; primary must be changed separately in the composer, which invokes another Save confirmation and causes confusing dual-save UX.

**Approved complete refinement:**
1. **Automatic** determines its OWN primary from the ordered eligible NON-GEMINI candidates. Automatic is **strictly Gemini-free**, even if fewer than 3 or 6 eligible non-Gemini models remain. If none is eligible, block/review; do NOT fall back to Gemini. This is a user-selected product routing policy, not a claim Gemini is technically unavailable.
2. **Custom** is one ordered list with **Position 1 = user-selected Primary**, Position 2 = Backup 1 (required), then optional backups revealed on demand up to the chosen total cap (3 => up to 2 backups, 6 => up to 5 backups). Show only Primary + Backup 1 initially, plus Add backup; do NOT display five empty selectors at once.
3. **Off** exposes one user-selected Primary and always makes exactly ONE attempt, with no backups.
4. Keep 3 or 6 **maximum TOTAL sequential attempts INCLUDING primary** (default 3). No 9-attempt option.
5. Present three compact mode choices, compact 3/6 selector, clear model-order preview (scannable rows/chips, not a paragraph), and one **Save global settings** action for the ENTIRE effective plan. No independent composer primary Save confirmation.
6. Keep existing global account persistence, cross-tab revision/CAS, provider-key selection, request snapshot, security and consent safeguards. No changes to historical conversation/message attribution.

## 2. Verified current code and existing priority order

Read latest code, especially:
- `model_fallback.py`: nine `MODEL_CATALOG` entries, `AUTO_BACKUP_ORDER`, `resolve_model_attempts(primary, mode, backups, eligible, max_attempts)`. Currently always returns `[primary]+backups`; this is the core Automatic bug relative to new policy. Preserve order/IDs **exactly**, only filter candidates by provider for Auto.
- `global_routing.py`: current `users` account fields `default_model_id`, `default_fallback_mode`, `default_fallback_models`, `default_fallback_max_attempts`, `model_routing_revision`; `GlobalRouting.order/current/public/save/verify`, GET/POST `/models/settings`, exact `confirmed_models`, key revision and CAS. Preserve security contracts; adapt semantics safely.
- `user_api_keys.py`: `KeySnapshot.eligible` and `order`; provider credentials/eligibility rules. Auto must use current *eligible* non-Gemini candidates, not simply all visible labels. Available/configured does not prove live quota or that request will succeed.
- `app.py`: ordinary POST validates exact confirmed route, CSRF, session, key+model revision, one-send Dropbox grant; currently uses `routing['primary']` for `selected_model`, legacy model field check and new conversation metadata. **Change to authoritative effective primary = computed route[0] in Auto**, so actual provider calls, request review, saved new-conversation metadata, attribution and on-screen model agree. Historical conversations must not be altered. No untrusted client override.
- `templates/index.html`: current `#tools-sidebar #fallback-settings` has mode select, max-attempt select, 5 always-rendered backup selectors, `#global-primary-label`, `#fallback-order-preview`, Save, Check availability, Reload and long explanatory paragraphs. Composer has `#model-selector`.
- `static/chat_page.js`: `effectiveOrder`, `displayedBackups`, `currentFallbackConfig`, `setFallbackControls`, `updateFallbackDirty`, `saveFallbackSettings`, standalone `modelSelector.change` confirmation. Current preview prepends composer primary in Auto, duplicates backend error. Audit and update ALL recipient previews/review/dirty/eligibility/send gates.
- `static/prompt_automation.css` (Tools layout/styles, 300px drawer) and `static/style.css` (composer/fallback details) for localized styling. `static/prompt_automation.js` owns Tools open/close, Alt+R focus, mobile modal and other sections.
- `static/workspaces.js` and any cross-provider consent, one-send file grant, Auto Repeat, edited/regenerated response consumers of route list must use identical authoritative ordered route.
- `docs/model-fallback.md`, `docs/user-api-keys.md` and directly affected Help/shortcuts: some wording still says selected primary is always first for Auto; correct current product contract.
- Existing `tests/test_global_routing.py`, `tests/test_model_fallback.py`, `tests/browser/mixed_fallback.cjs`, `tests/browser/user_api_keys.cjs` currently assert old primary-first Automatic behavior; revise deliberately, preserve conservative failure tests.

**Reviewed existing priority (do NOT reorder the nine-element constant):**
1. Groq GPT-OSS 20B (`groq:openai/gpt-oss-20b`)
2. OpenRouter Nemotron 3.5 Lightning (`openrouter:nvidia/nemotron-3.5-lightning:free`)
3. Groq GPT-OSS 120B (`groq:openai/gpt-oss-120b`)
4. Groq Qwen 3.8 27B (`groq:qwen/qwen3.8-27b`)
5. OpenRouter ERNIE 5.5 Flash Preview (`openrouter:baidu/ernie-5.5-flash-preview:free`)
6. OpenRouter Particle-1 (`openrouter:particle-ai/particle-1:free`)
7–9. Gemini 3.5 Flash-Lite, Gemini 3.6 Flash, Gemini 3.8 Flash — remain available ONLY to Custom and Off for ordinary chat routing.

## 3. Correct server-authoritative mode semantics (Acceptance A)

- **Auto**: effective route = first up to 3/6 currently eligible, free-tier, non-Gemini models in the exact static order. Item 1 of that route is the **effective primary**, regardless of the dormant/previous `default_model_id` stored on user row. Gemini is NEVER included in Auto, even if only one or zero alternatives remain. For zero eligible candidates, report a clear no-eligible-Auto-model state and block send instead of substituting Gemini, silently activating stored primary or attempting unknown providers.
- Preserve stored manual primary `users.default_model_id` for Custom/Off as configuration data; in Auto it MUST NOT determine effective primary or block an otherwise valid non-Gemini Auto chain merely because that dormant model is Gemini/ineligible. Document how Auto->Custom/Off staged manual primary is chosen/validated; no silent global save or model change.
- **Custom**: exactly the saved explicit primary first and 1..(max-1) distinct, ordered eligible backups from the nine-model catalog (including Gemini if user chooses). Show/edit primary and backups in one place. No duplicate IDs, no saved backup equal to primary, no gap-based reorder, no silent backup truncation. If decrease 6→3 with too many entries, demand explicit removal/review.
- **Off**: exactly the explicitly selected eligible primary, no backup ever, even on 429/503/timeout. Max 3/6 may be saved as preference but has no effect while Off.
- Maximum attempts remains 3 or 6 including primary. If fewer Auto models eligible, fewer attempts, never duplicate/fill with Gemini. No nine-option.
- Keep nine supported models, existing `AUTO_BACKUP_ORDER` tuple, API IDs, key-source decisions and provider protocols untouched. `model_fallback.resolve_model_attempts`, `GlobalRouting.order`, `KeySnapshot.order` and all send paths should share **one tested source of truth**; no independent frontend/business rules capable of yielding a different route.
- On transitioning from existing saved Auto users whose dormant primary is Gemini, maintain all historical DB rows/messages and avoid a breaking migration. Auto must immediately compute the correct non-Gemini plan from current saved mode and provider key eligibility without retroactive writes. Any explicit save updates only existing global settings through current authenticated CAS semantics.
- Use the server-derived first effective model for new sends, conversation metadata on creation, provider request target and exact route snapshot. Existing message attributions must remain accurate. Preserve return/error classification on zero candidates.

## 4. UI: compact and single-source editor (Acceptance B)

- Keep the editor **inside the EXISTING right Tools drawer**. No new sidebar, global header redesign, or composer expansion. Keep other Tools sections working (Quick Prompts, Auto Repeat, Export, shortcuts) and separate Memory/Dropbox sidebar unaffected.
- Replace dropdown-heavy form and text walls with a compact three-way Automatic / Custom / Off segmented control (accessible native input/radio/select semantics), 3/6 maximum-attempt chooser (segment or concise select), clear primary section, and one vertically readable list for effective order. Order 1 is visually labeled Primary; additional rows are Backup 1..5. Use proper model names/provider hints; preserve provider/key-source info in a brief summary or accessible "Provider details & data use" disclosure. Show cross-provider and quota/data policy warnings in a concise visible way before Save when relevant.
- **Automatic UI**: No editable primary selection within Automatic. Display the server-authoritative *effective* Primary and up to 2/5 eligible non-Gemini candidates in the agreed order; 3 or 6 maximum. For a 6-chain show a compact numbered list, with short labels and no giant arrow text/wrapping wall. If only N eligible, clearly say "N available of maximum 6"; if zero show actionable disabled/review state.
- **Custom UI**: Initially display just **Primary** selector plus required **Backup 1** selector and `Add backup`; add optional ordered backup slots one at a time up to 2/5 backups based on limit. Provide keyboard-friendly up/down/remove controls (or numbered slots with clear reorder/compact remove), straightforward uniqueness/eligibility feedback, and no empty gaps; prevent hidden discarded backup values on save. Manual backup 1 must be selected to save Custom; 2..5 optional.
- **Off UI**: Show one Primary selector; no fallback chain or irrelevant backup selectors, clearly indicate only one model will answer. Attempt selection may be visually muted/hidden but stored cap behavior remains documented.
- Show one obvious **Save global settings** button and a compact Saved/Unsaved/Review/Error status. Retain **Check model availability** and **Reload saved global settings** functions, but place them in a collapsed Advanced/Details area or secondary compact row, not as three competing primary CTA buttons. Do not remove any substantive security/privacy warnings; fold details accessibly.
- The composer retains the small primary model selector and model information. While Automatic is selected, it displays the *computed* primary, never a dormant Gemini value. Clicking/selecting a different model from the composer MUST NOT independently save or pop a second "Save global primary model?" confirmation. Instead, open the same Tools editor and stage a **Custom** primary selection (requiring a valid Custom backup) or guide to Off, explaining that Automatic cannot manually pin its primary. Explicit Save is required before any global change, and unsaved user choices must not be overwritten.
- When in Custom/Off, composer primary changes may stage that same editor’s draft and open Tools, but still must be committed through the same Save action. A cancelled/closed editor must not persist or silently alter active model selection. Preserve pending draft and focus.
- All user edits across the three modes use the same existing authenticated `/models/settings` CAS POST: entire mode/primary/backups/attempts/revision/credential_revision/confirmed_models, with exact *server-verified* route. Do not add a second settings endpoint or route-changing special-case POST.
- Ensure preview display and composer-recipient summary are the SAME as the server route (including Automatic's non-Gemini primary). Reusing GET `/models/settings` data when necessary is preferable to recomputing a divergent frontend priority. Never display an assumed quota confirmation.

## 5. No safety regressions (Acceptance C)

- Preserve server CSRF, ownership, account/global revision compare-and-swap, provider key revision, immutable request snapshots, current 3/6 bounded sequential attempts, conservative safe-failure-only retries, no SDK retries, OpenRouter upstream `allow_fallbacks:false`, unknown outcome blocking, no duplicate sends/prompt persistence, and actual responder attribution. No API changes except exact route policy and necessary consistency.
- Every send, Retry, Auto Repeat, edited request, normal New Chat and existing/pinned/archived/project chat uses identical current global effective route. Never trust `model_id` or `confirmed_models` from form without matching the server authoritative route. A stale browser view/provider change must return safe conflict and preserve draft.
- Preserve exact recipient identity, provider/key-source and routing/key revision binding for cross-provider review, Chat/Project Memory, Common/Project Dropbox one-send file grants. Old consent cannot approve a changed effective order, including automatic primary changes. Do not silently share private chat/files with added/changed providers.
- If a key-source change makes the first non-Gemini candidate ineligible, recalculate *server-side* and demand new client review/consent before send. If no non-Gemini eligible in Auto, block, don't switch to Gemini.
- Regenerate/Save & Resend remain Gemini-only with their existing safeguards: Automatic now contains no Gemini and therefore must be clearly marked unsupported for these specific operations rather than secretly bypassing global choices. Custom/Off Gemini-only routes behave as presently permitted.
- Do not rewrite prior conversations/messages/versions or change Voice Input, prompt improvement, title generation, dashboard, profiles, support, sidebar, admin panel or queued UI_09 recovery behavior.

## 6. Visual/accessibility quality (Acceptance D)

- Compact, professional dark-first UI matching TARVX Stealth, appropriate across all seven themes (tarvx, dark, light, espresso, aqua, forest, plum). Theme-token CSS; no hardcoded contrast issues, no new CSS/JS framework/dependency.
- Drawer remains scrollable, normal width/responsiveness preserved or **modestly** adjusted if needed without shifting chat layout. At 1648/1366/390/320 px ensure controls don't clip; no horizontal page overflow, no long recipient line. Small screen drawers maintain focus trap, Escape/close and valid modal/inert behavior.
- Semantic labels, keyboard operation, visible focus rings, read-only route preview communicated with text not color alone, and accurate disabled state/feedback. Keep existing `Alt+R` opening Models & Fallback, including focus on the correct new mode control. Do not break unsent draft restoration or composer layout.

## 7. Expected code surface / scope boundary (Acceptance E)

Read newest branch HEAD. Modify only what is directly required for these UI/policy changes:
- `model_fallback.py` — Auto candidate policy and central resolver.
- `global_routing.py`, `user_api_keys.py` — keep current global data model, validation and authoritative route aligned with new Auto.
- `app.py` — minimal future-send form/primary attribution and saved new-chat metadata alignment with **effective** Auto primary; no unrelated route/security edits.
- `templates/index.html`, `static/chat_page.js`, `static/prompt_automation.css`, `static/style.css` — compact Tools editor, Custom primary and progressive backup selectors, single Save, synchronized preview/composer.
- `static/workspaces.js`, `static/prompt_automation.js` — ONLY directly needed recipient/consent and keyboard-Tools compatibility; avoid independent business logic.
- `response_regeneration.py` / relevant JS only if needed to prevent Gemini-only operations from bypassing new Auto plan.
- Tests below and `docs/model-fallback.md`, direct user-facing key/shortcut/help documentation affected by changed semantics.

**No migration is planned.** Reuse installed MODEL_01 account fields/revision. Do not author or execute SQL, query or mutate live Supabase, modify .env/secrets, alter data, new RLS or provider support. If a necessary schema/privilege change is discovered, STOP and report for separate approval. Do not touch other features/queued UI_09.

## 8. Acceptance tests (Acceptance F)

T1. Verify all nine IDs and unchanged 9-item `AUTO_BACKUP_ORDER`. With full eligible set and Auto 3 => Groq GPT-OSS 20B, Nemotron 3.5 Lightning, Groq GPT-OSS 120B. Auto 6 => EXACT first six non-Gemini models in stated priority, ZERO Gemini even if saved manual primary is Gemini.
T2. Auto eligibility: missing any 1–5 non-Gemini candidates correctly shifts effective primary to first eligible ranked non-Gemini; fewer than cap yields shorter exact route; zero non-Gemini candidates blocks with useful status and never dispatches Gemini. Disabled old saved Gemini primary does NOT override or wrongly block valid Auto plan. Quota check not fabricated.
T3. Custom: all 9 available as eligible primary/backups; primary at position 1, required Backup1, optional ordered additions 2..5, reorder/remove/duplicate/repeated primary/unavailable checks. 6→3 >2 backups requires explicit revision, no silent truncation. Off always exactly one chosen primary (including Gemini), no auto fallback.
T4. Single global Save: switching mode/primary/limit/backup saves a single exact payload via existing CAS endpoint. Composer manual primary change opens/stages same editor, NO independent confirmation or POST. Closing/cancel leaves saved state unchanged; unsaved editor blocks Send safely; stale multiple tabs give 409 and safe read/review; draft preserved. Saved values persist across chat/projects, pinned/archived and reload.
T5. Exact route parity across server `resolve_model_attempts`, GlobalRouting/KeySnapshot, frontend preview, send form `confirmed_models`, workspace file consent, current key source and actual attempts. No Gemini in Auto even after refresh/new chat. New conversation metadata reflect **actual effective primary**, messages attribute actual responder, previous history unchanged.
T6. Known retryable statuses vs unsafe/no-text/network/timeout/auth/unknown stop: max3/6, no duplicate sends, no unauthorized provider, no hidden Off fallbacks. Existing pending/recovery, cancel, retry, Auto Repeat, version history and Gemini-only regenerate restriction preserved. No mutation of private Dropbox/file context.
T7. Browser UI: mode tabs, 3/6 selector, 2 initial Custom selectors, progressive Add/remove/reorder, no sprawling 5 empty dropdowns, readable six-model Auto list, minimized policy text with accessible details, one Save, compact subtools, composer primary sync, Alt+R/Escape/focus/touch/screenreader, responsive at 320/390/1366/1648, all seven themes, no overflow.
T8. Update existing relevant Python tests (`tests/test_global_routing.py`, `tests/test_model_fallback.py`, `tests/test_user_api_keys.py`, mixed-provider, workspace and regeneration tests) and browser tests (`tests/browser/mixed_fallback.cjs`, `tests/browser/user_api_keys.cjs`, `tests/browser/workspaces.cjs`, `tests/browser/keyboard_shortcuts.cjs` as directly related). Run available `python -m unittest`, `node --check` on modified JS and relevant browser suites; report exact PASS/FAIL/NOT RUN and reason. Mocked tests do NOT prove real provider API eligibility or local appearance.

## 9. GitHub permission and completion

ONLY after the user forwards the explicit Work prompt may Work inspect latest `feature/ui_fine_tuning`, implement this single approved refinement, update related tests/docs, run available checks, commit with EXACT message:

`refine automatic and custom fallback controls`

Push ONLY to `feature/ui_fine_tuning`. No create/delete branches, merge, main modifications, reset/rebase/force-push, schema/migrations, live Supabase writes/reads, unrelated rewrites or dependencies.

Report baseline/final SHA, all changed files/reasons, Acceptance A–F + T1–T8 results, exact tests with PASS/FAIL/NOT RUN, GitHub commit/push confirmation, uncertainty/security blockers and a short local user test checklist. Work STOPS after this one cycle. The user decides final UI approval/enhancement. The prepared UI_09 loading/recovery handoff remains queued and must be revalidated against this finished implementation before execution.
