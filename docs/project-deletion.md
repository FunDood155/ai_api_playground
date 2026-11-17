# Project Delete — inactive code delivery

Implementation branch: `feature/ui_fine_tuning`.
Starting commit: `13d9c2719d0ae46901e0b1822903d22e280146f5`.

**NOT ACTIVATED. NOT LIVE-VERIFIED.** This code-only delivery does not establish
production safety. No migration, Storage cleanup, live credential configuration
or real user-data deletion was executed. Voice Input and sidebar visibility are
outside this task and retain their preceding implementation.

## User-facing behavior

The project menu now says **Delete Project**. Its named native dialog warns that
Project Memory and Project Dropbox files are permanently removed, while Common
Dropbox and other projects remain untouched. **Also permanently delete project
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

Prepared migration: `migrations/20261117060000_safe_project_deletion.sql`.
**NOT EXECUTED.** Historical migrations were not edited. The forward migration
adds three private tables, eight writer guards, restricted RPCs and a wrapper;
it does not activate deletion or change old data/FKs.

Both gates must be separately authorized and verified:
- Application configuration `TARVX_PROJECT_DELETE_ENABLED=1` (default off).
- The new operator-only `tarvx_project_delete_config.enabled` setting (migration
  inserts false). Flask's service role has SELECT only on this config table.

These are activation requirements, **not instructions or authorization to
change live settings now**. Work did not read/edit .env or set either gate.

Before any live application: review the SQL in a disposable PostgreSQL/Supabase
environment matching the actual schema, verify backups/recovery and project,
pause all writers for approved migration application, check actual service-role
permissions, RLS/column grants, RPC ACLs, guard definitions and all dependent
conversation FKs. Confirm migration history; do not replay historical SQL or
remove the preflight. Verify Storage is private and browser access remains denied.
Review the source fingerprint contract after installation; never loosen readiness
to accept a modified guard under its old name.

## Verification status and acceptance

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
