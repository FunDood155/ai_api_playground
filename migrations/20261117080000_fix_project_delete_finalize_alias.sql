-- BUG_05: REVIEW ONLY / NOT EXECUTED BY WORK.
-- Apply this new patch only after separate approval; never replay the original
-- 20261117060000 migration. Existing cleaning operations and activation stay intact.
BEGIN;
DO $preflight$
BEGIN
 IF to_regprocedure('public.tarvx_project_delete(bigint,text,jsonb)') IS NULL
  OR to_regclass('public.tarvx_project_delete_config') IS NULL THEN
  RAISE EXCEPTION 'Install and verify the existing Project Delete migration first';
 END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION public.tarvx_project_delete(p_user bigint,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE op public.tarvx_project_delete_ops%ROWTYPE; p public.tarvx_projects%ROWTYPE;
 f public.tarvx_files%ROWTYPE; entry public.tarvx_project_delete_files%ROWTYPE;
 pid uuid:=nullif(p_data->>'project_id','')::uuid;
 oid uuid:=nullif(p_data->>'operation_id','')::uuid; cid bigint;
BEGIN
 IF current_user<>'service_role' OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN
  RETURN jsonb_build_object('error','Project access denied.','status',403);
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'Project deletion requires READ COMMITTED'; END IF;
 IF public.tarvx_project_delete_status()->>'ready' IS DISTINCT FROM 'true' THEN
  RETURN jsonb_build_object('error','Project Delete is not activated. Separate database and application verification is required.','status',503);
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tarvx-workspace:'||p_user::text,0));
 IF p_action='preview' THEN
  -- Reopening a frozen project discovers the SAME recoverable operation.
  SELECT * INTO op FROM public.tarvx_project_delete_ops
   WHERE user_id=p_user AND project_id=pid AND state IN ('cleaning','finalizing') ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN
   SELECT * INTO p FROM public.tarvx_projects WHERE id=pid AND user_id=p_user;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','Project not found.','status',404); END IF;
   IF (SELECT count(*) FROM public.tarvx_project_delete_ops WHERE user_id=p_user)>=1000 THEN
    RETURN jsonb_build_object('error','Deletion log limit reached. Ask the operator to review retention.','status',409);
   END IF;
   INSERT INTO public.tarvx_project_delete_ops(id,user_id,project_id,project_name,snapshot,chat_ids)
    VALUES(oid,p_user,pid,p.name,public.tarvx_project_delete_snapshot(p_user,pid),
     coalesce((SELECT array_agg(conversation_id ORDER BY conversation_id) FROM public.tarvx_project_chats WHERE project_id=pid),'{}'::bigint[]))
    RETURNING * INTO op;
  END IF;
 ELSE
  SELECT * INTO op FROM public.tarvx_project_delete_ops WHERE id=oid AND user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','Deletion operation not found.','status',404); END IF;
 END IF;
 IF p_action='begin' THEN
  IF jsonb_typeof(p_data->'delete_conversations') IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('error','Choose whether to delete conversations explicitly.','status',400); END IF;
  IF op.state<>'prepared' THEN
   IF op.delete_conversations IS DISTINCT FROM (p_data->>'delete_conversations')::boolean THEN
    RETURN jsonb_build_object('error','Deletion choice is already fixed. Check this operation status.','status',409);
   END IF;
  ELSE
   IF EXISTS(SELECT 1 FROM public.tarvx_project_delete_ops WHERE project_id=op.project_id AND id<>op.id AND state IN ('cleaning','finalizing')) THEN
    RETURN jsonb_build_object('error','This project already has a deletion operation. Close and reopen Delete Project to resume it.','status',409);
   END IF;
   IF clock_timestamp()>op.expires_at OR op.snapshot IS DISTINCT FROM public.tarvx_project_delete_snapshot(p_user,op.project_id)
    OR NOT EXISTS(SELECT 1 FROM public.tarvx_projects WHERE id=op.project_id AND user_id=p_user) THEN
    RETURN jsonb_build_object('error','Project contents changed or confirmation expired. Close and review the project again.','status',409);
   END IF;
   IF EXISTS(SELECT 1 FROM public.tarvx_project_chats m LEFT JOIN public.conversations c ON c.id=m.conversation_id
     WHERE m.project_id=op.project_id AND (m.user_id<>p_user OR c.user_id IS DISTINCT FROM p_user))
    OR EXISTS(SELECT 1 FROM public.tarvx_memories WHERE project_id=op.project_id AND user_id<>p_user)
    OR EXISTS(SELECT 1 FROM public.tarvx_files WHERE project_id=op.project_id AND user_id<>p_user) THEN
    RETURN jsonb_build_object('error','Project ownership could not be verified. No deletion started.','status',409);
   END IF;
   IF EXISTS(SELECT 1 FROM public.tarvx_files WHERE project_id=op.project_id AND state<>'ready') THEN
    RETURN jsonb_build_object('error','Resolve pending or uncertain file uploads/deletions with the operator before deleting this project. No deletion started.','status',409);
   END IF;
   IF EXISTS(SELECT 1 FROM public.tarvx_files WHERE project_id=op.project_id
    AND object_key IS DISTINCT FROM p_user::text||'/'||op.project_id::text||'/'||id::text) THEN
    RETURN jsonb_build_object('error','Private file ownership metadata is invalid. No deletion started.','status',409);
   END IF;
   -- Guarded writers cannot enter while this workspace lock is held. Existing
   -- pending/unknown work is never superseded, canceled or deleted by this RPC.
   IF EXISTS(SELECT 1 FROM public.messages WHERE conversation_id=ANY(op.chat_ids) AND status='pending')
    OR EXISTS(SELECT 1 FROM public.tarvx_regenerations WHERE conversation_id=ANY(op.chat_ids) AND state IN ('running','unknown')) THEN
    RETURN jsonb_build_object('error','Resolve active or uncertain conversation requests before deleting the project. No deletion started.','status',409);
   END IF;
   INSERT INTO public.tarvx_project_delete_files(operation_id,file_id,object_key)
    SELECT op.id,id,object_key FROM public.tarvx_files WHERE project_id=op.project_id AND user_id=p_user;
   -- Burn project-file grants and all member-chat grants before freezing.
   UPDATE public.tarvx_file_grants SET used_at=clock_timestamp() WHERE user_id=p_user AND
    (project_id=op.project_id OR conversation_id=ANY(op.chat_ids) OR file_id IN
     (SELECT file_id FROM public.tarvx_project_delete_files WHERE operation_id=op.id));
   UPDATE public.tarvx_project_delete_ops SET state='cleaning',delete_conversations=(p_data->>'delete_conversations')::boolean
    WHERE id=op.id RETURNING * INTO op;
  END IF;
 ELSIF p_action='file_begin' THEN
  IF op.state='cleaning' THEN
   SELECT * INTO entry FROM public.tarvx_project_delete_files WHERE operation_id=op.id AND NOT done ORDER BY file_id LIMIT 1 FOR UPDATE;
   IF FOUND THEN
    SELECT * INTO f FROM public.tarvx_files WHERE id=entry.file_id AND user_id=p_user AND project_id=op.project_id FOR UPDATE;
    IF NOT FOUND OR f.object_key IS DISTINCT FROM entry.object_key OR f.state NOT IN ('ready','deleting') THEN
     RETURN jsonb_build_object('error','Tracked file changed. Operator reconciliation is required.','status',409);
    END IF;
    -- Safe two-phase lifecycle: metadata retained until confirmed Storage removal.
    -- A narrowly scoped finalizer transaction authorizes only this state change.
    UPDATE public.tarvx_project_delete_ops SET state='finalizing',finalizing_xid=pg_catalog.pg_current_xact_id()::text WHERE id=op.id;
    UPDATE public.tarvx_files SET state='deleting',version=version+CASE WHEN state='ready' THEN 1 ELSE 0 END WHERE id=f.id AND user_id=p_user;
    UPDATE public.tarvx_project_delete_ops SET state='cleaning',finalizing_xid=NULL WHERE id=op.id;
    RETURN jsonb_build_object('operation_id',op.id,'state','cleaning','project_id',op.project_id,'file',jsonb_build_object('id',f.id,'object_key',entry.object_key));
   END IF;
  END IF;
 ELSIF p_action='file_finish' THEN
  IF op.state<>'cleaning' THEN RETURN jsonb_build_object('error','Deletion is not awaiting file cleanup.','status',409); END IF;
  SELECT * INTO entry FROM public.tarvx_project_delete_files WHERE operation_id=op.id AND file_id=(p_data->>'file_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','File is outside this deletion operation.','status',404); END IF;
  IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='tarvx-workspaces' AND name=entry.object_key) THEN
   RETURN jsonb_build_object('error','Private Storage removal is unconfirmed. Resume this same deletion after inspection.','status',409);
  END IF;
  UPDATE public.tarvx_project_delete_files SET done=true WHERE operation_id=op.id AND file_id=entry.file_id;
 ELSIF p_action='finish' THEN
  IF op.state='cleaning' THEN
   IF EXISTS(SELECT 1 FROM public.tarvx_project_delete_files WHERE operation_id=op.id AND NOT done)
    OR EXISTS(SELECT 1 FROM storage.objects s WHERE s.bucket_id='tarvx-workspaces' AND s.name IN
     (SELECT object_key FROM public.tarvx_project_delete_files WHERE operation_id=op.id)) THEN
    RETURN jsonb_build_object('error','Private file cleanup is incomplete. Resume the same deletion.','status',409);
   END IF;
   IF (SELECT count(*) FROM public.conversations WHERE id=ANY(op.chat_ids) AND user_id=p_user)<>pg_catalog.cardinality(op.chat_ids)
    OR (SELECT count(*) FROM public.tarvx_files WHERE project_id=op.project_id AND user_id=p_user)<>(SELECT count(*) FROM public.tarvx_project_delete_files WHERE operation_id=op.id)
    OR op.chat_ids IS DISTINCT FROM coalesce((SELECT array_agg(conversation_id ORDER BY conversation_id) FROM public.tarvx_project_chats WHERE project_id=op.project_id),'{}'::bigint[])
    OR EXISTS(SELECT 1 FROM public.conversations WHERE id=ANY(op.chat_ids) AND user_id<>p_user)
    OR EXISTS(SELECT 1 FROM public.messages WHERE conversation_id=ANY(op.chat_ids) AND status='pending')
    OR EXISTS(SELECT 1 FROM public.tarvx_regenerations WHERE conversation_id=ANY(op.chat_ids) AND state IN ('running','unknown'))
    OR EXISTS(SELECT 1 FROM public.tarvx_files file_row WHERE file_row.project_id=op.project_id AND NOT EXISTS(
     SELECT 1 FROM public.tarvx_project_delete_files l WHERE l.operation_id=op.id AND l.file_id=file_row.id AND l.object_key=file_row.object_key AND l.done AND file_row.state='deleting')) THEN
    RETURN jsonb_build_object('error','Frozen resource state changed. Operator reconciliation is required.','status',409);
   END IF;
   UPDATE public.tarvx_project_delete_ops SET state='finalizing',finalizing_xid=pg_catalog.pg_current_xact_id()::text WHERE id=op.id;
   -- All final database changes roll back together on any FK/guard conflict.
   DELETE FROM public.tarvx_file_grants WHERE user_id=p_user AND
    (project_id=op.project_id OR conversation_id=ANY(op.chat_ids) OR file_id IN
     (SELECT file_id FROM public.tarvx_project_delete_files WHERE operation_id=op.id));
   DELETE FROM public.tarvx_files WHERE project_id=op.project_id AND user_id=p_user;
   DELETE FROM public.tarvx_memories WHERE project_id=op.project_id AND user_id=p_user;
   DELETE FROM public.tarvx_project_chats WHERE project_id=op.project_id AND user_id=p_user;
   IF op.delete_conversations THEN
    FOREACH cid IN ARRAY op.chat_ids LOOP
     PERFORM public.tarvx_regen_lock('chat',cid);
     DELETE FROM public.conversations WHERE id=cid AND user_id=p_user;
    END LOOP;
   END IF;
   DELETE FROM public.tarvx_projects WHERE id=op.project_id AND user_id=p_user;
   IF NOT FOUND THEN RAISE EXCEPTION 'Project finalization ownership conflict'; END IF;
   UPDATE public.tarvx_project_delete_ops SET state='complete',completed_at=clock_timestamp(),finalizing_xid=NULL WHERE id=op.id RETURNING * INTO op;
  END IF;
 ELSIF p_action NOT IN ('preview','status') THEN
  RETURN jsonb_build_object('error','Unsupported deletion operation.','status',400);
 END IF;
 RETURN jsonb_build_object('operation_id',op.id,'project_id',op.project_id,'project_name',op.project_name,
  'state',op.state,'delete_conversations',op.delete_conversations,'conversation_ids',to_jsonb(op.chat_ids::text[]),
  'file_count',CASE WHEN op.state='prepared' THEN (SELECT count(*) FROM public.tarvx_files WHERE project_id=op.project_id AND user_id=p_user) ELSE (SELECT count(*) FROM public.tarvx_project_delete_files WHERE operation_id=op.id) END,
  'files_remaining',(SELECT count(*) FROM public.tarvx_project_delete_files WHERE operation_id=op.id AND NOT done));
END $$;

-- Same exact fingerprint expression as the installed migration. Recompute source
-- contract atomically with the function change; do not update enabled or grants.
UPDATE public.tarvx_project_delete_config SET contract_digest=(SELECT pg_catalog.md5(string_agg(p.oid::text||':'||p.prosrc||':'||p.prosecdef::text||':'||p.proowner::text||':'||p.provolatile::text||':'||coalesce(p.proconfig::text,''),'|' ORDER BY p.oid)) FROM pg_catalog.pg_proc p WHERE p.oid IN (to_regprocedure('public.tarvx_project_delete_snapshot(bigint,uuid)'),to_regprocedure('public.tarvx_project_delete_guard()'),to_regprocedure('public.tarvx_workspace(bigint,text,jsonb)'),to_regprocedure('public.tarvx_workspace_before_project_delete(bigint,text,jsonb)'),to_regprocedure('public.tarvx_project_delete_status()'),to_regprocedure('public.tarvx_project_delete(bigint,text,jsonb)'))) WHERE singleton;
COMMIT;
