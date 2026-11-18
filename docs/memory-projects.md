# Memory & Projects — workspace UI, scopes and activation

This child feature is based on `feature/openrouter_models` commit
`12e94f06533445ae0201f26b66e39b23b0275046`. It retains the nine text models,
explicit mixed-provider Custom fallback, eligible mixed-provider Automatic routing and
existing audio, history, exports, drafts, authentication and ownership checks.

## Four separate resources

| Resource | Effective scope | AI input |
| --- | --- | --- |
| In-Chat Memory | One owned conversation | Automatically added for that conversation |
| Project Memory | One owned project’s member conversations | Automatically added only in that project |
| Project Dropbox | One owned project | Never automatic; a selected file requires fresh one-send consent |
| Common Dropbox | One account | Never automatic; a selected file requires fresh one-send consent |

There is no in-chat Dropbox, global automatic memory, automatic memory writing,
indexing, embeddings, OCR, model tools or background jobs. Workspace data is
user-controlled reference context, not privileged system instructions. Models
cannot authorize database/file operations by responding with instructions.

Account menu → **Memory** opens a general right-side panel with only **Chat Memory**
and **Common Dropbox**. Project organization belongs to the left sidebar. A project's
details arrow opens a separate right-panel mode headed by that project's name, with
only **Project Memory** and **Project Dropbox**. There is no project selector, project
settings form, Project Chats manager or assignment control in the right panel.
Inline memory/upload editors keep forms compact and show their fixed save scope.
Chat Memory applies only to the current saved conversation; without one, sidebar Projects
and Common Dropbox remain usable. Common files use compact filename-led rows
with friendly sizes, explicit state and a per-file Actions disclosure. Preview,
Download, Rename, Use once with AI and Delete retain their existing owner-checked
routes. Only one disclosure opens at a time; Tab/arrow keys, Home/End, Escape and
outside-click dismissal are supported with focus return. Long filenames remain
readable and available in the full accessible label/title. Ineligible AI use is
disabled with a visible explanation, including the 12,000-character extraction
limit or missing saved chat. Pending uploads/deletions retain visible recovery
guidance and the existing server-side delete safeguards. Project Dropbox keeps
its inline controls. File previews remain plain text.

The top-right **Tools** button opens the existing sidebar with four independent
sections: Quick Prompts, Auto Repeat, Export Conversation and Keyboard Shortcuts.
All start collapsed on each fresh opening; expanding another section retains
entered fields and does not close adjacent sections. **Alt+X** opens Tools/Export;
**Alt+/** opens Tools/Keyboard Shortcuts. New chats show a saved-chat requirement
instead of invalid export links. Export previews/selections retain native dialogs.

Tools and Workspace are mutually exclusive. Desktop drawers are nonmodal and
reserve only their own width; narrow overlays contain focus, close on Escape or
exposed backdrop, and restore focus to a visible launcher. Use the account menu
Memory entry to open the general panel; on narrow screens close Tools first.
The workspace header retains its Tools switch. The redundant Tools-header
Workspace shortcut and composer Dropbox launcher have been removed. File
selection stays in Project/Common Dropbox, while a granted file still shows its
one-send indicator and Remove action beside the composer. Switching panels does not stop
armed/running Auto Repeat; status and Stop remain accessible in Tools or the
workspace header. Genuine consent/save/export dialogs retain the existing safety
guards. All seven themes use the existing tokens; reduced-motion settings are
respected.

## Sidebar navigation

The standalone workspace launcher and flat project buttons have been removed. The
left list has independent **Pinned**, **Projects** and **Recent** disclosures. All
three start expanded; individual folders start collapsed except the active chat's
project. An explicit saved choice takes precedence, including for the active project.
Disclosure preferences contain only booleans, use an account-specific browser-storage
key and degrade safely when storage is unavailable. The Archived list remains separate.

Projects list only associated non-archived conversations already rendered by the
owner-checked chat page. The existing owner-scoped workspace overview supplies the
mapping; the UI does not create conversation rows from privileged overview metadata.
Pinned project chats intentionally appear in both Pinned and their actual folder;
both entries expose the conversation menu and reuse one canonical set of action
forms. Rename temporarily places its single existing form beside the invoked shortcut;
tree refresh returns it safely before replacing shortcut rows. Other project chats
retain their existing action forms inside their folder.
Recent contains unpinned, unassigned chats. Rendering changes no saved records;
only explicit organization actions change project membership. Adjacent-conversation shortcuts skip duplicate visible destinations.

The folder title/chevron toggles its children. The arrow labelled **Project details**
opens that owned project's memory/file panel without changing membership. The row's
three-dot menu provides **New conversation**, **Rename project** and **Delete empty
project**. **+ New Project** opens a compact sidebar-owned editor. Deletion requires
confirmation and the existing server refuses nonempty projects; no implicit cascading
or cleanup is introduced.

Conversation three-dot menus offer **Add to Project** for unassigned chats, or **Move
to Project** and **Remove from Project** for assigned chats, including pinned shortcuts
and archived conversations. The destination chooser contains only the owned projects
from the existing authenticated overview. Moving does not unarchive or change pin
state. The same checked move RPC preserves chat memory and revokes one-time file
consent. Assignment/removal is blocked during active/unknown sends or Auto Repeat;
new project conversations retain the existing account defaults and draft safeguards.

Names and assignment dialogs use native keyboard/focus behavior, escaped text and
existing theme tokens. Renaming retains version checks; assignments refresh membership
before submitting and reject a stale chooser. Unknown mutation outcomes never trigger
automatic retries: close the editor, explicitly **Refresh projects** and inspect existing
state before another deliberate action. A chooser's read does not clear that recovery
guard. Project CRUD and membership refresh the sidebar through the shared overview;
there are no new endpoints, database changes or relaxed ownership checks.

Account-menu launching opens Chat Memory, dismisses the popup and restores focus to a
visible account/sidebar control on close. General Memory and project details preserve
Tools mutual exclusion and Auto Repeat's status/Stop slot. Project memory and files
remain scoped to the explicitly selected project, not whichever chat is active.

Conversation search still includes collapsed sections and folders, All/You/AI filters,
title highlighting, message excerpts and jumps. Matching parents temporarily expand;
clear search to restore saved disclosure choices. Disclosure buttons indicate their
temporary search state and do not overwrite preferences while search is active.

There are no queries on disclosure clicks. Concurrent overview reads share one request;
late results for a changed active chat are discarded and refreshed for the new context.
Status/overview reads have a ten-second abort timeout (mutating operations retain their
existing uncertain-outcome handling). Loading/failure/inactive notices are distinct
from **No projects**; a failed refresh retains the last confirmed tree. Before a valid
mapping is available, ordinary owned chats remain discoverable in Pinned/Recent. No
new backend endpoint, migration, permission or live database change is required.

The existing one-shot sidebar scroll bridge now accounts for asynchronous grouping
and still yields immediately to user input. Seven themes reuse existing tokens;
buttons expose expanded/controls state, visible focus and coarse-pointer touch targets.

Project membership uses a new linkage table: existing conversations remain
unassigned, with their IDs, model settings and messages untouched. Create/rename
projects, start a chat using existing account defaults, or move/unassign owned
chats. A nonempty project cannot be deleted: explicitly move/unassign chats and
remove its memories/files first. Common files are independent. Chat memory follows
its conversation; conversation deletion cascades only that scoped memory and
membership/consent records. No project deletion cascades user conversations/files.

Memory entries are explicit, inspectable and editable. Limits are 12 entries per
scope, 4,000 content characters per entry, 1,000 entries per account and 16,000
effective content characters per send (plus bounded titles/context labels).
If effective memory exceeds the request budget, sending fails before inserting
an accepted prompt; nothing is silently omitted or summarized. Each sequential
fallback attempt receives the same immutable snapshot. Project membership and
file readiness/version are rechecked before every provider attempt; stale scope
stops safely. No memory/file contents are added to persisted user prompts.
Regeneration may receive scoped memory, but never an earlier one-time file.
Rewrite, speech, titles and telemetry receive no Dropbox text.

Use **Save to…** on an owned completed AI response. The dialog retrieves the
currently selected effective version, shows its full text and binds saving to its
content hash. A changed response/project is rejected for review. Dropbox saves
preserve the complete readable Markdown bytes, including code/tables/Unicode;
provenance is separate metadata. Memory saves preserve the exact full response
only within the entry limit; oversized content explicitly offers shortening in
Memory or saving the full snapshot to Dropbox. No silent truncation/summarization.

The existing Export preview has Project/Common Dropbox save actions. They call
the same authenticated export builder and preserve Clean/Complete/Successful,
selected-group, date-range and TXT/MD/PDF/JSON semantics. Existing downloads are
unchanged. Generated exports and response snapshots count toward file limits.

## Private files and bounded extraction

Supported extensions: `.txt`, `.md`, `.csv`, `.json`, `.py`, `.js`, `.java`, `.pdf`,
`.docx`. Images are not supported in this iteration; scanned PDFs can be stored
but have no OCR/text access. Max 5 MiB/file, 50 MiB/account and 500 files, including
pending upload/deletion reservations. Duplicate display filenames are allowed;
opaque unique object IDs prevent overwrites or deletion of a different file.
Names are metadata only, never server paths. Renaming cannot change format.

UTF-8 text, MIME/signature and document structures are checked. Executables,
HTML/SVG/XML disguised as plain documents, general archives, active/embedded PDF
content, encrypted PDFs and unsafe DOCX relationships/entities/macros are rejected.
PDFs are limited to 100 pages. Every permitted page is checked for the existing
prohibited page actions/annotations even after text exceeds the AI budget. Once
oversized, extracted text is discarded and later text extraction is skipped;
metadata checks continue. Benign oversized PDFs remain private reference files. DOCX is limited to 200 members, 20 MiB expanded,
5 MiB/member and 100:1 expansion, with a standard Word main part and a narrow
internal member-type allowlist. Unsupported exotic Word/PDF structures fail closed.
Nothing executes or renders uploaded code/HTML; previews use plain `textContent`.
Downloads are authenticated, owner-checked attachments with no-store/nosniff.

`pypdf==7.1.0` is the only new declared dependency, for maintained text-PDF
parsing. DOCX uses Python’s bounded ZIP/XML libraries. Parsing runs in a separate
Python process, stripped of the server’s API-key environment, with 256 MiB memory,
3 CPU seconds, an 8-second wall timeout and at most two parsers per app worker.
Linux uses resource limits; Windows uses a Job Object and fails closed if its
limits cannot be established. Windows Job Object execution remains locally
unverified by Work. The child cannot make network connections. This is resource
isolation, not a claim of a complete OS security sandbox.

Only complete extracted text within 12,000 characters may be attached to AI.
Larger/scanned documents remain private downloadable reference files, with an
explicit extraction-unavailable explanation. They are never silently truncated
and presented as the whole file. Storage byte hashes/lengths are checked on reads.

Uploads first reserve quota atomically in metadata, then upload to a unique key
with upsert disabled, then mark ready. An uncertain upload stays `uploading` and
cannot be downloaded/granted. Deletion of an `uploading` record is blocked: an
in-flight Storage upload could commit after an attempted delete and orphan bytes.
Operator reconciliation must establish the outcome before any cleanup/retry.
For ready files, Delete first marks the record inaccessible, then
removes private bytes through Storage API, then removes metadata. Failures retain
an inaccessible `deleting` record and quota reservation; explicit Delete on that
same `deleting` ID is the recovery path. No automatic retries or duplicate uploads occur.
Unknown writes instruct the user to inspect/refresh workspace state before retrying.

## One-time AI file consent

Start/select a saved conversation first (the project manager can create an empty
chat). Choose **Use once with AI…** on one Common file or a file in the current
conversation’s project. The dialog displays the exact primary/backup model order
and requires a checked consent for that prompt and entire possible recipient chain.
It includes the OpenRouter upstream privacy warning. A mismatched chain cannot
be granted. Other projects’ files are denied even when the account owns both.

A five-minute, random grant is bound in PostgreSQL to user, conversation, project,
file ID/version/hash, prompt hash and ordered models. Atomic consumption occurs
before authenticated prompt/chain validation; failures after consumption cannot
roll it back. Concurrent replay permits only one claim. Expired, consumed, revoked,
changed-file or changed-project grants fail closed. Quota/grant coordination uses
per-account transaction advisory locks, across workers. There are at most 20 live
unused grants and 5,000 retained grant records per account; later retention cleanup
requires operator review, rather than silently deleting workspace/user data.

The browser keeps the grant only in memory, clears it for the first actual send,
revokes it on draft/model/fallback changes or Remove, and never passes it to Quick
Prompts/Auto Repeat. It is not saved in local/session storage or message history.
Canceled, rejected or uncertain sends are never automatically replayed. A request
that cannot reach authenticated consumption (e.g. invalid CSRF, unavailable
activation or network loss) cannot send file content; clear the indicator and obtain
fresh consent, and allow old grants to expire before reactivation/recovery testing.

No raw attached text is persisted just because it was attached. An AI reply may
naturally quote/summarize authorized material; that visible reply follows normal
conversation-history persistence. One-time access does not erase model-generated
reply content from history. No speech/title/rewrite/regen/edit flow can reuse a
past attached document automatically.

## Activation is NOT performed by Work

The user identified the existing Flask `SUPABASE_KEY` as a modern `sb_secret_`
key through a local prefix-only check without disclosing it. Its live effective
request authorization remains unverified. Work never reads/configures a real key.
The isolated workspace client reuses existing `SUPABASE_URL` and `SUPABASE_KEY`
only when `TARVX_WORKSPACES_ENABLED=1`. Default is Off. There is no second
credential dependency. Missing/malformed, publishable and legacy JWT keys are
rejected for this modern secret-key design. The prefix alone cannot activate the
feature: the client must prove `service_role` through the status RPC at later
approved activation. No Supabase Auth user JWT replaces that context:
persistence/refresh are disabled on the separate client. Its transport has fixed
timeouts, no redirects and no transport retries.
Flask integer-session ownership checks remain mandatory because this role bypasses RLS.

Migration source: `migrations/20261115165135_memory_projects.sql`, generated
with the CLI’s local-only `migration new` command. After the security correction,
the user separately authorized its execution. It was applied to the project as
`20261115184419_memory_projects`; do not reapply it. This UI task changes no SQL
or live resources. Known
existing user/conversation/message ID types were checked read-only as bigint in
the earlier preflight. Bucket provisioning is user/Main Chat work; its current state was not inspected
or changed during the UI task.

After separate authorization, the user/operator must:

1. Review SQL, bigint references, constraints, per-user locking, RLS and grants.
   The migration above is already applied; do not run it again. For a separate
   fresh environment, apply once through its separately approved process. It deliberately does
   not use `IF NOT EXISTS` to hide a conflicting partial schema. No existing
   application table grants/policies or historical data are relaxed/rewritten.
2. Verify exactly one **private** bucket named `tarvx-workspaces`; provision it
   through Storage Dashboard/API only if absent and separately approved, with a **5,242,880-byte** file limit and the supported MIME types
   in `workspace_extract.MIMES` (add documented text MIME aliases only if needed).
   Do not create a public bucket or browser upload/download policies. The migration
   adds a restrictive denial for anon/authenticated access to this bucket only,
   preserving policies for other buckets. Never manipulate `storage.objects` rows
   directly. No public/signed URLs are used by the app.
3. Reuse the already configured server-only `SUPABASE_KEY`; no new key is needed.
   Enable the flag only for the separately approved activation test. Never
   post/print the key. Existing main-client configuration remains unchanged;
   the isolated workspace client must not inherit a Supabase user JWT.
4. Run `flask --app app workspace-status` locally after authorization. It prints
   only a non-secret role/status. Require `workspace_role: service_role` and
   `ready: true`; this checks status-RPC privileges, RLS/browser denial and the
   private bucket/5 MiB setting. An unverified role or failure leaves routes inactive.
5. Verify direct anon/authenticated Data API and Storage access is denied, including
   when other permissive bucket policies exist. Verify cross-user negative cases
   through Flask. Human-review the complete policy definition: target
   `storage.objects`, RLS enabled, restrictive `FOR ALL`, exactly `anon` and
   `authenticated`, with both `USING` and `WITH CHECK` excluding only
   `tarvx-workspaces`. The status RPC verifies these catalog attributes and exact
   `pg_get_expr(..., false)` output for both predicates. Unexpected deparsing or
   an equivalent rewritten expression fails closed and needs review; never
   bypass the check based on the policy name. Inspect every new table/function
   privilege; do not substitute an SQL Editor `postgres` result for the actual
   workspace runtime role.
6. Use two local sessions/processes to validate quota reservations and grant replay
   against the real PostgreSQL transaction behavior. Then perform local acceptance
   below. Mocked locks/storage are not proof of live RPC or Storage integration.

With flag Off/missing existing backend secret/schema/bucket, new routes fail safely and
ordinary chat remains usable without claiming memory was loaded. Once an active
workspace is known/expected, an outage blocks that send before accepting a prompt,
rather than silently omitting scoped memory. Disable the feature explicitly to
resume ordinary sends without workspace context while investigating.

Safe rollback is to turn the flag Off and restart workers. Keep private bytes,
metadata and the restrictive bucket denial intact. Do not reset/truncate/drop tables
or delete a bucket to recover. Inspect `uploading`/`deleting` rows and matching opaque
objects; recover `deleting` rows with the approved per-file UI deletion; reconcile
`uploading` rows through a separately reviewed operator procedure after the
remote upload is known to have quiesced. Expired consent retention and orphan handling need explicit
operator review; no background cleanup is introduced.

## Verification and remaining acceptance

Run `python tools/run_tests.py` for offline network-denied Python tests. New
`tests/test_workspaces.py` uses synthetic RPC/storage; `tests/browser/workspaces.cjs`
uses the existing Playwright/Chromium loopback harness. Test-only workspace controls
exist only in `tests/browser/server.py`. See Work’s completion report for executed
regression suites/counts. The initial SQL checks were static; the later separately authorized application
verified the live table grants/RLS and policy predicate. This UI task performs no
live SQL checks or activation.
`tests/test_workspace_security_checks.py` evaluates the actual extracted policy
predicate against synthetic catalogs using SQLite function/array shims; it does
not execute PostgreSQL or prove real catalog deparsing/role permissions. Real
PostgreSQL readiness plus direct Data API/Storage negative tests as both browser
roles remain required at separately approved activation.

After schema/storage authorization: test creation/moves and memory scope with
all providers and mixed fallback; full selected-version response saves, every
export format/mode/filter, upload/preview/download/rename/delete, one file for one
send and no later automatic access; changed/expired/replayed grants; two-account
isolation, two-process quotas, Windows parsing, responsive themes, audio and existing
UI regressions. Storage permissions, effective live role, PostgreSQL RPC behavior,
real provider acceptance and local Chrome testing are pending user review.

Official references reviewed for implementation:

- https://supabase.com/docs/guides/getting-started/api-keys
- https://supabase.com/docs/guides/storage/security/access-control
- https://supabase.com/docs/guides/storage/schema/design
- https://supabase.com/docs/reference/python/storage-from-upload
- https://pypi.org/project/pypdf/7.1.0/

## Short local UI acceptance (user-run)

1. On this feature branch, verify ordinary chat with Workspace inactive first.
   Use real workspace operations only after the separate activation checks above.
2. In the sidebar, create a project, use conversation menus to add/move/remove chats,
   and use its row menu to rename/delete-empty/start a chat. Open its details arrow; add/edit
   Project Memory and upload/preview/rename/download/delete a project file. Confirm
   that selecting another project alone does not move the chat. Unassign a chat
   and verify its own Chat Memory remains separate.
3. Open Chat Memory and Common Dropbox separately. Save a complete selected AI
   response to each intended destination. Grant one stored file to one manual
   send, review the displayed recipient chain and verify the next send has no
   automatic file attachment. Change the draft/model to check consent revocation.
4. Open Tools: all four sections start closed, several can stay expanded together,
   and entered fields survive adjacent toggles. Test Alt+X, Alt+/, export modes,
   dates, selected messages, preview, downloads and both Dropbox destinations.
5. Arm/run a short Auto Repeat, switch between Tools and Workspace, confirm status
   persists and use Stop. Check Escape, focus return and mobile backdrop dismissal.
6. Repeat the layout checks in all seven themes on desktop, narrow and short-height
   Chrome windows. Confirm composer, models/fallback, audio and conversation sidebar
   behavior still match your normal workflow. Mocked browser checks do not establish
   real Supabase/provider acceptance.

7. Open account menu → Memory & Projects and close the panel. Toggle Pinned, Projects
   and Recent independently, plus two folders. Open a nested chat, pin/unpin it,
   move/unassign it and check its placement. Search while its folder is collapsed,
   open a message match, then clear search and confirm saved collapse choices return.
   Repeat on mobile and another account. The sidebar checks use synthetic services;
   live Supabase permissions and user local acceptance remain separate.

Focused sidebar coverage is in `tests/test_sidebar.py`, `tests/browser/project_organization.cjs`, `tests/browser/sidebar.cjs`
and `tests/browser/sidebar_projects.cjs`; workspace, keyboard, New Chat, API-key and
walkthrough suites provide related regressions. The new tree suite includes seven
themes at 1440/390/320px, independent persisted disclosures, unavailable storage,
two accounts, shared slow reads, failed refreshes, project CRUD/membership, archive
isolation, nested role-filtered message jumps, pinned shortcuts and unique form IDs.

The broader `tests/browser/new_chat.cjs` suite has 13 inherited composer-centering
assertion failures (12 mobile theme/width combinations and one desktop). They were
reproduced against the exact starting application snapshot at
`d7cd79fd7e99c53c8684e6f1463df818961533bd`, with identical measured geometry before
and after this sidebar change. They remain outside this navigation scope. Its old
shortcuts-dialog assertion now checks the already-existing Tools/Keyboard Shortcuts
section. No composer layout or shortcuts implementation was redesigned.

## Project Delete follow-up (inactive implementation)

The sidebar's legacy empty-only deletion action is replaced by the separately
gated Project Delete confirmation and recoverable backend. Conversations are
kept by default; deleting member conversations requires an explicit unchecked-
by-default checkbox. See [project-deletion.md](project-deletion.md) for the
durable operation/Storage protocol, pending-upload safeguards and limitations.

The forward migration `20261117060000_safe_project_deletion.sql` is prepared,
**not executed**. Both application and operator-controlled database activation
gates remain off by default. Code review is not proof of real database/Storage
safety; offline Python/browser tests and live activation are unverified.
This supersedes earlier empty-project-only behavior descriptions when the
separately approved migration/configuration are activated.
