# Memory & Projects — offline implementation, activation pending

This child feature is based on `feature/openrouter_models` commit
`12e94f06533445ae0201f26b66e39b23b0275046`. It retains the nine text models,
explicit mixed-provider Custom fallback, Gemini-only Automatic routing and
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

The sidebar opens projects, memory and distinct Project/Common Dropbox views.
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

Review-only migration: `migrations/20261115165135_memory_projects.sql`, generated
with the CLI’s local-only `migration new` command. It was not executed. Known
existing user/conversation/message ID types were checked read-only as bigint in
the earlier preflight. No live bucket exists from this Work implementation.

After separate authorization, the user/operator must:

1. Review SQL, bigint references, constraints, per-user locking, RLS and grants.
   Apply once transactionally through the approved process. It deliberately does
   not use `IF NOT EXISTS` to hide a conflicting partial schema. No existing
   application table grants/policies or historical data are relaxed/rewritten.
2. Create exactly one **private** bucket named `tarvx-workspaces` through Storage
   Dashboard/API, with a **5,242,880-byte** file limit and the supported MIME types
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
regression suites/counts. SQL is statically parsed only, not applied/executed.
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
