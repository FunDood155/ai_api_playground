# UI fine-tuning #2 — implementation and blocked deletion work

Branch: `feature/ui_fine_tuning`. Starting commit:
`fb4ed6dd591c55338fb83530dd71d192dc5cd702`.
The feature branch had two commits ahead of main and none behind at preflight;
no merge, reset or branch creation was performed.

**This is partial delivery, not completion of all five approved requirements.**
The unavailable execution/browser runtime permits code-only non-destructive UI
progress under the handoff. Filled-project deletion remains blocked below.

| Requirement | Implementation | Verification |
| --- | --- | --- |
| 1/5 Navigation alignment | New Chat and the archive/back link share icon size, gap, padding, line height, row height and hover/focus styles. Archive stays above Search. | Code review only; desktop/mobile and seven-theme visual checks pending. |
| 2/5 Contextual Projects refresh | Ordinary toolbar shows New Project only. Failed availability/overview reads and uncertain operations expose a labelled Refresh Projects action outside the collapsible sections. Successful project mutations retain overview refresh. | Related browser cases updated but NOT RUN. |
| 3/5 Compact routing | A native Details disclosure contains the original full recipient/key-source/quota/policy text. Its summary uses the same effective selected fallback chain. Unavailable/invalid routes, cross-provider context sharing and OpenRouter policy notices remain visible outside it. | Code review only; Off/Automatic/Custom, key changes and narrow-layout checks pending. |
| 4/5 Filled-project deletion | BLOCKED; original empty-project-only menu, confirmation, backend and SQL remain unchanged. | NOT IMPLEMENTED / NOT ACTIVATED / NOT VERIFIED. |
| 5/5 Composer control order | DOM and visual order are Model/info/Fallback, Make Good Prompt/Suggestions/Undo, then Send. Responsive wrapping keeps Send right-aligned; voice controls keep their existing absolute placement. | Geometry/interaction browser cases updated but NOT RUN. |

## Project refresh and uncertain outcomes

The recovery button retains its existing ID but moves next to a contextual error
notice. It is absent from the normal Projects toolbar and remains discoverable
even if Projects is collapsed or the user is in Archived view. Recovery explicitly
rechecks workspace availability after a failed initial status read; it then reads
the overview. No mutation, upload, grant or deletion is replayed. The uncertain
operation barrier is cleared only after successful explicit reconciliation reads
and any open panel's rendering. Failed reads leave recovery available. Buttons
and entered data retain existing duplicate/uncertain-operation protections.

The full routing text still uses the existing model order and selected credential
sources; model selection, fallback routing, server validation and one-time Dropbox
consent are unchanged. Details is keyboard-accessible through native disclosure.
The visible risk action opens and focuses that disclosure. Model-unavailable,
fallback-unsaved, model/quota availability and pending-send statuses stay in their
existing controls. No security warning is reduced to a hidden-only message.

## 4/5 security-critical blocker

The inspected `tarvx_workspace` RPC rejects project deletion when project chats,
memories or files exist. `WorkspaceService.delete_file` separately performs
`file_delete_begin` → private Storage remove → `file_delete_finish`. The RPC
explicitly rejects deletion of uploading/uncertain files because an in-flight
upload may still commit. Existing per-account database locks cover individual
RPC transactions, not an entire series of Storage and database calls.

Replacing this with a frontend loop or a metadata cascade could lose cleanup
tracking, orphan bytes, race uploads/membership changes, or delete chats that the
confirmation did not cover. The current implementation has no persisted project
deletion operation, fixed confirmation snapshot or deletion-in-progress guard
across project edits, uploads, membership, grants and retry/finalize steps.
The safe two-mode workflow requires a reviewed state/RPC design and runnable
concurrency, fault-injection and Storage tests. These cannot be executed in this
runtime. No destructive lifecycle code, placeholder activation path or unverified
SQL migration is included in this delivery.

The remaining implementation must provide:
- Owner/CSRF checks and a replay-safe confirmation bound to the selected project,
  current version/membership and explicit keep-chats/delete-chats mode.
- An unchecked **Also permanently delete project conversations** checkbox on every
  open, with an explicit warning that Project Memory and Project Dropbox bytes
  will be permanently deleted.
- A persisted, resumable deletion state that freezes conflicting operations.
  Pending uploads must block finalization until safely reconciled.
- Tracked begin/remove/finish cleanup for each owned project file and its grants;
  retain metadata and recovery information on uncertain Storage outcomes.
- An atomic owner-scoped finalization that preserves chats/Chat Memory/pins by
  default, or deliberately deletes only the confirmed owned project chats using
  established conversation deletion semantics. Common Dropbox and other projects
  must remain untouched; handle active-chat consent/navigation safely.
- A guarded migration and separate user approval for applying it, followed by
  both modes, stale/replayed requests, concurrency, interrupted cleanup and
  cross-user isolation tests. Do not label live deletion ready before these pass.

**Migration status:** no new SQL migration prepared or executed. A safe migration
depends on the blocked lifecycle/state-machine implementation. Existing database,
Storage content, permissions, credentials and all backend source are unchanged.
No dependency was added.

## Verification and local acceptance

Automated Python tests: **NOT RUN — runtime unavailable**.
Browser tests: **NOT RUN — runtime unavailable**.
Visual verification: **NOT RUN / PENDING LOCAL VERIFICATION**.
JavaScript syntax and available GitHub diffs were reviewed; this is not equivalent
to browser or backend execution.

When a runtime is available, run the existing Python suite and the sidebar,
sidebar-projects, workspace, mixed-fallback, key settings and prompt-assistance
browser regressions. Directly updated cases cover matching navigation row geometry,
contextual refresh after failed status/overview reads, no writes during recovery,
actual recipient summaries/policy disclosure and model-to-Send order/bounds.

Locally check all seven themes and desktop/mobile widths:
1. New Chat/archive icons, baselines, hit targets, keyboard focus and archive/back
   navigation; preserve Search placement and scroll restoration.
2. No normal-state refresh icon; force a failed initial status/overview read and
   uncertain mutation, then explicitly refresh without automatic resubmission.
3. Off/Automatic/Custom and personal/TARVX/disabled-key changes update the summary;
   full selected order, source/quota/policy text is accessible before sending and
   visible warnings remain. Check pending, quota/unavailable and fallback notices.
4. Filled-project deletion is unavailable; retain all project data and the existing
   empty-project-only protection while the blocker is unresolved.
5. Model/Fallback/Make Good Prompt/Suggestions/Send order, right-aligned Send,
   responsive wrapping, Undo, model info, voice, shortcuts and protected drafts.
