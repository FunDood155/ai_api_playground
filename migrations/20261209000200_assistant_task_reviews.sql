BEGIN;
CREATE TABLE public.tarvx_assistant_task_reviews (
 id uuid PRIMARY KEY,
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 conversation_id bigint NOT NULL,
 prompt_id bigint NOT NULL,
 ordinal integer NOT NULL DEFAULT 0 CHECK(ordinal BETWEEN 0 AND 15),
 prompt_sha text NOT NULL CHECK(prompt_sha ~ '^[0-9a-f]{64}$'),
 settings_revision bigint NOT NULL,
 force_review boolean NOT NULL DEFAULT false,
 kind text NOT NULL DEFAULT 'task_create' CHECK(kind IN ('task_create','task_update','task_delete','task_conditional','memory_create','memory_update')),
 task_data jsonb NOT NULL CHECK(octet_length(task_data::text)<=12000),
 state text NOT NULL CHECK(state IN ('pending','applied','rejected','expired')),
 result jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '15 minutes'),
 UNIQUE(user_id,prompt_id,ordinal)
);
CREATE INDEX tarvx_assistant_review_owner ON public.tarvx_assistant_task_reviews(user_id,created_at DESC);
ALTER TABLE public.tarvx_assistant_task_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_assistant_task_reviews FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.tarvx_assistant_task_reviews TO service_role;
CREATE FUNCTION public.tarvx_assistant_task_review(p_user bigint,p_action text,p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $$
DECLARE
 r public.tarvx_assistant_task_reviews%ROWTYPE;
 s public.tarvx_assistant_settings%ROWTYPE;
 target uuid;
 command jsonb;
 verdict jsonb;
 kind text;
BEGIN
 IF current_user <> 'service_role' OR p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN RAISE EXCEPTION 'assistant_access_denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>50000 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
 IF p_action='list' THEN
  RETURN jsonb_build_object('reviews',coalesce((SELECT jsonb_agg(CASE WHEN q.state='pending' AND (q.expires_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.tarvx_assistant_settings a WHERE a.user_id=p_user AND a.revision=q.settings_revision AND a.agent_enabled)) THEN jsonb_set(to_jsonb(q)-'user_id'-'prompt_sha','{state}','"expired"') ELSE to_jsonb(q)-'user_id'-'prompt_sha' END ORDER BY q.created_at DESC) FROM
   (SELECT * FROM public.tarvx_assistant_task_reviews WHERE user_id=p_user ORDER BY created_at DESC LIMIT 50) q),'[]'::jsonb));
 END IF;
 target=(p_data->>'id')::uuid;
 IF target IS NULL THEN RAISE EXCEPTION 'assistant_target_required' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx_assistant:'||p_user::text,0));
 SELECT * INTO s FROM public.tarvx_assistant_settings WHERE user_id=p_user;
 SELECT * INTO r FROM public.tarvx_assistant_task_reviews WHERE id=target AND user_id=p_user FOR UPDATE;
 IF p_action='propose' THEN
  IF FOUND THEN
   IF r.prompt_id IS DISTINCT FROM (p_data->>'prompt_id')::bigint OR r.ordinal IS DISTINCT FROM coalesce((p_data->>'ordinal')::integer,0) OR r.task_data IS DISTINCT FROM p_data->'task_data' OR r.kind IS DISTINCT FROM coalesce(p_data->>'kind','task_create') OR r.force_review IS DISTINCT FROM coalesce((p_data->>'force_review')::boolean,false) THEN RAISE EXCEPTION 'assistant_operation_conflict' USING ERRCODE='40001'; END IF;
   RETURN to_jsonb(r)-'user_id'-'prompt_sha';
  END IF;
  kind=coalesce(p_data->>'kind','task_create');
  IF kind NOT IN ('task_create','task_update','task_delete','task_conditional','memory_create','memory_update') THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
  IF s.agent_enabled IS DISTINCT FROM true OR (kind IN ('memory_create','memory_update') AND s.capture_enabled IS DISTINCT FROM true) OR s.revision IS DISTINCT FROM (p_data->>'settings_revision')::bigint THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
  IF kind IN ('memory_create','memory_update') THEN PERFORM pg_advisory_xact_lock(hashtextextended('tarvx-workspace:'||p_user::text,0)); END IF;
  PERFORM public.tarvx_regen_lock('chat',(p_data->>'conversation_id')::bigint);
  IF NOT EXISTS(SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id=m.conversation_id
   WHERE c.user_id=p_user AND c.id=(p_data->>'conversation_id')::bigint AND m.id=(p_data->>'prompt_id')::bigint
    AND m.role='user' AND m.status='pending' AND m.content=p_data->>'prompt_text') THEN
   RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002';
  END IF;
  command=p_data->'task_data';
  IF jsonb_typeof(command) IS DISTINCT FROM 'object' OR (kind IN ('task_create','task_conditional') AND (command->>'status' IS NULL OR command->>'status' NOT IN ('todo','in_progress','done'))) OR (kind IN ('memory_create','memory_update') AND (command->>'category' IS NULL OR command->>'category' NOT IN ('personal_info','preference','general_instruction','project_instruction','project_fact','confirmed_decision','project_workflow'))) THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
  IF kind IN ('task_update','task_delete') AND NOT EXISTS(SELECT 1 FROM public.tarvx_tasks WHERE id=(command->>'id')::uuid AND user_id=p_user AND revision=(command->>'revision')::bigint) THEN
   RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
  INSERT INTO public.tarvx_assistant_task_reviews(id,user_id,conversation_id,prompt_id,ordinal,prompt_sha,settings_revision,force_review,kind,task_data,state)
  VALUES(target,p_user,(p_data->>'conversation_id')::bigint,(p_data->>'prompt_id')::bigint,coalesce((p_data->>'ordinal')::integer,0),encode(sha256(convert_to(p_data->>'prompt_text','UTF8')),'hex'),s.revision,coalesce((p_data->>'force_review')::boolean,false),kind,command,'pending') RETURNING * INTO r;
  IF NOT r.force_review AND (s.permission_mode='all' OR (kind IN ('task_create','task_conditional') AND command->>'status'='todo' AND s.permission_mode='low_risk')) THEN
   IF kind IN ('memory_create','memory_update') THEN
    verdict=public.tarvx_assistant_memory(p_user,'save',command||jsonb_build_object('operation_id',target,'source',jsonb_build_object('kind','user_prompt','conversation_id',r.conversation_id,'prompt_id',r.prompt_id)));
   ELSIF kind IN ('task_update','task_delete') THEN verdict=public.tarvx_assistant(p_user,kind,command||jsonb_build_object('operation_id',target));
   ELSIF kind='task_conditional' AND EXISTS(SELECT 1 FROM public.tarvx_tasks WHERE user_id=p_user AND lower(btrim(title))=lower(btrim(command->>'title'))) THEN
    verdict=jsonb_build_object('already_exists',true);
   ELSE verdict=public.tarvx_assistant(p_user,'task_create',command||jsonb_build_object('id',target,'operation_id',target)); END IF;
   UPDATE public.tarvx_assistant_task_reviews SET state='applied',result=verdict WHERE id=target AND user_id=p_user RETURNING * INTO r;
  END IF;
 ELSIF p_action IN ('approve','reject') THEN
  IF r.id IS NULL THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
  IF r.state<>'pending' THEN RETURN to_jsonb(r)-'user_id'-'prompt_sha'; END IF;
  IF r.kind IN ('memory_create','memory_update') THEN PERFORM pg_advisory_xact_lock(hashtextextended('tarvx-workspace:'||p_user::text,0)); END IF;
  PERFORM public.tarvx_regen_lock('chat',r.conversation_id);
  IF p_action='reject' THEN
   UPDATE public.tarvx_assistant_task_reviews SET state='rejected' WHERE id=target AND user_id=p_user RETURNING * INTO r;
  ELSIF r.expires_at>clock_timestamp() AND s.agent_enabled AND s.revision=r.settings_revision AND EXISTS(
   SELECT 1 FROM public.messages m JOIN public.conversations c ON c.id=m.conversation_id
    WHERE c.user_id=p_user AND c.id=r.conversation_id AND m.id=r.prompt_id AND m.role='user' AND m.status='pending'
    AND encode(sha256(convert_to(m.content,'UTF8')),'hex')=r.prompt_sha) THEN
   -- The original send has not been acknowledged. Do not consume approval.
   RETURN to_jsonb(r)-'user_id'-'prompt_sha';
  ELSIF r.expires_at<=clock_timestamp() OR s.agent_enabled IS DISTINCT FROM true OR (r.kind IN ('memory_create','memory_update') AND s.capture_enabled IS DISTINCT FROM true) OR s.revision IS DISTINCT FROM r.settings_revision OR (r.kind IN ('task_update','task_delete') AND NOT EXISTS(SELECT 1 FROM public.tarvx_tasks WHERE id=(r.task_data->>'id')::uuid AND user_id=p_user AND revision=(r.task_data->>'revision')::bigint)) OR (r.kind='memory_update' AND NOT EXISTS(SELECT 1 FROM public.tarvx_memories WHERE id=(r.task_data->>'id')::uuid AND user_id=p_user AND version=(r.task_data->>'version')::integer)) OR NOT EXISTS(
   SELECT 1 FROM public.tarvx_effective_messages m JOIN public.conversations c ON c.id=m.conversation_id
    WHERE c.user_id=p_user AND c.id=r.conversation_id AND m.id=r.prompt_id AND m.role='user' AND m.status='completed' AND encode(sha256(convert_to(m.content,'UTF8')),'hex')=r.prompt_sha) THEN
   UPDATE public.tarvx_assistant_task_reviews SET state='expired' WHERE id=target AND user_id=p_user RETURNING * INTO r;
  ELSE
   IF r.kind IN ('memory_create','memory_update') THEN
    verdict=public.tarvx_assistant_memory(p_user,'save',r.task_data||jsonb_build_object('operation_id',target,'source',jsonb_build_object('kind','user_prompt','conversation_id',r.conversation_id,'prompt_id',r.prompt_id)));
   ELSIF r.kind IN ('task_update','task_delete') THEN verdict=public.tarvx_assistant(p_user,r.kind,r.task_data||jsonb_build_object('operation_id',target));
   ELSIF r.kind='task_conditional' AND EXISTS(SELECT 1 FROM public.tarvx_tasks WHERE user_id=p_user AND lower(btrim(title))=lower(btrim(r.task_data->>'title'))) THEN
    verdict=jsonb_build_object('already_exists',true);
   ELSE verdict=public.tarvx_assistant(p_user,'task_create',r.task_data||jsonb_build_object('id',target,'operation_id',target)); END IF;
   UPDATE public.tarvx_assistant_task_reviews SET state='applied',result=verdict WHERE id=target AND user_id=p_user RETURNING * INTO r;
  END IF;
 ELSE RAISE EXCEPTION 'assistant_invalid_action' USING ERRCODE='22023'; END IF;
 RETURN to_jsonb(r)-'user_id'-'prompt_sha';
END $$;
REVOKE ALL ON FUNCTION public.tarvx_assistant_task_review(bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_assistant_task_review(bigint,text,jsonb) TO service_role;
COMMIT;
