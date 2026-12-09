-- Additive assistant foundation. Apply only to an isolated rehearsal until authorized.
BEGIN;
CREATE TABLE public.tarvx_assistant_settings (
 user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
 agent_enabled boolean NOT NULL DEFAULT false,
 capture_enabled boolean NOT NULL DEFAULT false,
 recall_enabled boolean NOT NULL DEFAULT false,
 knowledge_enabled boolean NOT NULL DEFAULT false,
 auto_index_enabled boolean NOT NULL DEFAULT false,
 memory_index_enabled boolean NOT NULL DEFAULT false,
 permission_mode text NOT NULL DEFAULT 'approval' CHECK(permission_mode IN ('approval','low_risk','all')),
 timezone_name text NOT NULL DEFAULT 'UTC' CHECK(length(timezone_name) BETWEEN 1 AND 100),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision > 0)
);
CREATE TABLE public.tarvx_tasks (
 id uuid PRIMARY KEY,
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 160),
 description text NOT NULL DEFAULT '' CHECK(length(description)<=4000),
 status text NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','in_progress','done')),
 priority text NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high')),
 due_date date,
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 completed_at timestamptz
);
CREATE INDEX tarvx_tasks_owner_order ON public.tarvx_tasks(user_id,status,due_date,created_at,id);
CREATE TABLE public.tarvx_assistant_receipts (
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 operation_id uuid NOT NULL,
 command jsonb NOT NULL CHECK(octet_length(command::text)<=24000),
 result jsonb NOT NULL CHECK(octet_length(result::text)<=24000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,operation_id)
);
ALTER TABLE public.tarvx_assistant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_assistant_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_assistant_settings,public.tarvx_tasks,public.tarvx_assistant_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.tarvx_assistant_settings TO service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.tarvx_tasks TO service_role;
GRANT SELECT,INSERT ON public.tarvx_assistant_receipts TO service_role;
CREATE FUNCTION public.tarvx_assistant(p_user bigint,p_action text,p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $$
DECLARE
 settings public.tarvx_assistant_settings%ROWTYPE;
 task public.tarvx_tasks%ROWTYPE;
 receipt public.tarvx_assistant_receipts%ROWTYPE;
 operation uuid;
 target uuid;
 answer jsonb;
 old_revision bigint;
 new_status text;
BEGIN
 IF current_user <> 'service_role' OR p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN
  RAISE EXCEPTION 'assistant_access_denied' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>20000 THEN
  RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023';
 END IF;
 SELECT * INTO settings FROM public.tarvx_assistant_settings WHERE user_id=p_user;
 IF NOT FOUND THEN
  settings.user_id=p_user;settings.agent_enabled=false;settings.capture_enabled=false;settings.recall_enabled=false;
  settings.knowledge_enabled=false;settings.auto_index_enabled=false;settings.memory_index_enabled=false;settings.permission_mode='approval';
  settings.timezone_name='UTC';settings.revision=0;
 END IF;
 IF p_action='settings' THEN
  RETURN to_jsonb(settings)-'user_id';
 ELSIF p_action='tasks' THEN
  RETURN jsonb_build_object('tasks',coalesce((SELECT jsonb_agg(to_jsonb(t)-'user_id' ORDER BY
   CASE WHEN t.status='done' THEN 1 ELSE 0 END,t.due_date NULLS LAST,t.created_at,t.id)
   FROM (SELECT * FROM public.tarvx_tasks WHERE user_id=p_user ORDER BY CASE WHEN status='done' THEN 1 ELSE 0 END,due_date NULLS LAST,created_at,id LIMIT 1000)t),'[]'::jsonb));
 ELSIF p_action NOT IN ('settings_save','task_create','task_update','task_delete') THEN
  RAISE EXCEPTION 'assistant_invalid_action' USING ERRCODE='22023';
 END IF;
 -- Per-account transaction lock serializes receipts, caps, settings and mutations.
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx_assistant:'||p_user::text,0));
 operation=(p_data->>'operation_id')::uuid;
 IF operation IS NULL THEN RAISE EXCEPTION 'assistant_operation_required' USING ERRCODE='22023'; END IF;
 SELECT * INTO receipt FROM public.tarvx_assistant_receipts WHERE user_id=p_user AND operation_id=operation;
 IF FOUND THEN
  IF receipt.command IS DISTINCT FROM jsonb_build_object('action',p_action,'data',p_data) THEN
   RAISE EXCEPTION 'assistant_operation_conflict' USING ERRCODE='40001';
  END IF;
  RETURN receipt.result;
 END IF;
 IF p_action='settings_save' THEN
  SELECT * INTO settings FROM public.tarvx_assistant_settings WHERE user_id=p_user FOR UPDATE;
  old_revision=coalesce(settings.revision,0);
  IF (p_data->>'revision')::bigint IS DISTINCT FROM old_revision THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_data->>'timezone_name') THEN RAISE EXCEPTION 'assistant_invalid_timezone' USING ERRCODE='22023'; END IF;
  INSERT INTO public.tarvx_assistant_settings(user_id,agent_enabled,capture_enabled,recall_enabled,knowledge_enabled,auto_index_enabled,memory_index_enabled,permission_mode,timezone_name,revision)
  VALUES(p_user,(p_data->>'agent_enabled')::boolean,(p_data->>'capture_enabled')::boolean,(p_data->>'recall_enabled')::boolean,
    (p_data->>'knowledge_enabled')::boolean,(p_data->>'auto_index_enabled')::boolean,coalesce((p_data->>'memory_index_enabled')::boolean,false),p_data->>'permission_mode',p_data->>'timezone_name',old_revision+1)
  ON CONFLICT(user_id) DO UPDATE SET agent_enabled=EXCLUDED.agent_enabled,capture_enabled=EXCLUDED.capture_enabled,
    recall_enabled=EXCLUDED.recall_enabled,knowledge_enabled=EXCLUDED.knowledge_enabled,auto_index_enabled=EXCLUDED.auto_index_enabled,memory_index_enabled=EXCLUDED.memory_index_enabled,
    permission_mode=EXCLUDED.permission_mode,timezone_name=EXCLUDED.timezone_name,revision=EXCLUDED.revision
  RETURNING * INTO settings;
  answer=jsonb_build_object('settings',to_jsonb(settings)-'user_id');
 ELSE
  target=(p_data->>'id')::uuid;
  IF target IS NULL THEN RAISE EXCEPTION 'assistant_target_required' USING ERRCODE='22023'; END IF;
  IF p_action='task_create' THEN
   IF (SELECT count(*) FROM public.tarvx_tasks WHERE user_id=p_user)>=1000 THEN RAISE EXCEPTION 'assistant_task_limit' USING ERRCODE='22023'; END IF;
   new_status=p_data->>'status';
   INSERT INTO public.tarvx_tasks(id,user_id,title,description,status,priority,due_date,completed_at)
   VALUES(target,p_user,p_data->>'title',p_data->>'description',new_status,p_data->>'priority',(p_data->>'due_date')::date,
     CASE WHEN new_status='done' THEN clock_timestamp() ELSE NULL END) RETURNING * INTO task;
  ELSE
   SELECT * INTO task FROM public.tarvx_tasks WHERE id=target AND user_id=p_user FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
   IF task.revision IS DISTINCT FROM (p_data->>'revision')::bigint THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
   IF p_action='task_delete' THEN
    DELETE FROM public.tarvx_tasks WHERE id=target AND user_id=p_user;
   ELSE
    new_status=p_data->>'status';
    UPDATE public.tarvx_tasks SET title=p_data->>'title',description=p_data->>'description',status=new_status,
     priority=p_data->>'priority',due_date=(p_data->>'due_date')::date,revision=revision+1,updated_at=clock_timestamp(),
     completed_at=CASE WHEN new_status='done' THEN coalesce(completed_at,clock_timestamp()) ELSE NULL END
     WHERE id=target AND user_id=p_user RETURNING * INTO task;
   END IF;
  END IF;
  answer=jsonb_build_object('task',to_jsonb(task)-'user_id','deleted',p_action='task_delete');
 END IF;
 INSERT INTO public.tarvx_assistant_receipts(user_id,operation_id,command,result)
 VALUES(p_user,operation,jsonb_build_object('action',p_action,'data',p_data),answer);
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION public.tarvx_assistant(bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_assistant(bigint,text,jsonb) TO service_role;
COMMIT;
