BEGIN;
ALTER TABLE public.tarvx_memories ADD COLUMN category text NOT NULL DEFAULT 'legacy';
ALTER TABLE public.tarvx_memories DROP CONSTRAINT tarvx_memories_check;
ALTER TABLE public.tarvx_memories ADD CONSTRAINT tarvx_memories_check CHECK (
 (category='legacy' AND num_nonnulls(conversation_id,project_id)=1) OR
 (category IN ('personal_info','preference','general_instruction') AND num_nonnulls(conversation_id,project_id)=0) OR
 (category IN ('project_instruction','project_fact','confirmed_decision','project_workflow') AND project_id IS NOT NULL AND conversation_id IS NULL));
CREATE TABLE public.tarvx_memory_revisions (
 memory_id uuid NOT NULL REFERENCES public.tarvx_memories(id) ON DELETE CASCADE,
 version integer NOT NULL,
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 category text NOT NULL,
 title text NOT NULL,
 content text NOT NULL,
 source jsonb NOT NULL,
 archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(memory_id,version)
);
ALTER TABLE public.tarvx_memory_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_memory_revisions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.tarvx_memory_revisions TO service_role;
CREATE FUNCTION public.tarvx_memory_revision_before_update() RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.version IS DISTINCT FROM OLD.version AND NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'invalid memory revision'; END IF;
 IF (NEW.title,NEW.content,NEW.category,NEW.source) IS DISTINCT FROM (OLD.title,OLD.content,OLD.category,OLD.source) THEN
  IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'memory revision required'; END IF;
  INSERT INTO public.tarvx_memory_revisions(memory_id,version,user_id,category,title,content,source)
  VALUES(OLD.id,OLD.version,OLD.user_id,OLD.category,OLD.title,OLD.content,OLD.source);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tarvx_memory_revision_before_update() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_memory_revision_before_update() TO service_role;
CREATE TRIGGER tarvx_memory_revision_before_update BEFORE UPDATE ON public.tarvx_memories FOR EACH ROW EXECUTE FUNCTION public.tarvx_memory_revision_before_update();
CREATE FUNCTION public.tarvx_assistant_memory(p_user bigint,p_action text,p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $$
DECLARE pid uuid; item uuid; operation uuid; entry public.tarvx_memories%ROWTYPE; receipt public.tarvx_assistant_receipts%ROWTYPE; result jsonb; cat text;
BEGIN
 IF current_user<>'service_role' OR p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN RAISE EXCEPTION 'assistant_access_denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>20000 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
 pid=nullif(p_data->>'project_id','')::uuid;
 item=nullif(p_data->>'id','')::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx_assistant:'||p_user::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx-workspace:'||p_user::text,0));
 IF pid IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM public.tarvx_projects WHERE id=pid AND user_id=p_user) OR EXISTS(
  SELECT 1 FROM public.tarvx_project_delete_ops WHERE user_id=p_user AND project_id=pid AND state IN ('cleaning','finalizing'))) THEN
  RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
 IF p_action='projects' THEN
  RETURN jsonb_build_object('projects',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name)) FROM public.tarvx_projects p WHERE user_id=p_user),'[]'::jsonb));
 ELSIF p_action='list' THEN
  RETURN jsonb_build_object('entries',coalesce((SELECT jsonb_agg(to_jsonb(m)-'user_id' ORDER BY created_at,id) FROM public.tarvx_memories m
   WHERE m.user_id=p_user AND m.conversation_id IS NULL AND m.project_id IS NOT DISTINCT FROM pid),'[]'::jsonb));
 ELSIF p_action='history' THEN
  IF NOT EXISTS(SELECT 1 FROM public.tarvx_memories WHERE id=item AND user_id=p_user AND project_id IS NOT DISTINCT FROM pid AND conversation_id IS NULL) THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
  RETURN jsonb_build_object('revisions',coalesce((SELECT jsonb_agg(to_jsonb(r)-'user_id' ORDER BY version DESC) FROM public.tarvx_memory_revisions r WHERE memory_id=item AND user_id=p_user),'[]'::jsonb));
 END IF;
 IF p_action NOT IN ('save','delete') THEN RAISE EXCEPTION 'assistant_invalid_action' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx_assistant:'||p_user::text,0));
 operation=(p_data->>'operation_id')::uuid;
 IF operation IS NULL THEN RAISE EXCEPTION 'assistant_operation_required' USING ERRCODE='22023'; END IF;
 SELECT * INTO receipt FROM public.tarvx_assistant_receipts WHERE user_id=p_user AND operation_id=operation;
 IF FOUND THEN
  IF receipt.command IS DISTINCT FROM jsonb_build_object('action','memory_'||p_action,'data',p_data) THEN RAISE EXCEPTION 'assistant_operation_conflict' USING ERRCODE='40001'; END IF;
  RETURN receipt.result;
 END IF;
 IF p_action='save' THEN
  cat=p_data->>'category';
  IF (pid IS NULL AND cat NOT IN ('personal_info','preference','general_instruction')) OR
     (pid IS NOT NULL AND cat NOT IN ('project_instruction','project_fact','confirmed_decision','project_workflow','legacy')) OR cat IS NULL THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
  IF item IS NULL THEN
   IF (SELECT count(*) FROM public.tarvx_memories WHERE user_id=p_user)>=1000 OR
      (SELECT count(*) FROM public.tarvx_memories WHERE user_id=p_user AND conversation_id IS NULL AND project_id IS NOT DISTINCT FROM pid)>=12
    THEN RAISE EXCEPTION 'assistant_task_limit' USING ERRCODE='22023'; END IF;
   SELECT * INTO entry FROM public.tarvx_memories WHERE user_id=p_user AND conversation_id IS NULL AND project_id IS NOT DISTINCT FROM pid AND category=cat
      AND lower(btrim(title))=lower(btrim(p_data->>'title')) AND content=p_data->>'content' LIMIT 1;
   IF NOT FOUND THEN
    INSERT INTO public.tarvx_memories(id,user_id,project_id,title,content,category,nonce,source)
    VALUES(operation,p_user,pid,p_data->>'title',p_data->>'content',cat,operation,coalesce(p_data->'source',jsonb_build_object('kind','manual')))
    RETURNING * INTO entry;
   END IF;
  ELSE
   UPDATE public.tarvx_memories SET title=p_data->>'title',content=p_data->>'content',category=cat,source=coalesce(p_data->'source',source),version=version+1
   WHERE id=item AND user_id=p_user AND conversation_id IS NULL AND project_id IS NOT DISTINCT FROM pid AND version=(p_data->>'version')::integer RETURNING * INTO entry;
   IF NOT FOUND THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
  END IF;
 ELSE
  DELETE FROM public.tarvx_memories WHERE id=item AND user_id=p_user AND conversation_id IS NULL AND project_id IS NOT DISTINCT FROM pid AND version=(p_data->>'version')::integer RETURNING * INTO entry;
  IF NOT FOUND THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
 END IF;
 result=jsonb_build_object('entry',to_jsonb(entry)-'user_id','deleted',p_action='delete');
 INSERT INTO public.tarvx_assistant_receipts(user_id,operation_id,command,result) VALUES(p_user,operation,jsonb_build_object('action','memory_'||p_action,'data',p_data),result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.tarvx_assistant_memory(bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_assistant_memory(bigint,text,jsonb) TO service_role;
COMMIT;
