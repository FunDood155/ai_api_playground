-- Review and apply only with separate authorization. No deletion runs during installation.
BEGIN;

-- Explicit workspace starts and user-customized chats must remain intentional
-- even if a later rename clears workspace_title_state.
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS empty_chat_intentional boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION public.tarvx_keep_intentional_empty_chat()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.workspace_title_state IS NOT NULL OR NEW.is_pinned OR NEW.is_archived THEN
   NEW.empty_chat_intentional:=true;
 END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.empty_chat_intentional OR OLD.workspace_title_state IS NOT NULL
      OR OLD.is_pinned OR OLD.is_archived OR NEW.title IS DISTINCT FROM OLD.title THEN
     NEW.empty_chat_intentional:=true;
   END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tarvx_keep_intentional_empty_chat() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS tarvx_keep_intentional_empty_chat ON public.conversations;
CREATE TRIGGER tarvx_keep_intentional_empty_chat BEFORE INSERT OR UPDATE ON public.conversations
 FOR EACH ROW EXECUTE FUNCTION public.tarvx_keep_intentional_empty_chat();

-- Keep one shared, conservative classification for the sidebar and the sweeper.
-- In particular, first-send/attachment receipts are durable duplicate fences.
CREATE OR REPLACE FUNCTION public.tarvx_abandoned_empty_chat_ids(p_uid bigint)
RETURNS TABLE(conversation_id bigint)
LANGUAGE sql STABLE SET search_path TO pg_catalog,pg_temp AS $$
 SELECT c.id FROM public.conversations c
 WHERE c.user_id=p_uid AND p_uid>0
   AND c.created_at < statement_timestamp()-interval '48 hours'
   AND c.new_chat_request_id IS NULL AND c.new_chat_request_prompt_id IS NULL
   AND c.workspace_title_state IS NULL AND NOT c.empty_chat_intentional
   AND c.title IS DISTINCT FROM 'New chat'
   AND NOT c.is_pinned AND NOT c.is_archived
   AND c.prompt_tools='{"auto_repeat":{"count":1,"prompt":"","retry_once":false},"quick_prompts":[]}'::jsonb
   AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id=c.id)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_project_chats p WHERE p.conversation_id=c.id)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_memories m WHERE m.conversation_id=c.id OR m.source->>'conversation_id'=c.id::text)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_memory_revisions m WHERE m.source->>'conversation_id'=c.id::text)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_files f WHERE f.source->>'conversation_id'=c.id::text)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_file_grants g WHERE g.conversation_id=c.id)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_regenerations r WHERE r.conversation_id=c.id)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_assistant_task_reviews r WHERE r.conversation_id=c.id)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_assistant_receipts r WHERE r.command->>'conversation_id'=c.id::text OR r.result->>'conversation_id'=c.id::text
       OR r.command#>>'{data,conversation_id}'=c.id::text OR r.command#>>'{data,source,conversation_id}'=c.id::text
       OR r.result#>>'{entry,source,conversation_id}'=c.id::text)
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_project_delete_ops o WHERE c.id=ANY(o.chat_ids))
   AND NOT EXISTS (SELECT 1 FROM public.tarvx_ai_leases l WHERE l.user_id=c.user_id AND l.expires_at>statement_timestamp());
$$;
REVOKE ALL ON FUNCTION public.tarvx_abandoned_empty_chat_ids(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_abandoned_empty_chat_ids(bigint) TO service_role;

-- A bounded maintenance job. Acquire the same chat lock as message insertion,
-- and the workspace owner lock; never wait for a busy conversation or writer.
-- Row FOR UPDATE excludes concurrent FK inserts, including non-user messages.
-- Recheck on a fresh READ COMMITTED statement after taking both locks.
CREATE OR REPLACE FUNCTION public.tarvx_cleanup_abandoned_empty_chats()
RETURNS integer LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $$
DECLARE candidate record; removed integer:=0;
BEGIN
 IF current_setting('transaction_isolation') <> 'read committed' THEN
   RAISE EXCEPTION 'Empty chat cleanup requires READ COMMITTED';
 END IF;
 FOR candidate IN
   SELECT c.id,c.user_id FROM public.conversations c
   WHERE c.created_at<statement_timestamp()-interval '48 hours'
     AND c.user_id IS NOT NULL AND c.id IN (SELECT conversation_id FROM public.tarvx_abandoned_empty_chat_ids(c.user_id))
   ORDER BY c.created_at,c.id LIMIT 100
 LOOP
   BEGIN
     IF NOT pg_try_advisory_xact_lock(hashtextextended('tarvx-workspace:'||candidate.user_id::text,0))
        OR NOT pg_try_advisory_xact_lock(hashtextextended('tarvx-regeneration:chat:'||candidate.id::text,0)) THEN CONTINUE; END IF;
     PERFORM 1 FROM public.conversations c WHERE c.id=candidate.id AND c.user_id=candidate.user_id FOR UPDATE NOWAIT;
     IF NOT FOUND THEN CONTINUE; END IF;
     DELETE FROM public.conversations c WHERE c.id=candidate.id AND c.user_id=candidate.user_id
       AND c.id IN (SELECT conversation_id FROM public.tarvx_abandoned_empty_chat_ids(candidate.user_id));
     IF FOUND THEN removed:=removed+1; END IF;
   EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
     -- Existing workspace/regeneration guards can legitimately reject the delete.
     -- Never retry or weaken those guards; the next scheduled pass can reconsider.
     CONTINUE;
   WHEN raise_exception THEN
     IF SQLERRM NOT IN ('tarvx_project_deletion_conflict','tarvx_project_deletion_in_progress','tarvx_regeneration_in_progress') THEN RAISE; END IF;
     CONTINUE;
   END;
 END LOOP;
 RETURN removed;
END $$;
-- Only the database job owner runs the global sweeper (not the Data API).
REVOKE ALL ON FUNCTION public.tarvx_cleanup_abandoned_empty_chats() FROM PUBLIC,anon,authenticated,service_role;

-- Keep existing cleanup-stale-prompts and other jobs untouched. On a fresh
-- install where pg_cron is absent the operator must enable it separately.
DO $$
BEGIN
 IF to_regnamespace('cron') IS NOT NULL THEN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
   IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='tarvx-cleanup-abandoned-empty-chats' AND username=current_user) THEN
     PERFORM cron.schedule('tarvx-cleanup-abandoned-empty-chats','17 * * * *','SELECT public.tarvx_cleanup_abandoned_empty_chats()');
   END IF;
  END IF;
 END IF;
END $$;
COMMIT;
