-- REVIEW ONLY / NOT EXECUTED. Pause all application writers before approved
-- application. This migration DOES NOT activate destructive project deletion.
-- Requires existing workspace + linked exchange/regeneration migrations.
BEGIN;
DO $preflight$
BEGIN
 IF current_setting('server_version_num')::integer<150000
 OR to_regprocedure('public.tarvx_workspace(bigint,text,jsonb)') IS NULL
 OR to_regprocedure('public.tarvx_regen_lock(text,bigint)') IS NULL
 OR to_regclass('public.tarvx_regenerations') IS NULL
 OR to_regprocedure('public.tarvx_workspace_before_project_delete(bigint,text,jsonb)') IS NOT NULL
 OR to_regclass('public.tarvx_project_delete_ops') IS NOT NULL THEN
  RAISE EXCEPTION 'Review project deletion prerequisites or already installed migration';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='service_role' AND rolbypassrls AND NOT rolsuper)
 OR pg_catalog.pg_has_role('anon','service_role','MEMBER')
 OR pg_catalog.pg_has_role('authenticated','service_role','MEMBER') THEN
  RAISE EXCEPTION 'Verified server-only service_role required';
 END IF;
 -- Ordinary conversation deletion relies on these cascades. Do not change
 -- existing history constraints or silently invent dependent-record cleanup.
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint c
  JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
  WHERE c.contype='f' AND c.convalidated AND c.confdeltype='c'
   AND c.conrelid='public.messages'::regclass AND c.confrelid='public.conversations'::regclass
   AND pg_catalog.cardinality(c.conkey)=1 AND a.attname='conversation_id') THEN
  RAISE EXCEPTION 'Verify existing messages-to-conversation DELETE CASCADE';
 END IF;
END $preflight$;

CREATE TABLE public.tarvx_project_delete_config (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 contract_digest text NOT NULL DEFAULT ''
);
INSERT INTO public.tarvx_project_delete_config(singleton,enabled) VALUES(true,false);
CREATE TABLE public.tarvx_project_delete_ops (
 id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES public.users(id),
 project_id uuid NOT NULL, project_name text NOT NULL,
 snapshot text NOT NULL, chat_ids bigint[] NOT NULL,
 state text NOT NULL DEFAULT 'prepared' CHECK(state IN ('prepared','cleaning','finalizing','complete')),
 delete_conversations boolean, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '5 minutes',
 completed_at timestamptz, finalizing_xid text,
 CHECK((state='prepared')=(delete_conversations IS NULL))
);
CREATE UNIQUE INDEX tarvx_project_delete_active_project
 ON public.tarvx_project_delete_ops(project_id) WHERE state IN ('cleaning','finalizing');
CREATE INDEX ON public.tarvx_project_delete_ops(user_id,project_id,created_at);
CREATE TABLE public.tarvx_project_delete_files (
 operation_id uuid NOT NULL REFERENCES public.tarvx_project_delete_ops(id),
 file_id uuid NOT NULL, object_key text NOT NULL,
 done boolean NOT NULL DEFAULT false, PRIMARY KEY(operation_id,file_id)
);
ALTER TABLE public.tarvx_project_delete_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_project_delete_ops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_project_delete_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_project_delete_config,public.tarvx_project_delete_ops,public.tarvx_project_delete_files FROM PUBLIC,anon,authenticated,service_role;
DO $table_acl$
DECLARE name text; recipient record;
BEGIN
 FOREACH name IN ARRAY ARRAY['tarvx_project_delete_config','tarvx_project_delete_ops','tarvx_project_delete_files'] LOOP
  FOR recipient IN SELECT DISTINCT a.grantee,pg_catalog.pg_get_userbyid(a.grantee) AS name
   FROM pg_catalog.pg_class c,LATERAL pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
   WHERE c.oid=('public.'||name)::regclass AND a.grantee<>c.relowner LOOP
   EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %s',name,CASE WHEN recipient.grantee=0 THEN 'PUBLIC' ELSE quote_ident(recipient.name) END);
  END LOOP;
 END LOOP;
END $table_acl$;
-- Activation is operator-only, not a Flask route or startup action.
GRANT SELECT ON public.tarvx_project_delete_config TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.tarvx_project_delete_ops,public.tarvx_project_delete_files TO service_role;

CREATE FUNCTION public.tarvx_project_delete_snapshot(uid bigint,pid uuid) RETURNS text
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
 SELECT pg_catalog.md5(jsonb_build_array(
  (SELECT to_jsonb(p) FROM public.tarvx_projects p WHERE p.id=pid AND p.user_id=uid),
  coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.conversation_id) FROM public.tarvx_project_chats c WHERE c.project_id=pid),'[]'::jsonb),
  coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.tarvx_memories m WHERE m.project_id=pid),'[]'::jsonb),
  coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM public.tarvx_files f WHERE f.project_id=pid),'[]'::jsonb)
 )::text)
$$;

-- Generic BEFORE guard covers ordinary table writers and legacy RPC callers,
-- not just the new HTTP endpoints. Try-locks abort conflicting writes without
-- introducing lock-order waits against existing regeneration locks.
CREATE FUNCTION public.tarvx_project_delete_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r jsonb; uid bigint; cid bigint; pid uuid; item uuid; frozen boolean;
BEGIN
 -- An unapplied/disabled feature must not change ordinary writer locking.
 -- Persisted active operations stay guarded even if activation is withdrawn.
 IF NOT coalesce((SELECT enabled FROM public.tarvx_project_delete_config WHERE singleton),false)
  AND NOT EXISTS(SELECT 1 FROM public.tarvx_project_delete_ops WHERE state IN ('cleaning','finalizing')) THEN
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(
  CASE WHEN TG_OP='INSERT' THEN jsonb_build_array(to_jsonb(NEW))
       WHEN TG_OP='DELETE' THEN jsonb_build_array(to_jsonb(OLD))
       ELSE jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) END)
 LOOP
  uid:=nullif(r->>'user_id','')::bigint;
  cid:=nullif(r->>'conversation_id','')::bigint;
  pid:=nullif(r->>'project_id','')::uuid; item:=NULL;
  IF TG_TABLE_NAME='conversations' THEN cid:=(r->>'id')::bigint; END IF;
  IF TG_TABLE_NAME='tarvx_projects' THEN pid:=(r->>'id')::uuid; END IF;
  IF TG_TABLE_NAME='tarvx_files' THEN item:=(r->>'id')::uuid; END IF;
  IF TG_TABLE_NAME='tarvx_file_grants' THEN item:=(r->>'file_id')::uuid; END IF;
  IF uid IS NULL AND cid IS NOT NULL THEN
   SELECT c.user_id INTO uid FROM public.conversations c WHERE c.id=cid;
   IF uid IS NULL THEN
    SELECT o.user_id INTO uid FROM public.tarvx_project_delete_ops o
     WHERE cid=ANY(o.chat_ids) AND o.state IN ('cleaning','finalizing') LIMIT 1;
   END IF;
  END IF;
  IF uid IS NOT NULL AND NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('tarvx-workspace:'||uid::text,0)) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='tarvx_project_deletion_conflict';
  END IF;
  SELECT EXISTS(SELECT 1 FROM public.tarvx_project_delete_ops o
   WHERE o.state IN ('cleaning','finalizing') AND
    (o.project_id=pid OR cid=ANY(o.chat_ids) OR EXISTS(
     SELECT 1 FROM public.tarvx_project_delete_files f WHERE f.operation_id=o.id AND f.file_id=item))
    AND NOT coalesce(o.state='finalizing' AND o.finalizing_xid=pg_catalog.pg_current_xact_id()::text,false))
   INTO frozen;
  IF frozen THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='tarvx_project_deletion_in_progress'; END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;

DO $guards$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['tarvx_projects','tarvx_project_chats','tarvx_memories','tarvx_files','tarvx_file_grants','conversations','messages','tarvx_regenerations'] LOOP
  EXECUTE format('CREATE TRIGGER tarvx_project_delete_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tarvx_project_delete_guard()',t);
 END LOOP;
END $guards$;

-- Keep historical workspace implementation intact, behind an active-operation
-- read barrier. No SECURITY DEFINER and no browser RPC exposure.
ALTER FUNCTION public.tarvx_workspace(bigint,text,jsonb) RENAME TO tarvx_workspace_before_project_delete;
CREATE FUNCTION public.tarvx_workspace(p_user bigint,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE cid bigint:=nullif(p_data->>'cid','')::bigint;
 pid uuid:=nullif(p_data->>'project_id','')::uuid; item uuid:=nullif(p_data->>'id','')::uuid;
BEGIN
 IF current_user<>'service_role' THEN RETURN jsonb_build_object('error','Workspace access denied.','status',403); END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tarvx-workspace:'||p_user::text,0));
 IF p_action='project_delete' THEN RETURN jsonb_build_object('error','Use the reviewed Project Delete workflow.','status',409); END IF;
 IF p_action<>'overview' AND EXISTS(SELECT 1 FROM public.tarvx_project_delete_ops o
  WHERE o.user_id=p_user AND o.state IN ('cleaning','finalizing') AND
   (o.project_id=pid OR cid=ANY(o.chat_ids) OR o.project_id=item OR EXISTS(
    SELECT 1 FROM public.tarvx_project_delete_files f WHERE f.operation_id=o.id AND f.file_id=item)
    OR EXISTS(SELECT 1 FROM public.tarvx_memories m WHERE m.id=item AND m.project_id=o.project_id)
    OR EXISTS(SELECT 1 FROM public.tarvx_file_grants g WHERE g.id=item AND (g.project_id=o.project_id OR g.conversation_id=ANY(o.chat_ids)))))
 THEN RETURN jsonb_build_object('error','Project deletion is in progress. Resume its cleanup before using these resources.','status',409); END IF;
 RETURN public.tarvx_workspace_before_project_delete(p_user,p_action,p_data);
END $$;

CREATE FUNCTION public.tarvx_project_delete(p_user bigint,p_action text,p_data jsonb) RETURNS jsonb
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
    OR EXISTS(SELECT 1 FROM public.tarvx_files f WHERE f.project_id=op.project_id AND NOT EXISTS(
     SELECT 1 FROM public.tarvx_project_delete_files l WHERE l.operation_id=op.id AND l.file_id=f.id AND l.object_key=f.object_key AND l.done AND f.state='deleting')) THEN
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

CREATE FUNCTION public.tarvx_project_delete_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('version',1,'ready',
 current_user='service_role'
 AND EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND rolbypassrls AND NOT rolsuper)
 AND (SELECT enabled AND contract_digest=(SELECT pg_catalog.md5(string_agg(p.oid::text||':'||p.prosrc||':'||p.prosecdef::text||':'||p.proowner::text||':'||p.provolatile::text||':'||coalesce(p.proconfig::text,''),'|' ORDER BY p.oid)) FROM pg_catalog.pg_proc p WHERE p.oid IN (to_regprocedure('public.tarvx_project_delete_snapshot(bigint,uuid)'),to_regprocedure('public.tarvx_project_delete_guard()'),to_regprocedure('public.tarvx_workspace(bigint,text,jsonb)'),to_regprocedure('public.tarvx_workspace_before_project_delete(bigint,text,jsonb)'),to_regprocedure('public.tarvx_project_delete_status()'),to_regprocedure('public.tarvx_project_delete(bigint,text,jsonb)'))) FROM public.tarvx_project_delete_config WHERE singleton)
 AND (SELECT count(*)=8 AND bool_and(t.tgenabled='O' AND NOT t.tgisinternal
   AND t.tgfoid='public.tarvx_project_delete_guard()'::regprocedure AND t.tgtype=31)
  FROM pg_catalog.pg_trigger t WHERE t.tgname='tarvx_project_delete_guard'
   AND t.tgrelid IN ('public.tarvx_projects'::regclass,'public.tarvx_project_chats'::regclass,
    'public.tarvx_memories'::regclass,'public.tarvx_files'::regclass,
    'public.tarvx_file_grants'::regclass,'public.conversations'::regclass,
    'public.messages'::regclass,'public.tarvx_regenerations'::regclass))
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid IN
  (to_regprocedure('public.tarvx_project_delete(bigint,text,jsonb)'),
   'public.tarvx_project_delete_guard()'::regprocedure,
   'public.tarvx_workspace(bigint,text,jsonb)'::regprocedure) AND p.prosecdef)
 AND (SELECT count(*)=3 AND bool_and(c.relrowsecurity)
  FROM pg_catalog.pg_class c WHERE c.oid IN ('public.tarvx_project_delete_config'::regclass,
   'public.tarvx_project_delete_ops'::regclass,'public.tarvx_project_delete_files'::regclass))
 AND NOT EXISTS(SELECT 1 FROM (VALUES('public.tarvx_project_delete_config'),('public.tarvx_project_delete_ops'),('public.tarvx_project_delete_files')) t(name)
  WHERE pg_catalog.has_table_privilege('anon',t.name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR pg_catalog.has_table_privilege('authenticated',t.name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
 AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['public.tarvx_project_delete_snapshot(bigint,uuid)','public.tarvx_project_delete_guard()','public.tarvx_workspace(bigint,text,jsonb)','public.tarvx_workspace_before_project_delete(bigint,text,jsonb)','public.tarvx_project_delete_status()','public.tarvx_project_delete(bigint,text,jsonb)']) sig
   WHERE pg_catalog.has_function_privilege('anon',sig,'EXECUTE')
      OR pg_catalog.has_function_privilege('authenticated',sig,'EXECUTE'))
)
$$;

-- Detect accidental source/security-property drift, not just retained names.
UPDATE public.tarvx_project_delete_config SET contract_digest=(SELECT pg_catalog.md5(string_agg(p.oid::text||':'||p.prosrc||':'||p.prosecdef::text||':'||p.proowner::text||':'||p.provolatile::text||':'||coalesce(p.proconfig::text,''),'|' ORDER BY p.oid)) FROM pg_catalog.pg_proc p WHERE p.oid IN (to_regprocedure('public.tarvx_project_delete_snapshot(bigint,uuid)'),to_regprocedure('public.tarvx_project_delete_guard()'),to_regprocedure('public.tarvx_workspace(bigint,text,jsonb)'),to_regprocedure('public.tarvx_workspace_before_project_delete(bigint,text,jsonb)'),to_regprocedure('public.tarvx_project_delete_status()'),to_regprocedure('public.tarvx_project_delete(bigint,text,jsonb)'))) WHERE singleton;

-- Apply exact server-only ACLs to EVERY new function (including helpers).
DO $acl$
DECLARE sig text; recipient record; obj oid;
BEGIN
 FOREACH sig IN ARRAY ARRAY['public.tarvx_project_delete_snapshot(bigint,uuid)',
  'public.tarvx_project_delete_guard()','public.tarvx_workspace(bigint,text,jsonb)',
  'public.tarvx_project_delete_status()','public.tarvx_project_delete(bigint,text,jsonb)'] LOOP
  obj:=sig::regprocedure;
  FOR recipient IN SELECT DISTINCT a.grantee,pg_catalog.pg_get_userbyid(a.grantee) AS name
   FROM pg_catalog.pg_proc p,LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
   WHERE p.oid=obj AND a.grantee<>p.proowner LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %s',sig,CASE WHEN recipient.grantee=0 THEN 'PUBLIC' ELSE quote_ident(recipient.name) END);
  END LOOP;
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',sig);
 END LOOP;
END $acl$;
COMMIT;
