-- REVIEW ONLY. Not applied by Work. Activation and private bucket provisioning
-- require separate approval. Existing Flask role/configuration is not changed.
BEGIN;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid IN ('public.users'::regclass,'public.conversations'::regclass,'public.messages'::regclass) AND attname='id' AND atttypid<>'bigint'::regtype) THEN
  RAISE EXCEPTION 'Review actual identity types before applying this bigint schema';
 END IF;
END $$;
CREATE TABLE public.tarvx_projects (
 id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES public.users(id),
 name text NOT NULL CHECK(char_length(btrim(name)) BETWEEN 1 AND 80),
 nonce uuid NOT NULL, version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(id,user_id), UNIQUE(user_id,nonce)
);
CREATE TABLE public.tarvx_project_chats (
 conversation_id bigint PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
 user_id bigint NOT NULL REFERENCES public.users(id), project_id uuid NOT NULL,
 FOREIGN KEY(project_id,user_id) REFERENCES public.tarvx_projects(id,user_id)
);
CREATE INDEX ON public.tarvx_project_chats(user_id,project_id);
CREATE TABLE public.tarvx_memories (
 id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES public.users(id),
 conversation_id bigint REFERENCES public.conversations(id) ON DELETE CASCADE,
 project_id uuid, title text NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 120),
 content text NOT NULL CHECK(char_length(content) BETWEEN 1 AND 4000 AND char_length(btrim(content))>0),
 source jsonb NOT NULL DEFAULT '{}' CHECK(octet_length(source::text)<=2048),
 version integer NOT NULL DEFAULT 1, nonce uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(user_id,nonce),
 CHECK(num_nonnulls(conversation_id,project_id)=1),
 FOREIGN KEY(project_id,user_id) REFERENCES public.tarvx_projects(id,user_id)
);
CREATE INDEX ON public.tarvx_memories(user_id,conversation_id);
CREATE INDEX ON public.tarvx_memories(user_id,project_id);
CREATE TABLE public.tarvx_files (
 id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES public.users(id), project_id uuid,
 name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 120),
 object_key text NOT NULL UNIQUE, size integer NOT NULL CHECK(size BETWEEN 1 AND 5242880),
 mime text NOT NULL, sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 version integer NOT NULL DEFAULT 1, nonce uuid NOT NULL,
 state text NOT NULL DEFAULT 'uploading' CHECK(state IN ('uploading','ready','deleting')),
 extractable boolean NOT NULL, reason text, source jsonb NOT NULL DEFAULT '{}' CHECK(octet_length(source::text)<=2048),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(user_id,nonce),
 FOREIGN KEY(project_id,user_id) REFERENCES public.tarvx_projects(id,user_id)
);
CREATE INDEX ON public.tarvx_files(user_id,project_id);
CREATE TABLE public.tarvx_file_grants (
 id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES public.users(id),
 conversation_id bigint NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
 file_id uuid NOT NULL REFERENCES public.tarvx_files(id) ON DELETE CASCADE,
 file_version integer NOT NULL, file_sha text NOT NULL, project_id uuid,
 model_order jsonb NOT NULL CHECK(jsonb_typeof(model_order)='array' AND jsonb_array_length(model_order) BETWEEN 1 AND 3),
 prompt_sha text NOT NULL CHECK(prompt_sha ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '5 minutes', used_at timestamptz
);
CREATE INDEX ON public.tarvx_file_grants(user_id,expires_at);
ALTER TABLE public.tarvx_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_project_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_file_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_projects,public.tarvx_project_chats,public.tarvx_memories,public.tarvx_files,public.tarvx_file_grants FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.tarvx_projects,public.tarvx_project_chats,public.tarvx_memories,public.tarvx_files,public.tarvx_file_grants TO service_role;
-- Restrictive policies protect the new bucket even when old permissive policies
-- exist. They do not grant access or alter access to any existing bucket.
CREATE POLICY tarvx_workspace_browser_denial ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING(bucket_id<>'tarvx-workspaces') WITH CHECK(bucket_id<>'tarvx-workspaces');
CREATE FUNCTION public.tarvx_workspace_status() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('version',1,'role',CASE WHEN current_user='service_role' AND EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND rolbypassrls AND NOT rolsuper) THEN current_user ELSE 'unverified' END,'browser_denied',EXISTS(
 -- Exact catalog contract, not just a policy name. Unexpected equivalent
 -- deparsing also fails closed and requires operator review; never loosen this
 -- check to accept an unreviewed expression. Role order is immaterial.
 SELECT 1 FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid=p.polrelid
 WHERE p.polrelid='storage.objects'::regclass AND c.relrowsecurity
 AND p.polname='tarvx_workspace_browser_denial' AND NOT p.polpermissive AND p.polcmd='*'
 AND pg_catalog.cardinality(p.polroles)=2
 AND (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='anon')=ANY(p.polroles)
 AND (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated')=ANY(p.polroles)
 AND pg_catalog.pg_get_expr(p.polqual,p.polrelid,false)='(bucket_id <> ''tarvx-workspaces''::text)'
 AND pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid,false)='(bucket_id <> ''tarvx-workspaces''::text)'
 )
 AND (SELECT count(*)=5 AND bool_and(c.relrowsecurity) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('tarvx_projects','tarvx_project_chats','tarvx_memories','tarvx_files','tarvx_file_grants'))
 AND NOT EXISTS(SELECT 1 FROM (VALUES ('public.tarvx_projects'),('public.tarvx_project_chats'),('public.tarvx_memories'),('public.tarvx_files'),('public.tarvx_file_grants')) AS t(name) WHERE pg_catalog.has_table_privilege('anon',t.name,'SELECT,INSERT,UPDATE,DELETE') OR pg_catalog.has_table_privilege('authenticated',t.name,'SELECT,INSERT,UPDATE,DELETE'))
 AND pg_catalog.has_function_privilege(current_user,'public.tarvx_workspace(bigint,text,jsonb)','EXECUTE')
 AND NOT pg_catalog.has_function_privilege('anon','public.tarvx_workspace(bigint,text,jsonb)','EXECUTE')
 AND NOT pg_catalog.has_function_privilege('authenticated','public.tarvx_workspace(bigint,text,jsonb)','EXECUTE'))
$$;
REVOKE ALL ON FUNCTION public.tarvx_workspace_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_workspace_status() TO service_role;
CREATE FUNCTION public.tarvx_workspace(p_user bigint,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE
 cid bigint := nullif(p_data->>'cid','')::bigint;
 pid uuid := nullif(p_data->>'project_id','')::uuid;
 item uuid := nullif(p_data->>'id','')::uuid;
 member uuid; f public.tarvx_files%ROWTYPE; grant_row public.tarvx_file_grants%ROWTYPE;
 answer jsonb; count_items integer;
BEGIN
 IF current_user<>'service_role' OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN
  RETURN jsonb_build_object('error','Workspace access denied.','status',403);
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tarvx-workspace:'||p_user::text,0));
 IF cid IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.conversations WHERE id=cid AND user_id=p_user) THEN RETURN jsonb_build_object('error','Conversation not found.','status',404); END IF;
  SELECT project_id INTO member FROM public.tarvx_project_chats WHERE conversation_id=cid AND user_id=p_user;
  IF member IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tarvx_projects WHERE id=member AND user_id=p_user) THEN RETURN jsonb_build_object('error','Conversation project is unavailable.','status',409); END IF;
 END IF;
 IF pid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tarvx_projects WHERE id=pid AND user_id=p_user) THEN RETURN jsonb_build_object('error','Project not found.','status',404); END IF;
 IF p_action='overview' THEN
  RETURN jsonb_build_object('projects',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at) FROM public.tarvx_projects p WHERE user_id=p_user),'[]'::jsonb),
   'project_id',member,'chats',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id::text,'title',c.title,'project_id',m.project_id)) FROM public.conversations c LEFT JOIN public.tarvx_project_chats m ON m.conversation_id=c.id AND m.user_id=p_user WHERE c.user_id=p_user),'[]'::jsonb));
 ELSIF p_action='project_create' THEN
  IF (SELECT count(*) FROM public.tarvx_projects WHERE user_id=p_user)>=50 THEN RETURN jsonb_build_object('error','Project limit is 50.','status',400); END IF;
  INSERT INTO public.tarvx_projects(id,user_id,name,nonce) VALUES(item,p_user,p_data->>'name',(p_data->>'nonce')::uuid);
 ELSIF p_action='project_rename' THEN
  UPDATE public.tarvx_projects SET name=p_data->>'name',version=version+1 WHERE id=item AND user_id=p_user AND version=(p_data->>'version')::integer;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','Project changed or unavailable. Refresh first.','status',409); END IF;
 ELSIF p_action='project_delete' THEN
  IF EXISTS(SELECT 1 FROM public.tarvx_project_chats WHERE project_id=item AND user_id=p_user) OR EXISTS(SELECT 1 FROM public.tarvx_memories WHERE project_id=item AND user_id=p_user) OR EXISTS(SELECT 1 FROM public.tarvx_files WHERE project_id=item AND user_id=p_user) THEN RETURN jsonb_build_object('error','Move/unassign chats and explicitly remove project memories/files before deleting this project.','status',409); END IF;
  DELETE FROM public.tarvx_projects WHERE id=item AND user_id=p_user;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','Project not found.','status',404); END IF;
 ELSIF p_action='move' THEN
  IF cid IS NULL THEN RETURN jsonb_build_object('error','Choose an owned conversation.','status',400); END IF;
  DELETE FROM public.tarvx_project_chats WHERE conversation_id=cid AND user_id=p_user;
  IF pid IS NOT NULL THEN INSERT INTO public.tarvx_project_chats(conversation_id,user_id,project_id) VALUES(cid,p_user,pid); END IF;
 ELSIF p_action IN ('memories','snapshot') THEN
  IF p_action='snapshot' THEN pid:=member; END IF;
  IF p_action='memories' AND cid IS NULL AND pid IS NULL THEN RETURN jsonb_build_object('error','Memory requires a conversation or project scope.','status',400); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY created_at,id),'[]'::jsonb) INTO answer FROM public.tarvx_memories m
   WHERE user_id=p_user AND ((cid IS NOT NULL AND conversation_id=cid) OR (pid IS NOT NULL AND project_id=pid));
  RETURN jsonb_build_object('entries',answer,'project_id',member);
 ELSIF p_action='memory_save' THEN
  IF num_nonnulls(cid,pid)<>1 THEN RETURN jsonb_build_object('error','Choose exactly one memory scope.','status',400); END IF;
  IF item IS NULL THEN
   SELECT count(*) INTO count_items FROM public.tarvx_memories WHERE user_id=p_user AND conversation_id IS NOT DISTINCT FROM cid AND project_id IS NOT DISTINCT FROM pid;
   IF (SELECT count(*) FROM public.tarvx_memories WHERE user_id=p_user)>=1000 THEN RETURN jsonb_build_object('error','Account memory limit is 1,000 entries. Remove unused memories explicitly.','status',400); END IF;
   IF count_items>=12 THEN RETURN jsonb_build_object('error','Each memory scope allows at most 12 entries.','status',400); END IF;
   INSERT INTO public.tarvx_memories(id,user_id,conversation_id,project_id,title,content,source,nonce)
   VALUES(gen_random_uuid(),p_user,cid,pid,p_data->>'title',p_data->>'content',coalesce(p_data->'source','{}'::jsonb),(p_data->>'nonce')::uuid) RETURNING id INTO item;
  ELSE
   UPDATE public.tarvx_memories SET title=p_data->>'title',content=p_data->>'content',version=version+1 WHERE id=item AND user_id=p_user AND conversation_id IS NOT DISTINCT FROM cid AND project_id IS NOT DISTINCT FROM pid AND version=(p_data->>'version')::integer;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','Memory changed or unavailable. Refresh first.','status',409); END IF;
  END IF;
 ELSIF p_action='memory_delete' THEN
  DELETE FROM public.tarvx_memories WHERE id=item AND user_id=p_user AND conversation_id IS NOT DISTINCT FROM cid AND project_id IS NOT DISTINCT FROM pid;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','Memory not found.','status',404); END IF;
 ELSIF p_action='files' THEN
  RETURN jsonb_build_object('files',coalesce((SELECT jsonb_agg(to_jsonb(t)-'object_key' ORDER BY created_at,id) FROM public.tarvx_files t WHERE user_id=p_user AND project_id IS NOT DISTINCT FROM pid),'[]'::jsonb));
 ELSIF p_action='file_prepare' THEN
  SELECT * INTO f FROM public.tarvx_files WHERE user_id=p_user AND nonce=(p_data->>'nonce')::uuid;
  IF FOUND THEN RETURN jsonb_build_object('replayed',true,'id',f.id); END IF;
  IF (SELECT coalesce(sum(size),0) FROM public.tarvx_files WHERE user_id=p_user)+(p_data->>'size')::integer>52428800 OR (SELECT count(*) FROM public.tarvx_files WHERE user_id=p_user)>=500 THEN RETURN jsonb_build_object('error','Account Dropbox limit is 50 MiB / 500 files, including pending deletions/uploads.','status',413); END IF;
  IF p_data->>'object_key' IS DISTINCT FROM p_user::text||'/'||coalesce(pid::text,'common')||'/'||item::text THEN RETURN jsonb_build_object('error','Invalid private object path.','status',400); END IF;
  INSERT INTO public.tarvx_files(id,user_id,project_id,name,object_key,size,mime,sha256,nonce,source,extractable,reason)
   VALUES(item,p_user,pid,p_data->>'name',p_data->>'object_key',(p_data->>'size')::integer,p_data->>'mime',p_data->>'sha256',(p_data->>'nonce')::uuid,coalesce(p_data->'source','{}'::jsonb),(p_data->>'extractable')::boolean,p_data->>'reason');
 ELSIF p_action IN ('file_get','file_finish','file_rename','file_delete_begin','file_delete_finish') THEN
  SELECT * INTO f FROM public.tarvx_files WHERE id=item AND user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','File not found.','status',404); END IF;
  IF cid IS NOT NULL AND f.project_id IS NOT NULL AND f.project_id IS DISTINCT FROM member THEN RETURN jsonb_build_object('error','File is outside this conversation project.','status',404); END IF;
  IF p_action='file_get' THEN
   IF f.state<>'ready' THEN RETURN jsonb_build_object('error','File is not available. Inspect its pending operation.','status',409); END IF;
   RETURN jsonb_build_object('file',to_jsonb(f));
  ELSIF p_action='file_finish' THEN
   UPDATE public.tarvx_files SET state='ready' WHERE id=item AND user_id=p_user AND state='uploading';
  ELSIF p_action='file_rename' THEN
   IF f.state<>'ready' OR f.version<>(p_data->>'version')::integer THEN RETURN jsonb_build_object('error','File changed/unavailable. Refresh first.','status',409); END IF;
   UPDATE public.tarvx_files SET name=p_data->>'name',version=version+1 WHERE id=item AND user_id=p_user;
  ELSIF p_action='file_delete_begin' THEN
   IF f.state='uploading' THEN RETURN jsonb_build_object('error','Upload is pending or uncertain. Operator reconciliation is required before deleting it; an in-flight upload may still commit.','status',409); END IF;
   UPDATE public.tarvx_files SET state='deleting',version=version+1 WHERE id=item AND user_id=p_user;
   RETURN jsonb_build_object('file',to_jsonb(f));
  ELSIF p_action='file_delete_finish' THEN DELETE FROM public.tarvx_files WHERE id=item AND user_id=p_user AND state='deleting';
  END IF;
 ELSIF p_action='grant_create' THEN
  IF cid IS NULL THEN RETURN jsonb_build_object('error','Start/select an owned chat first.','status',400); END IF;
  SELECT * INTO f FROM public.tarvx_files WHERE id=(p_data->>'file_id')::uuid AND user_id=p_user AND state='ready';
  IF NOT FOUND OR (f.project_id IS NOT NULL AND f.project_id IS DISTINCT FROM member) THEN RETURN jsonb_build_object('error','File is unavailable in this chat.','status',404); END IF;
  IF f.version IS DISTINCT FROM (p_data->>'file_version')::integer OR f.sha256 IS DISTINCT FROM p_data->>'file_sha' OR member IS DISTINCT FROM nullif(p_data->>'expected_project_id','')::uuid THEN RETURN jsonb_build_object('error','File or project changed while preparing consent. Review it again.','status',409); END IF;
  IF (SELECT count(*) FROM public.tarvx_file_grants WHERE user_id=p_user)>=5000 THEN RETURN jsonb_build_object('error','Consent record limit reached. Ask the operator to review expired consent retention.','status',429); END IF;
  IF (SELECT count(*) FROM public.tarvx_file_grants WHERE user_id=p_user AND expires_at>clock_timestamp() AND used_at IS NULL)>=20 THEN RETURN jsonb_build_object('error','Too many pending file consents. Cancel unused consents or wait five minutes.','status',429); END IF;
  INSERT INTO public.tarvx_file_grants(id,user_id,conversation_id,file_id,file_version,file_sha,project_id,model_order,prompt_sha)
   VALUES(item,p_user,cid,f.id,f.version,f.sha256,member,p_data->'order',p_data->>'prompt_sha');
 ELSIF p_action='grant_consume' THEN
  UPDATE public.tarvx_file_grants SET used_at=clock_timestamp() WHERE id=item AND user_id=p_user AND used_at IS NULL RETURNING * INTO grant_row;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','File consent was used or revoked. Select the file again.','status',409); END IF;
  -- Return errors rather than throwing after consumption: the transaction MUST
  -- commit the burned grant even when it has expired or the scope changed.
  IF grant_row.expires_at<clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.conversations WHERE id=grant_row.conversation_id AND user_id=p_user) OR
    (SELECT project_id FROM public.tarvx_project_chats WHERE conversation_id=grant_row.conversation_id AND user_id=p_user) IS DISTINCT FROM grant_row.project_id THEN
   RETURN jsonb_build_object('error','File consent expired or its scope changed. Select the file again.','status',409);
  END IF;
  RETURN jsonb_build_object('cid',grant_row.conversation_id,'file_id',grant_row.file_id,'file_version',grant_row.file_version,'file_sha',grant_row.file_sha,'order',grant_row.model_order,'prompt_sha',grant_row.prompt_sha);
 ELSIF p_action='grant_revoke' THEN
  UPDATE public.tarvx_file_grants SET used_at=clock_timestamp() WHERE id=item AND user_id=p_user;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','Consent not found.','status',404); END IF;
 ELSIF p_action='context_check' THEN
  IF cid IS NULL OR member IS DISTINCT FROM pid THEN RETURN jsonb_build_object('error','Conversation project changed. Send again only after reviewing context.','status',409); END IF;
  IF p_data->>'file_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tarvx_files WHERE id=(p_data->>'file_id')::uuid AND user_id=p_user AND version=(p_data->>'file_version')::integer AND state='ready' AND (project_id IS NULL OR project_id=member)) THEN RETURN jsonb_build_object('error','Attached file changed or was removed.','status',409); END IF;
 ELSE RETURN jsonb_build_object('error','Unsupported workspace action.','status',400);
 END IF;
 RETURN jsonb_build_object('ok',true,'id',item);
END $$;
REVOKE ALL ON FUNCTION public.tarvx_workspace(bigint,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_workspace(bigint,text,jsonb) TO service_role;
COMMIT;
