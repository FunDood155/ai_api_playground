# Project Delete — workflow and compact dialog

Implementation branch: `feature/ui_fine_tuning`.
Starting commit: `13d9c2719d0ae46901e0b1822903d22e280146f5`.

**Main Chat status reported in the UI_06 handoff (2026-11-17):** the original
migration and BUG_05 forward patch were manually applied, and the previously
stuck keep-conversations operation completed with its conversation retained.
Work did not independently inspect Supabase or perform that recovery. This
confirms that reported scenario only, not all destructive flows. UI_06 changes
only frontend presentation; backend, SQL, Storage and activation are unchanged.

## User-facing behavior

The project menu now says **Delete Project**. Its named native dialog warns that
Project Memory and Project Dropbox files are permanently removed, while Common
Dropbox and other projects remain untouched. **Also delete project
conversations** starts unchecked on every opening. Cancel/Escape before starting
does not delete resources; a bounded, expiring confirmation record may exist.

Unchecked keeps conversations, messages, Chat Memory, pinned/archived state and
other conversation fields; finalization only removes project membership and
project-specific resources. Checked deletes only the confirmed project's owned
member conversations, using the existing conversation deletion/cascade semantics.
The final SQL transaction never changes pin/archive values or performs a broad
history cleanup. A deleted active conversation navigates home. Otherwise the
current page reloads from server, retaining existing per-chat draft storage and
clearing stale panels/ephemeral one-time file consent.

Before activation, the dialog displays the inactive/readiness explanation with
its destructive button disabled. The old generic empty-only HTTP deletion path
is retired; it cannot bypass activation. Create/rename/move remain available.

## Backend and Storage protocol

1. Authenticated, globally CSRF-protected, bounded JSON POSTs use
   `/workspace/project-delete`. The server accepts only preview/status/begin/
   step/finish; owner identity is taken from the session. Clients cannot supply
   object paths, user IDs, arbitrary RPC actions or file acknowledgements.
2. Preview records an owner-bound UUID, project name, resource snapshot and
   exact member IDs. It expires in five minutes. The conversation choice must be
   an actual JSON boolean at Begin, then becomes immutable. Reopening an active
   deletion recovers its original operation; the checkbox is hidden and the
   previously confirmed outcome is explained. It is never copied to a fresh
   project's confirmation.
3. Begin rechecks the snapshot, project/per-object ownership, member ownership,
   private immutable paths, file states, pending messages and running/unknown
   regeneration. Pending or uncertain uploads/deletions block before cleanup;
   **there is no timeout-based inference that an upload stopped**. Resolve those
   existing operations with the operator first. Prepared/rejected confirmations
   do not freeze or delete project resources.
4. Begin persists the exact file ledger, revokes project-file/member-chat grants
   and freezes related project/chat resources. Eight table BEFORE triggers cover
   projects, membership, memory, files, grants, conversations, messages and
   regenerations, including direct legacy writers. A wrapper around the preserved
   historical workspace RPC blocks affected reads/context and writes while
   allowing overview/recovery. Unrelated projects/Common Dropbox stay available.
   Database advisory try-locks fail conflicting writers rather than waiting in
   the opposite order to existing regeneration locks. Transaction conflicts are
   failures, never successful deletion.
5. Each Step handles **one** recorded file: mark deleting, call the existing
   privileged Storage remove API for its exact owner/project/file path, then
   acknowledge only after SQL confirms the corresponding `storage.objects`
   entry is absent. Metadata/ledger are retained throughout cleanup. There are
   no SQL deletes against Storage catalog rows, prefix deletes, bucket resets
   or browser Storage access. The isolated existing HTTP transport bounds calls;
   the browser has a 30-second deadline and never automatically retries a failed
   or uncertain request.
6. Finish rechecks ledger completion, Storage absence, exact frozen membership,
   owned conversation count, tracked deleting files and no active/unknown work.
   It atomically removes project files' metadata, Project Memory and membership,
   optionally deletes only the captured owned conversations, then deletes the
   project and commits the operation as complete. Existing dependent-record
   constraints/cascades remain authoritative. Any FK/guard conflict rolls back
   the final transaction; already removed bytes cannot be rolled back, so the
   project remains frozen with its durable recovery ledger and no success claim.
7. Source/security-property fingerprints and exact trigger properties supplement
   readiness checks; RLS and browser table/function denial are checked. All new
   functions use SECURITY INVOKER. The legacy workspace function keeps its
   server-only ACL and is called only through the new wrapper by current code.

## Recovery and limitations

A lost response does not prove a failed operation. **Check deletion status**
reads the same UUID first; **Resume deletion** is a separate deliberate action.
There is no automatic replay after errors. Repeating cleanup removes only the
same immutable path; completed file acknowledgements are retained. Repeating
Finish on a completed UUID reports its original result and cannot target new
conversations. Reopen Delete Project on a frozen folder after navigation or a
Flask restart to rediscover the same persisted operation and fixed choice.

After Begin, Close/navigation does **not** cancel or undo deletion. Do not
unfreeze the project, change membership, overwrite files, remove operation
records or disable guards to get past an error. A Storage refusal, corrupted
metadata, unknown database state or final FK failure requires operator review of
the ledger and exact owned paths. Keep the migration's guards and tracking data
intact. No generic reset/force-finalize/rollback endpoint is provided.

A maximum of 1,000 confirmation/operation records per account bounds retained
metadata; hitting it requires separately reviewed retention work, never
automatic deletion of audit/recovery records. The existing account file limit
is 500, and steps are sequential and bounded individually. Very large projects
can take multiple user-driven recovery sessions. Do not turn either activation
gate off to recover active work: preserve configuration and use status/resume.
Application shutdown or network loss can leave server work running after the
browser stops waiting. Completed operations retain minimal private metadata
(project name, IDs and cleanup ledger); no messages, file content or secrets are
copied into the log.

## Migration / separate activation prerequisites

Original migration: `migrations/20261117060000_safe_project_deletion.sql`.
**Manually installed by the user**, as confirmed in BUG_05; do not edit or rerun
it. Its original delivery did not apply it. It adds the private tracking tables,
eight guards and RPCs; installing it alone does not enable deletion.

New forward patch:
[`20261117080000_fix_project_delete_finalize_alias.sql`](../migrations/20261117080000_fix_project_delete_finalize_alias.sql).
**Manually applied by the user, per the UI_06 handoff.** Work did not execute
it; do not reapply it for this UI refinement. It replaces only the deletion
function and refreshes only `contract_digest` in the same transaction. Existing
function identity/grants, security-invoker behavior, eight guards, activation
settings and operation records are preserved.

Both gates must be separately authorized and verified:
- Application configuration `TARVX_PROJECT_DELETE_ENABLED=1` (default off).
- The new operator-only `tarvx_project_delete_config.enabled` setting (migration
  inserts false). Flask's service role has SELECT only on this config table.

These are activation requirements, **not instructions or authorization to
change live settings now**. Work did not read/edit .env or set either gate.

For a new environment, before live application: review the SQL in a disposable PostgreSQL/Supabase
environment matching the actual schema, verify backups/recovery and project,
pause all writers for approved migration application, check actual service-role
permissions, RLS/column grants, RPC ACLs, guard definitions and all dependent
conversation FKs. Confirm migration history; do not replay historical SQL or
remove the preflight. Verify Storage is private and browser access remains denied.
Review the source fingerprint contract after installation; never loosen readiness
to accept a modified guard under its old name.

## Original implementation verification and acceptance (historical)

**Automated Python tests: NOT RUN. Browser tests: NOT RUN.**
Executor/browser unavailable. JavaScript syntax was parsed and source/diffs
reviewed only. Python and PostgreSQL were not executed or syntax-validated by
their runtimes. New test fixtures model contracts; they do not execute SQL,
prove transactional locking, or prove private Storage byte deletion.

Run focused `python -m unittest discover -s tests -p 'test_project_deletion.py'`,
workspace/ownership/security and existing Python regressions, then
`node tests/browser/project_deletion.cjs` and project-organization/workspace/
sidebar browser regressions. UI tests mock only the new API and never activate
destructive backend work.

**Required before activation/acceptance:** execute the real migration and
fault/concurrency tests in disposable infrastructure, then separately approve
live setup. Check empty/filled projects and both checkbox modes; all dependent
history/revisions/analytics and Chat Memory; pin/archive preservation; other
projects/users/Common Dropbox; grants/context/send/regeneration/upload/move
races; stale/expired confirmations; concurrent tabs; server restart; removal
before lost acknowledgement; Storage refusal/catalog presence; failed final
transaction; completed replay; and operator recovery without broad cleanup.

Local Chrome verification remains pending: checkbox reset/Cancel/Escape, named
warnings, disabled duplicates, keyboard focus/return, status vs explicit Resume,
active-chat navigation, saved drafts, narrow screens and all seven themes.
Voice Input and the preceding sidebar fixes must remain unchanged.

## BUG_05 — confirmed finalization fault and protected recovery

At diagnosis on 2026-11-17 the user supplied PostgreSQL evidence:
`SQLSTATE 42702: column reference "f.project_id" is ambiguous`.
The local `f public.tarvx_files%ROWTYPE` record conflicts with the `f` table
alias in the `finish` consistency check. PostgreSQL aborts that transaction,
leaving the durable operation in `cleaning`; the UI must continue reporting an
unconfirmed outcome rather than claiming successful deletion.

The new patch copies the full existing `tarvx_project_delete(bigint,text,jsonb)`
body faithfully and changes only that query's table alias/references to
`file_row`. The separate local `f` record and `file_begin` code are unchanged.
`CREATE OR REPLACE FUNCTION` keeps the signature and identity/ACLs. Recalculating
the existing exact source/security fingerprint is essential: replacing function
source without refreshing the contract would fail readiness. The patch does
not replace the status function, alter guards, change `enabled`, or run cleanup.

**Historical operation at BUG_05 diagnosis (user-reported, not modified or
independently queried by Work):** `test-delete-proj`, state `cleaning`, `delete_conversations=false`,
one member conversation, zero project files. Keep its original UUID, membership,
ledger, choice and state. Do not reset it, create a replacement operation, run
Begin again, manually finalize it or delete rows to bypass the fault.

### Historical BUG_05 application and recovery — not Work actions

The UI_06 handoff reports this recovery already completed. **Do not rerun this
historical sequence on the completed operation.** The steps below document its
original controlled recovery, not work requested by UI_06.

1. Review the new SQL patch and read-only checks of the installed function,
   grants, eight guards, fingerprint, activation and original operation.
2. Stop application writers. After separate approval, manually apply **only**
   `20261117080000_fix_project_delete_finalize_alias.sql`. Do not replay the
   original migration. If execution fails, stop and retain the exact error.
3. Verify the alias, unchanged function identity/permissions, guard definitions,
   fingerprint and existing operation. Check readiness through the existing
   Flask service-role path: SQL Editor's ordinary admin role may correctly
   report `ready=false` because it is not `service_role`.
4. Restart Flask/refresh TARVX after verification. For the **original operation**,
   use **Check deletion status → Resume deletion**, deliberately. Reopening
   the frozen folder after navigation rediscovers the same durable operation;
   do not start a fresh deletion or force completion.
5. Confirm the project is gone and the one retained conversation, its messages,
   Chat Memory and pin/archive properties remain. Other projects and Common
   Dropbox must be unchanged. Stop and diagnose any new error before another
   attempt. Fresh checked-mode testing and popup polish are separate tasks.

### BUG_05 verification

Focused command:
`python -m unittest discover -s tests -p test_project_deletion.py -v`.

**10 passed:** eight mocked HTTP/orchestration tests plus two SQL-source tests.
The new source test checks the entire replacement function against the original
with only the approved alias substitution, the exact fingerprint update,
transaction boundaries and absence of extra activation/reset/permission changes.
Mutation checks confirmed it rejects both the old alias and a missing digest
update. These checks do **not** execute PL/pgSQL or prove live finalization.

**PostgreSQL execution: NOT RUN. Browser recovery: NOT RUN.**
No SQL or live Supabase/Storage action was executed. No .env/configuration or
frontend changes were made. The user must apply/verify the patch and complete
the protected recovery sequence separately before calling the live bug fixed.

## UI_06 — compact Project Delete dialog

The dialog uses a short **Delete project?** heading, a separate literal project
name, one project-specific warning, an unchecked-by-default **Also delete
project conversations** checkbox, and one brief irreversible-action note.
Unchecked keeps conversations/history, Chat Memory and pin/archive settings;
checked explicitly warns that member conversations, messages and Chat Memory
are also permanently deleted and changes the button to **Delete project &
chats**. No extra confirmation step was introduced.

A fresh ready dialog has no filler status paragraph or resource-count stack.
Loading/deletion/file progress uses brief live status messages. Specific server
errors remain verbatim safe text. Uncertain outcomes show contextual guidance,
**Check deletion status** as a read-only action, and a separate deliberate
**Resume deletion** only after status is checked. Once Begin is confirmed the
checkbox is hidden and its fixed outcome is shown, including the warning that
closing cannot cancel deletion. In-flight controls remain disabled and Escape
is blocked; closing an idle/recovered dialog restores focus to its invoker or
the existing fallback. Complete still reloads/navigates only on confirmed success.

The content-sized card is scoped entirely to `#project-delete-dialog` in the
existing stylesheet. It uses established theme/danger tokens, wrapping project
names, focus-visible outlines, touch-sized controls and vertical scrolling on
small screens. Its title/description associations include the actual name,
warning and current consequence; uncertain-recovery guidance is associated only
when visible. Project names and messages use textContent, not HTML insertion.

### UI_06 verification

- `node --check static/project_deletion.js` and
  `node --check tests/browser/project_deletion.cjs`: passed.
- Offline Node VM with mocked DOM/fetch: **14 workflow checks passed**. This
  exercises the actual frontend script's copy, checkbox reset, both request
  paths/navigation, inactive/stale errors, unknown Begin/Step/Finish handling,
  separate status/resume, recovered fixed choices, busy/double-submit/Escape
  guards and stale preview response. It is not native browser execution.
- Focused Project Delete Python suite: **10 passed** (eight mocked backend
  tests and two SQL-source tests). No SQL was executed.
- `node tests/browser/project_deletion.cjs`: **NOT RUN**. Attempted against
  the local fake server, but Chromium launch failed because the runtime denies
  socket creation (`process_singleton_posix.cc: socket() failed: Operation not
  permitted`). A launch probe with normal container flags confirmed that
  runtime restriction; no browser scenario ran.

Updated browser coverage includes both checkbox paths, reset on Cancel/Escape,
inactive/stale/pending errors, unknown Begin/Step/Finish, immutable recovered
choice, no automatic retry or duplicate Begin, in-flight controls, literal
quoted/HTML-like/Unicode names, ARIA associations, empty ready status, contrast
and compact geometry. The matrix covers seven themes at 1440/390/320px, plus a
320×360 scrolling/long-name case. **These browser assertions are prepared, not
passed.**

### A–F completion and local acceptance

| Criterion | Implemented / evidence | Remaining local verification |
| --- | --- | --- |
| A Compact default | Short title, safe name, one warning, brief consequence/note; empty status collapses. Source and Node workflow checked. | Actual size/spacing/appearance. |
| B Checkbox | Fresh default off; concise dynamic helper/button; confirmed choice hidden/immutable. Mock requests checked. | Native keyboard/touch behavior. |
| C Status/errors | Brief progress; inactive disabled; exact server errors and contextual unknown guidance; no premature success. Mock workflows checked. | Live announcements and error readability. |
| D Recovery | Read-only Check followed by explicit Resume, original UUID/choice, no repeated Begin or automatic retry. Mock sequence checked. | User-local recovery interaction. |
| E Accessibility/responsive | Native dialog/focus handling retained; descriptions updated; scoped theme tokens/wrapping/touch rules; browser matrix prepared. | All seven themes, contrast, focus trap/return, 1440/390/320px and short viewport. |
| F Regression | Same API payloads, timeout/CSRF, keep/delete paths and confirmed navigation; backend/SQL and unrelated UI unchanged. | Local regression smoke checks. |

Local browser acceptance is still required; UI_06 is **not fully visually
verified**. Use mocked/disposable data for destructive acceptance as appropriate;
this Work cycle did not execute a real deletion, change secrets/settings, apply
SQL, alter the historical operation, or modify Voice Input/sidebar/composer.
