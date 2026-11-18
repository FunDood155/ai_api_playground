# TARVX — UI_12A: Regeneration Operation Lifetime & Supersession Safety

**Purpose:** Unblock the later **UI_12 — Multi-Provider Regeneration & Edit/Resend** task by correcting only the existing generation-operation lifetime and supersession protocol.
**Status:** User approved preparing this separate safety handoff. **Do not implement before the user's companion Work prompt.** An additive SQL migration **FILE may be authored** by Work; its **execution/deployment is NOT approved** and must receive separate explicit user authorization.
**Repository:** `FunDood155/ai_api_playground`
**Existing branch:** `feature/ui_fine_tuning`
**Inspected branch HEAD before this handoff:** `9dcd02bcc9a0bc2d7dccf861fe55f59183d6a541` — `docs: add UI_13 compact jump to latest handoff`
**Parent task:** `handoffs/UI_12_Multi_Provider_Regeneration_And_Edit_Resend_Work_Handoff.md` (committed at `453b29653ffce3a47366855e35454e68f0be65fd`). UI_12 was correctly **BLOCKED** at its safety preflight. No UI_12 implementation was made.
**Exact Work implementation commit message (if completed safely within scope):** `harden regeneration lifetime and supersession`
**One focused cycle:** inspect → design and implement safety contract / draft migration file → offline tests and review → single commit/push → stop. Main Chat and user separately authorize migration application, staged integration and resuming UI_12.

## 1. Blocker and confirmed evidence

Existing `migrations/20261109_ai_response_regeneration.sql` creates `public.tarvx_regenerations.retry_after` with a default of **6 minutes (360 seconds)**. The installed live Supabase schema was rechecked **read-only** while preparing this handoff and still reports `(clock_timestamp() + '00:06:00'::interval)`. The installed `tarvx_regen_claim` delegates to `tarvx_regen_exchange_claim`; installed `tarvx_regen_exchange_claim` and `tarvx_regen_status` use `retry_after`, while `tarvx_regen_finish` fences late publication. This does not establish that every deployed function body exactly matches repository SQL; verify full signatures/definitions read-only before migration design.

Original Gemini-only regeneration could use three ~90-second attempts with recovery grace. UI_12 would reuse **current saved global Automatic/Custom/Off routing and up to six sequential provider attempts**. Groq and OpenRouter adapters configure network timeouts of 90 seconds, but urllib timeout is **not a trustworthy total wall-clock bound**; a six-step sequence may take ~540 seconds or longer, excluding setup, DB calls and finalization. A fixed `retry_after` based on 360 seconds — or blindly changing it to **630 seconds** — cannot alone prove the original worker is no longer making provider calls.

Present claim/status can mark `running` as `unknown` after the old deadline and, after a checked unknown and explicit replacement acknowledgment, may supersede it even while its original worker is still active. The current `response_regeneration.py` provider loop verifies global routing/key revisions before dispatch but **does not check its own operation ID/state/fencing token before each later provider attempt**. Finish RPC prevents publishing a superseded response, but does not stop a superseded worker sending additional API requests. This creates possible overlapping operations, duplicate usage, confusing recovery or unsafe provider switching.

Work's preflight report: **28 existing regeneration/edit Python tests PASS**; UI_12 implementation/browser/live tests NOT RUN; no code, migration or commits made. This handoff is solely the safety prerequisite, not implicit approval to implement UI_12 immediately.

## 2. Design objective and non-negotiable invariants (Acceptance A)

Build a **server-authoritative, per-operation lifecycle** consistent across claim, status, worker attempt boundaries, cancellation, finish and explicit supersession, for the existing one-attempt Off mode and 3/6 saved global cap.

1. At claim, bind **authenticated owner, conversation, answer/target, request UUID, operation kind (regenerate vs edit), routing/key revision and actual saved attempt cap/order metadata as needed**. Do not trust client-supplied timeouts, cap, stage, provider order or a forged lease. Work may determine minimal additive fields after inspecting installed schema.
2. The recovery/eligibility contract must be compatible with realistic multi-attempt duration **without relying solely on adapter socket timeouts as hard deadlines**. Evaluate a bounded server-authoritative operation window plus explicit per-attempt in-flight/fencing state or another safe approach; **document why it does not permit overlapping provider dispatches**. A naive 360→630 constant update, blind heartbeat, timer-only extension, disabling status checks, or a one-line extension to a default is insufficient.
3. **Immediately before every provider attempt after claim** (including the first and each fallback), perform a trustworthy owner-scoped request-state validation linked to the *same request UUID*, under correct DB transaction/lock semantics where required. If superseded, canceled/discarded, lease invalid, ownership changed, routing/key revision stale or outcome unknown, **stop further provider dispatch**. Recheck after a provider call and before attempting another/finalizing, as appropriate. A canceled external HTTP request cannot be assumed stopped merely because the UI says canceled. Do not issue parallel/automatic transport retries.
4. All claim/status/recovery/supersession/finish decisions must agree about when an operation is `running`, `unknown`, eligible for explicit acknowledged retry or `superseded`. No second operation should be called safe merely because an age threshold elapsed while the original might still be inside a provider call. **If exact non-overlap cannot be proven after a worker crash/network ambiguity, fail closed or clearly preserve the existing explicit risk-acknowledgment semantics; never silently replay and never promise physical cancellation of a provider call.**
5. Preserve existing **one unresolved operation per account**, conversation send/delete guards, operation UUID idempotency/replay fences, edit revision checks, server-side conversation ownership, short DB advisory-lock scope, optimistic history consistency, unique selection, proper status access and recovery checks.
6. Late results from canceled/superseded/unknown operations **must not** alter effective prompt/answer, versions, selected exchange, frozen revisions or a newer operation. Preserve existing truthful provider-attempt/usage metadata where possible without exposing the response content or secrets. No fake token counts, false “cancel succeeded”, or insecure content logs.
7. **Do not shorten the protection of any already-active or unresolved legacy operation.** Treat rows with missing new metadata conservatively, in particular `running`/`unknown` rows created before rollout; no mass rewrite, reset, data deletion, truncation, or retroactive unlock.
8. Keep ordinary Send and New Chat receipt recovery independent and unchanged. **No provider-model catalog expansion, removal of Gemini-only regen/edit gating, history builder rewrite, Copy changes or version UI redesign in UI_12A.** UI_12 remains paused pending this safety work, migration verification and separate approval.

## 3. Required implementation approach (Acceptance B)

**Preflight:** Verify current branch HEAD, relevant recent commits and actual installed RPCs. Inspect these repo sources:
- `response_regeneration.py` (both `/regeneration` and `/regeneration/edit` routes; status, claim, attempt invoke, cancel and finish)
- `model_fallback.py` (safe continuation classification; no automatic replay after unknown)
- `global_routing.py` (authoritative plan/key revisions, 3/6 cap)
- `groq_provider.py`, `openrouter_provider.py`, Gemini SDK configuration in `app.py` (timeouts and provider contracts)
- `migrations/20261109_ai_response_regeneration.sql`, `20261109_link_edit_delete_exchanges.sql`, `20261109_cancel_edited_generation.sql`, `20261111_hide_canceled_edit_revisions.sql`, and other relevant later migrations
- `docs/response-regeneration.md`, `docs/edit-delete-exchanges.md`, and relevant tests.

**Design and implement the minimal compatible fix:**
- If new durable request-stage/cap/lease/fencing metadata is required, prepare **one narrow, additive, idempotency-aware, versioned SQL migration FILE** in `migrations/`. Include preflight checks, explicit function signature/contracts, proper schema qualification, safe concurrency locks, role/revoke/grant/RLS compatibility and verification queries in the file or documentation. Work may **write the migration file but may NOT run it** against live Supabase, a development database or a test DB without separate permission. New functions/columns must not expose private user operations through an unscoped REST/RPC surface.
- Prefer an **account/owner-scoped atomic RPC** (or narrowly scoped replacements to existing RPCs) that validates the active request and its current generation stage immediately before a provider dispatch; maintain compatibility with existing `tarvx_regen_*` operation names where appropriate. A client-requested extension or “still alive” flag is NOT proof of call completion.
- Address the race between claiming a dispatch permit and a concurrent supersession. Make lifecycle invariants explicit: what constitutes an in-flight attempt; what happens if the worker stalls or dies; when status may report unknown; what the user can explicitly acknowledge; and when a new operation may be claimed. Prove a late worker cannot continue to the *next* provider or overwrite a newer response.
- Do not hold PostgreSQL advisory or row locks across external provider calls. Do not create unbounded watchdog timers, background jobs, long database transactions or new dependencies without separately discussing necessity. If a narrow safe design cannot be proven within this scope, **STOP and return a design/blocker report rather than implementing a weaker shortcut**.
- Keep current in-flight Gemini-only regeneration functional during a safe staged rollout. If installing the migration before the new server code would change active behavior unsafely, design a deployment gate/compatibility strategy or explicitly block until coordinated rollout can be approved. Migration SQL in GitHub is NOT automatically executed.

**Actual code additions/updates:** add only the minimal server-side checks in `response_regeneration.py` and helper(s) truly needed to bind/verify lifecycle. Avoid changes to regular send path or auth/session/routing logic except for a demonstrably necessary safety integration. Ensure failed/unknown DB checks block further provider attempts rather than proceeding optimistically.

## 4. Cancellation, supersession and recovery behavior (Acceptance C)

- Existing `Canceling edit…` and `Edit canceled.` flow, canceled edit hides/restores, recovery draft, `Save & Resend` and Regenerate status controls, and UI_10 silent routine checks must behave as before; do not redesign them.
- “Cancel edit” is **not** a guaranteed abort of a remote provider request; preserve request-state checks and late response fencing. Do not signal completion or release a new operation slot before the DB confirms a safe state.
- User-acknowledged retry/replacement is allowed only through the existing request-specific, owner-checked state transition, with accurate unknown/duplicate-risk language and any additional proof required by the corrected contract. Status/read-only checks should never implicitly supersede or start a provider request.
- Status endpoints must not reclassify a genuinely still-dispatching operation as a safely retryable failed result simply because 360 seconds elapsed. Conversely, terminated requests must have a documented safe recovery path; conservative unresolved rows must remain actionable through **explicit**, guarded recovery rather than arbitrary data loss.
- Preserve deterministic behavior when a user changes global fallback settings, disables a provider key, signs out, navigates away, changes account, deletes content in another tab or attempts two parallel operations.
- Respond accurately to stale/missing request IDs, foreign-user IDs, mismatched conversation/answer IDs, duplicate claim IDs and legacy rows without capability metadata.

## 5. Database compatibility, migration validation and rollback design (Acceptance D)

**This handoff authorizes drafting a migration file but expressly FORBIDS executing it.**
- Read-only compare all *installed* function signatures/bodies/defaults/permissions involved with current GitHub migrations; do not assume latest SQL files were applied. If live access is unavailable, explicitly mark installed RPC verification **NOT VERIFIED** and give user safe read-only queries for later.
- Design a staged rollout sequence: 1) backup/owner review; 2) apply **only with separate user approval**; 3) verify new columns/functions/indexes/grants and legacy active rows; 4) deploy compatible Python code while keeping multi-provider regeneration disabled until UI_12 approved; 5) verify old Gemini-only operation/cancel/status flows on user's local app; 6) resume UI_12 only after separately approved acceptance.
- Include a tested-in-design rollback strategy: revert app code to previously compatible version **without dropping data or shortening outstanding operation protection**; if new metadata exists, leave it intact or apply a separately reviewed forward-compatibility correction. Do not prepare destructive DROP/RESET/TRUNCATE as a shortcut.
- Preserve service-role-only RPC/grants and invoker/RLS boundaries. Any privileged SQL helper must check authenticated/validated owner+conversation+request explicitly and be inaccessible to anon/authenticated users unless there is a specific authorized need.

## 6. Focused tests and evidence (Acceptance E)

**Tests to add/update; execution constraints are strict.**
1. **Duration/cap matrix:** Off 1, Custom/Automatic 3 and 6; 90-second-like synthetic delays, >90-second overruns, long/slow reads, network timeout ambiguity, provider setup/finalization time. The attempt cap is server verified; no premature supersession or fallback after revoke/cancel.
2. **Race matrix:** claim vs claim, status vs claim, explicit replace while worker is about to dispatch, replace during simulated in-flight attempt, late response vs finish, cancel vs finish, user/key revision change mid-run, worker crash before/after provider dispatch. Confirm at most one active protected operation/account; no extra provider attempts after terminal supersession.
3. **Owner/identity matrix:** foreign account, forged request UUID, wrong conversation/answer, stale IDs, replayed UUID, legacy rows, edited vs plain regen and simultaneous operations in different chats owned by one account.
4. **History/content safety:** no new selectable version after supersession/canceled edit; no leaked response text; usage metadata remains truthful; no alteration of original message or selected versions; canceled revisions and frozen older turns unchanged.
5. **Status/retry:** repeated focus/status checks are read-only from caller perspective; no unexpected provider dispatches, no duplicate retry and no premature unlock. Unknown/stalled worker is handled conservatively and with accurate explicit recovery.
6. **Current production-compatible behavior:** existing Gemini-only 3-attempt regeneration/edit, edit cancellation, response selection, message sending, New Chat receipt, account isolation, title generation, exports and dashboard continue to pass.
7. **Synthetic PostgreSQL concurrency test plan:** implement a focused test harness or SQL test cases for transaction races and deadline/claim/status semantics; **do not run migrations or tests requiring SQL writes** on any database without separate approval. Python mock/fake-RPC tests may run offline. Mark real PostgreSQL concurrency tests **NOT RUN** until authorized against an isolated disposable database, not live user data.
8. Run `python tools/run_tests.py` (quick and focused as feasible), `node --check` only if relevant JS is touched (not expected), and relevant browser suites only if needed. Report counts/commands, skipped/unavailable checks. Browser/manual visual not required for a server/SQL safety-only scope, but don't mark NOT RUN as PASS.

Tests using fake RPCs do **not** prove the SQL migration works in real PostgreSQL, and SQL reviewed but unapplied does **not** prove deployment. Work must clearly distinguish **authored**, **statically reviewed**, **offline-tested**, **database-integrated**, **installed**, and **locally accepted**.

## 7. Allowed files and strict exclusions (Acceptance F)

Expected:
- **One new additive** `migrations/<timestamp>_regeneration_operation_lifetime_safety.sql` file (use repository naming convention; do not invent unrelated schema), plus focused verification/rollback instructions.
- `response_regeneration.py` for per-attempt state checks and bounded operation lifecycle.
- `tests/test_response_regeneration.py`, `tests/test_exchange_edits.py` or a new tightly focused test file for lifecycle/stalled/legacy/concurrency fake-RPC checks.
- `docs/response-regeneration.md` and `docs/edit-delete-exchanges.md` for migration instructions and accurately verified behavior.
- Any other directly necessary *small server helper* only if clearly justified and reported; otherwise stop for authorization.

**NOT allowed:** executing any SQL/migration (even on dev/test DB) or altering live Supabase data; implementing UI_12 full provider routing, correcting provider conversation history, changing Copy UI feedback, editing response version UI; changing request timeouts and reducing configured 3/6 caps to fit a fixed window; new providers, model routing/priority or provider-key behavior, server credentials, auth/ownership logic, breaking old rows, new jobs/dependencies, unrelated UI; touching `main`, merges, GitHub history rewrites or unrelated files.

If a necessary fix cannot fit these boundaries, do not broaden the task. Explain why and request separate authorization.

## 8. Deliverables, execution sequence and GitHub permissions

Work may begin ONLY after explicit companion Work instruction. Inspect latest `feature/ui_fine_tuning` HEAD; verify no concurrent implementation changes conflict with UI_12 or UI_13. Preserve all unrelated handoff work and existing working UI.

**If safe design + code + migration file + offline tests can be prepared within scope**, commit with EXACT message:
`harden regeneration lifetime and supersession`
Push ONLY to existing `feature/ui_fine_tuning`. Do NOT create/delete branches, edit `main`, merge, rebase/reset, force-push, write secrets or execute migrations.

**If genuine safety cannot be demonstrated conceptually or key schema/RPC details remain unresolved**, STOP without partial backend changes or a misleading implementation commit, report exact blocker and minimal safe alternative.

**Completion report required:** starting/final branch/commit SHAs (when a commit exists); exact changed files; lifecycle invariants and in-flight/wall-clock assumptions; acceptance A–F individually (PASS/PARTIAL/BLOCKED/NOT RUN); offline tests actually run with results; database/Pg concurrency and browser integration clearly marked NOT RUN if not performed; proposed migration description and exact installation/verification/rollback steps; explicit **migration UNAPPLIED** and **UI_12 STILL BLOCKED until rollout approved**; push confirmation if applicable. Stop and await Main Chat review, user permission to apply any migration, and local verification.
