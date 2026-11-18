# TARVX — PREMERGE_04: add a read-only existing-chat recovery status contract

**Excel worksheet:** Phase 1, Feature 8 — Loading indicators, failures, retry and recovery. This is the narrow prerequisite to completing the blocked `PREMERGE_03` existing-chat Resume flow. **Handoff numbers are not worksheet feature numbers.**

**Repository:** `FunDood155/ai_api_playground`  
**Existing branch:** `feature/ui_fine_tuning`  
**Verified starting HEAD:** `e55bd8d69ce3edfd064a1e7add3a359eae6b99a0` (`add chat unlock fix handoff`)  
**Handoff documentation commit (exact):** `add safe recovery check handoff`  
**Work implementation commit (exact lowercase casual wording):** `add safe chat status check`  
**Allowed GitHub actions:** Work may inspect, implement, test, commit and push **only** this approved change to existing `feature/ui_fine_tuning`. Do not modify `main`, merge, create/delete branches, reset/rebase, force push or alter unrelated files. The eventual merge requires separate local acceptance and user permission.

## 1. Why PREMERGE_03 stopped

The current browser saves an unresolved local `outcomeUnknown` when an existing-chat Send is interrupted with Enter → F5. The notice can now close, but the draft and Send lock persist. The user also observed a period when unrelated existing chats could not send, although their regeneration GETs later showed 200. A generic existing-chat GET 500 remains unexplained; do not claim it was solved.

In `PREMERGE_03_Existing_Chat_Recovery_Unlock_And_Send_Guard_Work_Handoff.md`, Work correctly **stopped without code changes, commit or push**. The contemplated Resume action needs a fresh owner-validated database status result, but the existing `GET /conversation/<id>/regeneration` is NOT a pure read: it invokes `tarvx_regen_lifetime_status` (or legacy `tarvx_regen_status`), which can update expired running/unknown regeneration rows, checked timestamps, etc. Its usual response omits explicit owner and conversation identifiers. A clean status result is not a durable receipt for the old ordinary Send.

The needed next increment is **only the secure, side-effect-free read contract and focused tests**. Do not implement Resume chat, change persistent locks or modify the recovery hint in this increment.

## 2. Approved objective and API contract

Implement a **dedicated authenticated HTTP GET endpoint** for checking whether the current user's *specified existing conversation* has any **known server-side blockers** before any future risk-acknowledged local resume. Use a descriptive route, e.g. `GET /conversation/<int:conversation_id>/recovery-readiness`. Before implementation, inspect current code and existing route conventions, ownership utilities, authentication/CSRF practices, tables, lifecycle states, and migration definitions. Reuse existing helpers where safe, but do **not** call an RPC/function that writes as a side effect.

### Must be strictly read-only

- **Only SELECT / read-only database operations**, with server-side session authentication and a direct conversation ownership check. Do not execute `tarvx_regen_status`, `tarvx_regen_lifetime_status`, or any read-labeled helper containing UPDATE/INSERT/DELETE, claim, mark-unknown, expiration, cancel or supersession effects.
- Do not use current `GET /conversation/.../regeneration` to implement this contract; don't change or weaken its existing behavior. No new SQL function is required if safe ownership-scoped SELECTs over existing tables suffice.
- No database DDL/DML, no migrations, Supabase writes, data correction, resets, .env/credential changes, new dependencies or provider calls. A diagnostic live database **read** may be used only if needed and authorized by the existing environment; never perform live mutation tests.
- If a strictly read-only, appropriately scoped and secure result is **not possible** with existing tables/permissions/Flask infrastructure, **STOP without implementing** and return the minimal required SQL/schema/RPC proposal for separate Main Chat/user approval. No migration file creation or execution is authorized by this handoff.

### Identity / response semantics

- Derive user identity only from the authenticated Flask **session**, not an untrusted URL/query user ID or user-submitted account identifier. Strictly validate positive conversation ID, check ownership via `conversations.id` **and** `conversations.user_id` before querying or revealing state. Deny missing/foreign conversations with generic 404, unauthenticated with 401, and malformed requests with 400 as appropriate; do not disclose whether another user's conversation exists.
- JSON response for success should be small and explicitly bind to the expected session user and conversation ID (as safe strings or values matching established ID handling). Define and validate a stable schema; example conceptual fields: `state` = `clear_of_known_blocks` | `blocked`, `user_id`, `conversation_id`, `pending_send`, `unresolved_regeneration`, `checked_at`, and an optional conservative reason code. Keep sensitive bodies/IDs unnecessary for the decision out of the response. Mark `Cache-Control: private, no-store`.
- Derive `pending_send` from the current owned conversation's actual **pending user-message records**; cover legacy rows missing optional metadata without crash or unsafe “clear.”
- Inspect active/unknown `tarvx_regenerations` and lifetime-backed/legacy operation states for the **session user**, not only the current conversation, because there are legitimate account-wide generation/cancellation restrictions. Do not silently discount an active operation in another conversation. Include any necessary observable blockers already used by `syncSendGuard` / server permissions. Inspect predicates in source migrations instead of assuming that `finished_at` alone means an operation is safe. No writes to advance lifetimes.
- **Fail closed:** any missing/invalid/ambiguous data, malformed owned result, inconsistent cross-table state, inaccessible table, timeout, unrecognized status, race concern, or query exception produces an explicitly unavailable/blocked response with a suitable status (typically 503), never a “clear” result. Don't guess about an unknown old ordinary Send's outcome.
- There is **no proof that an unacknowledged provider call stopped**. A clean read means only “no *known* server-side blocker observed.” It must **not** mean “original send failed,” “safe to resend,” “delivery confirmed,” “no provider still running,” or “safe to auto-unlock.” Explain this difference in code/doc/API semantics. A future user-driven risk acknowledgment and a second fresh check remain required by PREMERGE_03.
- Avoid acting on a multi-SELECT snapshot as if it were a serializable guarantee of no concurrent operation. If possible, use a transactionally consistent read-only snapshot through existing secure mechanisms; otherwise document the race limitation, revalidation expectations for the future client, and the reason acknowledgement is necessary. **Do not** invent an atomicity guarantee or lock/claim a provider slot in a GET.
- Existing account global routing/key revisions and ownership checks remain authoritative at the eventual real Send; this endpoint must not authorize a provider call or mutate them.

### HTTP safety and diagnostics

- Do not return raw SQL exception text, tokens, provider credential data, prompts, response text, session values or full table records. Log only a safe categorical failure identifier (or exception **class** where already established), not raw error/SQL/payload.
- Use the project's existing CSRF/authorization conventions for authenticated private GETs where applicable; if requiring an existing CSRF header, test missing/invalid header and avoid GET token leakage. No CORS relaxation and no cache of private status.
- Preserve existing response-regeneration status GET, refresh dialog, `Close notice`, `Refresh chat`, inline `start a new chat` anchor, pending-request draft records and all Send/Retry guards. **No new visible Resume button or existing-client JS behavior in this task.**
- Keep the previously seen generic raw JSON HTTP 500 as a separate open issue; use tests for temporary SELECT failures, but do not broaden scope into backend GET transport redesign.

## 3. Files and testing

**Likely paths:** `app.py` or a small existing-style Flask route module if more focused, `tests/test_*.py` with authentication and owned-query mocks, and a short note in `docs/reliability-error-recovery.md` referencing the new read-only status contract. Inspect `response_regeneration.py`, `static/response_regeneration.js`, `static/chat_page.js`, `conversation_history.py` and migration definitions **read-only for context**. Avoid unrelated frontend or backend edits.

**Focused checks required:**

1. Owner with no known blockers receives a small validated, ID-bound `clear_of_known_blocks` response and no database write. **Do not call it “safe to resend.”**
2. Another user, unauthenticated request, nonexistent/wrong conversation ID and forbidden/invalid CSRF all fail without cross-user information leaks.
3. Pending message in current chat, unrelated account-wide running/unknown regeneration, ongoing edit/cancellation where observable, and inconsistent/legacy data all return `blocked` or `unavailable` — never false clear. Do not assume “pending rows absent” proves no in-flight ordinary provider call.
4. A database read timeout/exception/invalid JSON/partial records must fail closed with no secret or SQL leakage and no accidental status RPC invocation.
5. Verify with spies or fixture that **every** endpoint DB operation is a read, and that neither server nor client issues an extra provider send, retry, state reset, cancellation or lifecycle status mutation.
6. Multiple accounts and conversations show strictly scoped identities, and normal GET status, ordinary Send, regeneration/versions, New Chat receipts, existing recovery notices, drafts, routing and editing continue unchanged.
7. Cover race and snapshot limits honestly in docs and tests, including a status that becomes busy after a read, without treating the stale result as a persistent authorization grant.

Run relevant focused Python tests and quick suite (`python tools/run_tests.py --quick`); run full Python tests if practical. Browser test not required for a non-UI GET contract, but mark any unavailable integration tests **NOT RUN**. Real Supabase concurrency/provider tests are not proven by mocks. Keep tests synthetic; never use real user data for mutation tests.

## 4. Explicit separation from subsequent tasks

- **This handoff authorizes the new read-only backend status contract and its tests only**. It does NOT authorize implementation of the earlier `PREMERGE_03` Resume chat UI, clearing existing-chat `unknown` storage, enabling Send, removing recovery locks, changing the uncertain-send record or building an ordinary-send request-ID schema.
- After Work delivers the verified endpoint, **Main Chat reviews** it, then user separately approves a narrow follow-up Work handoff to use it for the risk-acknowledged Resume flow.
- Do not modify `main` or merge Phase 1. Phase 1 remains blocked until the later recovery fix is implemented and locally accepted.

## 5. Work 3 implementation and compact completion report

Use exact lowercase commit message:

`add safe chat status check`

**Only if** safe, completed, tested and within scope, commit and push to **existing `feature/ui_fine_tuning`**. If a database migration or any unapproved write is required, **stop** without code commit/push, and report the blocker.

Use this compact format; no giant changed-file list or line-by-line logs:

> **Successfully implemented and pushed.** (only if true)  
> **Feature:** 8 — Read-only recovery status check  
> **Commit message:** `add safe chat status check`  
> **Commit:** [actual commit SHA/link]
>
> **Changes:** [one or two simple sentences about what the read-only check now verifies.]  
> **Database / Flask:** [state precisely: migration needed? new Flask route? local restart?]  
> **Testing:** [short true PASS / NOT RUN summary and limits.]

If blocked, begin **Blocked; not pushed** and state the single prerequisite succinctly. Stop for Main Chat review and further explicit permission. 
