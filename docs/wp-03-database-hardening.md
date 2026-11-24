# WP-03 database hardening

WP-03 stacks on WP-02 commit `5972277abe33446c3d05b64d6873e68a4e153997`. The live database was inspected through catalogs, migration metadata and advisor results. The branch contains SQL for a separate, authorized release.

## Live inventory and changes

- All 17 public application tables had RLS enabled and no browser policies. Direct `anon` and `authenticated` table grants remained on `users`, `conversations` and `messages`, plus grants on their three owned ID sequences. No direct column grants or browser-role memberships were observed. The permissions migration revokes access on those six objects, removes any direct residual column grants to the same roles or `PUBLIC`, and rolls back if effective browser access remains or required service access is missing.
- The effective-messages view is `security_invoker` and service-only. None of the 32 public application functions were executable by browser roles. The public-schema defaults are broad for future objects, so new migrations must keep explicit grants and revocations. WP-03 changes the named objects only and creates no tables, views or RPCs.
- Flask uses the backend Supabase client for tables and RPCs. The two live Storage buckets were private. The workspace bucket had a restrictive browser-denial policy. The browser uses signed transfer URLs with the scoped token and publishable key when required. WP-03 has no Storage DDL and leaves that path in place.
- The security advisor reported one mutable function search path and 17 informational RLS-without-policy findings. WP-03 pins `complete_ai_prompt(bigint,bigint,text)` to `pg_catalog, pg_temp`. The verified body already qualifies `public.messages`. The migration preserves the function body, owner, invoker mode, signature, grants and older unlinked reply format. The informational findings describe the intended server-only table design. [Search-path linter](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable) · [RLS linter](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)

## Completion compatibility

| RPC | Evidence and disposition |
| --- | --- |
| `tarvx_regen_complete_linked` | Installed. The default Flask model-completion path passes the authenticated session owner. The RPC takes the chat advisory lock, verifies and locks the owned conversation, and delegates to the linked writer. |
| `complete_ai_prompt_with_model` | Installed and service-only. In one transaction it advances the matching pending user prompt, marks it verified and inserts a reply linked to that prompt. The trigger and unique index enforce a completed, same-conversation prompt and one linked reply. This legacy signature has no owner parameter. Flask performs its ownership check and only falls back to it when PostgREST reports the linked RPC was absent before dispatch. |
| `complete_ai_prompt` | Installed and service-only. It retains its legacy contract. The first WP-03 migration sets its search path. |
| `complete_ai_prompt_with_model_v2` | Absent in live catalogs. The old review file remains historical. Flask retains its explicit selection for installations that independently provide an owner-bound, linked implementation of this RPC. |

Vercel lists the name `AI_COMPLETION_RPC` for Production and Preview. The values were outside this inspection. Before release, verify the selected mode against the target schema using configuration metadata or a non-secret allowlisted mode probe. The installed linked path already handles authorization and atomic persistence. Review-only historical SQL must stay out of the release sequence.

Regeneration, edit cancellation, first-send recovery and project deletion use different server-only functions and ownership checks. The database fixture exercises the real project deletion and regeneration migrations alongside WP-02. The checked-in browser and Flask paths also retain session/CSRF gates, project and conversation owner filters, consent, signed file transfers, export scope and admin access checks.

## Index decisions

| Index or advisory FK | Decision and evidence |
| --- | --- |
| `conversations(user_id, created_at DESC)` | Add. Supports the per-owner sidebar order and the account-to-conversation FK lookup. The prior receipt index is partial. The live heap was 16 KiB with an estimated 64 rows. |
| `messages(conversation_id, id)` | Add. Supports completed provider history and exports in ID order, and full conversation-delete cascades. The pending-prompt and WP-02 dispatch indexes are partial. The live heap was 176 KiB with an estimated 367 rows. |
| `tarvx_file_grants_conversation_id_fkey` | Defer. Seven estimated grant rows. The current owner/expiry path has an index. Reassess cascade scans as grant volume grows. |
| `tarvx_file_grants_file_id_fkey` | Defer. Same small grant table. A distinct file-only index would add a second write cost for every grant. |
| `tarvx_memories_conversation_id_fkey` | Defer. Four estimated rows. The existing `(user_id, conversation_id)` index covers the owner-scoped path. Reassess conversation-only cascade cost if it grows. |
| `tarvx_files_project_id_user_id_fkey` | Defer. Four estimated rows. Existing `(user_id, project_id)` supports equality on both columns for owner-scoped queries. |
| `tarvx_memories_project_id_user_id_fkey` | Defer. Four estimated rows. Existing `(user_id, project_id)` supports the owner-scoped path and equality on both key columns. |
| `tarvx_project_chats_project_id_user_id_fkey` | Defer. Four estimated rows. Existing `(user_id, project_id)` supports owned project lookup. |
| `tarvx_regeneration_revision` | Defer. Sixteen estimated rows. Existing conversation, reply and revision-identity indexes support narrower lookups. A new wide revision index needs measured benefit. |

The seven live advisor entries remain open. Each new btree costs storage and index maintenance on writes to its table. The index migration skips an existing valid, ready, non-partial btree with the same leading key. The transactional build takes a write-conflicting SHARE lock, with a 2-second lock timeout, a 15-second build-statement timeout, and an 8 MiB heap guard for each candidate. If a target outgrows this bound, prepare separately reviewed `CREATE INDEX CONCURRENTLY` statements and run each outside a transaction block. [PostgreSQL index build behavior](https://www.postgresql.org/docs/17/sql-createindex.html) · [FK advisor](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys)

## Ordered release and rollback

1. Obtain separate authorization for live changes. Verify the target and Preview database isolation, backend role, completion mode, catalog signatures and function fingerprints. Capture the exact direct ACLs on the three core tables, their columns and ID sequences, the legacy function settings, and existing comparable indexes. Recheck table size and traffic before reserving a quiet window.
2. Check migration history against target catalogs. The live ledger uses different versions from several repository filenames and omits some installed prerequisites. Verify receipt and regeneration-lifecycle objects in the target schema. Apply and verify WP-02's `20261124000100_authentication_abuse_protection.sql`, then `20261124000200_quota_aware_regeneration.sql`, if still required by the separately approved WP-02 rollout.
3. Apply [the permission and search-path migration](../database/20261124135830_wp03_database_permissions.sql), then [the two chat indexes](../database/20261124135833_wp03_chat_foreign_key_indexes.sql). Each file is a separate transaction. Pause on preflight drift or lock timeout and inspect the catalog before retrying. Check effective browser and backend privileges, the legacy search path, new index validity, and WP-02's service-only grants. Rerun live advisors only after authorized application.
4. In an approved isolated application environment, verify login, new and existing chat, linked replies, recovery, edit and regenerate, quota behavior, and private signed transfers. The branch requires no Flask configuration change for the verified default completion path.
5. If verification fails, prefer a scoped forward fix. Restore only the recorded ACL differences on the six target objects if explicitly approved. Restore the legacy function's prior `search_path` setting with `ALTER FUNCTION ... RESET search_path` only if the captured setting was absent. If an index rollback is necessary, confirm it was created by this migration, then drop just that index with `DROP INDEX CONCURRENTLY` outside a transaction. A failed migration transaction rolls back its own changes. Preserve WP-02 tables, routines, history and data throughout.

## Isolated verification

```sh
python tools/run_tests.py --repeat 2
python tests/wp02_postgres.py
python tests/wp03_postgres.py
node tests/test_database_rpc.cjs
```

The PostgreSQL checks need `psycopg` and `pgserver` locally. Set `WP03_POSTGRES_BIN` to a PostgreSQL installation's bin directory to use that version for WP-03. The runner launches its own loopback-only cluster with synthetic rows, checks, roles and Storage metadata. A separate Supabase Storage service is needed to exercise actual signed HTTP transfers.
