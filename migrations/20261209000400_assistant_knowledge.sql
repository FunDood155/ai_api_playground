-- Requires pgvector available; run on a disposable DB before separately authorized activation.
BEGIN;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
DO $$ BEGIN IF to_regtype('extensions.vector') IS NULL THEN RAISE EXCEPTION 'pgvector must be installed in extensions schema'; END IF; END $$;
GRANT USAGE ON SCHEMA extensions TO service_role;
CREATE TABLE public.tarvx_knowledge_consents (
 file_id uuid PRIMARY KEY REFERENCES public.tarvx_files(id) ON DELETE CASCADE,
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 file_version integer NOT NULL,
 file_sha text NOT NULL,
 provider text NOT NULL CHECK(provider='gemini'),
 state text NOT NULL CHECK(state IN ('pending','ready','keyword','error')),
 claim_token uuid,
 claim_until timestamptz,
 consent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.tarvx_knowledge_chunks (
 file_id uuid NOT NULL REFERENCES public.tarvx_knowledge_consents(file_id) ON DELETE CASCADE,
 ordinal integer NOT NULL CHECK(ordinal BETWEEN 0 AND 23),
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 content text NOT NULL CHECK(length(content) BETWEEN 1 AND 1200),
 line_start integer NOT NULL CHECK(line_start>0),
 line_end integer NOT NULL CHECK(line_end>=line_start),
 embedding extensions.vector(768),
 embedding_model text CHECK(embedding_model='gemini-embedding-001:768:v1'),
 CHECK((embedding IS NULL)=(embedding_model IS NULL)),
 PRIMARY KEY(file_id,ordinal)
);
CREATE INDEX tarvx_knowledge_chunks_owner_idx ON public.tarvx_knowledge_chunks(user_id,file_id);
ALTER TABLE public.tarvx_knowledge_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_knowledge_chunks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_knowledge_consents,public.tarvx_knowledge_chunks FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.tarvx_knowledge_consents,public.tarvx_knowledge_chunks TO service_role;
CREATE FUNCTION public.tarvx_knowledge_invalidate() RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $$
BEGIN
 IF (NEW.version,NEW.sha256,NEW.state,NEW.project_id,NEW.user_id) IS DISTINCT FROM (OLD.version,OLD.sha256,OLD.state,OLD.project_id,OLD.user_id) THEN
  DELETE FROM public.tarvx_knowledge_consents WHERE file_id=OLD.id AND user_id=OLD.user_id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tarvx_knowledge_invalidate() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_knowledge_invalidate() TO service_role;
CREATE TRIGGER tarvx_knowledge_invalidate AFTER UPDATE ON public.tarvx_files FOR EACH ROW EXECUTE FUNCTION public.tarvx_knowledge_invalidate();
CREATE FUNCTION public.tarvx_assistant_knowledge(p_user bigint,p_action text,p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp,extensions AS $$
DECLARE
 settings public.tarvx_assistant_settings%ROWTYPE;
 file_row public.tarvx_files%ROWTYPE;
 consent public.tarvx_knowledge_consents%ROWTYPE;
 fid uuid; cid bigint; pid uuid; chunk jsonb; n integer; q text; token uuid; query_vec extensions.vector(768); result jsonb;
BEGIN
 IF current_user<>'service_role' OR p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN RAISE EXCEPTION 'assistant_access_denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>1000000 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx_assistant:'||p_user::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx-workspace:'||p_user::text,0));
 SELECT * INTO settings FROM public.tarvx_assistant_settings WHERE user_id=p_user;
 IF p_action='list' THEN
  RETURN jsonb_build_object('files',coalesce((SELECT jsonb_agg(to_jsonb(c)-'user_id'-'file_sha'-'claim_token'-'claim_until') FROM public.tarvx_knowledge_consents c WHERE user_id=p_user),'[]'::jsonb));
 END IF;
 IF p_action='search' THEN
  IF settings.knowledge_enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'assistant_access_denied' USING ERRCODE='42501'; END IF;
  cid=nullif(p_data->>'conversation_id','')::bigint;
  IF cid IS NOT NULL THEN
   IF NOT EXISTS(SELECT 1 FROM public.conversations WHERE id=cid AND user_id=p_user) THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
   SELECT project_id INTO pid FROM public.tarvx_project_chats WHERE conversation_id=cid AND user_id=p_user;
  END IF;
  IF pid IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM public.tarvx_projects WHERE id=pid AND user_id=p_user) OR EXISTS(SELECT 1 FROM public.tarvx_project_delete_ops WHERE user_id=p_user AND project_id=pid AND state IN ('cleaning','finalizing'))) THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
  q=left(p_data->>'query',500);
  IF q IS NULL OR length(btrim(q))=0 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
  IF p_data->>'embedding' IS NOT NULL AND p_data->>'embedding_model'='gemini-embedding-001:768:v1' THEN
   query_vec=(p_data->>'embedding')::extensions.vector(768);
   IF extensions.vector_norm(query_vec)=0 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
  END IF;
  -- Materialize the owned/current/consented rows BEFORE any vector scoring.
  WITH owned AS MATERIALIZED (
    SELECT k.*,f.name FROM public.tarvx_knowledge_chunks k JOIN public.tarvx_knowledge_consents c ON c.file_id=k.file_id AND c.user_id=k.user_id
    JOIN public.tarvx_files f ON f.id=c.file_id AND f.user_id=c.user_id
    WHERE k.user_id=p_user AND f.state='ready' AND f.version=c.file_version AND f.sha256=c.file_sha AND (f.project_id IS NULL OR f.project_id=pid)
     AND c.state IN ('ready','keyword')
  ), ranked AS (
   SELECT name,content,line_start,line_end,CASE WHEN query_vec IS NOT NULL AND embedding_model='gemini-embedding-001:768:v1'
    THEN 'semantic' ELSE 'keyword' END AS mode,
    CASE WHEN query_vec IS NOT NULL AND embedding_model='gemini-embedding-001:768:v1'
     THEN 1-(embedding OPERATOR(extensions.<=>) query_vec)
     ELSE ts_rank_cd(to_tsvector('simple',content),websearch_to_tsquery('simple',q)) END AS score
   FROM owned
  ) SELECT coalesce(jsonb_agg(to_jsonb(x)-'score'),'[]'::jsonb) INTO result
    FROM (SELECT * FROM ranked WHERE score>0 ORDER BY score DESC,name,line_start LIMIT 5)x;
  RETURN jsonb_build_object('passages',result);
 END IF;
 fid=(p_data->>'file_id')::uuid;
 SELECT * INTO file_row FROM public.tarvx_files WHERE id=fid AND user_id=p_user FOR SHARE;
 IF NOT FOUND OR (file_row.project_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.tarvx_project_delete_ops WHERE user_id=p_user AND project_id=file_row.project_id AND state IN ('cleaning','finalizing'))) THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
 IF p_action='revoke' THEN
  DELETE FROM public.tarvx_knowledge_consents WHERE file_id=fid AND user_id=p_user;
  RETURN jsonb_build_object('state','revoked');
 END IF;
 IF settings.knowledge_enabled IS DISTINCT FROM true OR settings.auto_index_enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'assistant_access_denied' USING ERRCODE='42501'; END IF;
 IF file_row.state<>'ready' OR NOT file_row.extractable THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
 IF p_action='authorize' THEN
  IF file_row.version IS DISTINCT FROM (p_data->>'version')::integer THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
  INSERT INTO public.tarvx_knowledge_consents(file_id,user_id,file_version,file_sha,provider,state)
  VALUES(fid,p_user,file_row.version,file_row.sha256,'gemini','pending')
  ON CONFLICT(file_id) DO UPDATE SET file_version=EXCLUDED.file_version,file_sha=EXCLUDED.file_sha,provider='gemini'
  WHERE public.tarvx_knowledge_consents.user_id=p_user;
 ELSIF p_action NOT IN ('prepare','verify','store','fail') THEN RAISE EXCEPTION 'assistant_invalid_action' USING ERRCODE='22023'; END IF;
 SELECT * INTO consent FROM public.tarvx_knowledge_consents WHERE file_id=fid AND user_id=p_user;
 IF NOT FOUND OR consent.file_version<>file_row.version OR consent.file_sha<>file_row.sha256 THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
 token=(p_data->>'claim_token')::uuid;
 IF p_action IN ('authorize','prepare') AND consent.state<>'ready' THEN
  IF token IS NULL OR (consent.claim_until>clock_timestamp() AND consent.claim_token IS DISTINCT FROM token) THEN
   RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001';
  END IF;
  UPDATE public.tarvx_knowledge_consents SET claim_token=token,claim_until=clock_timestamp()+interval '2 minutes'
   WHERE file_id=fid AND user_id=p_user RETURNING * INTO consent;
 ELSIF p_action IN ('verify','store','fail') AND (token IS NULL OR consent.claim_token IS DISTINCT FROM token OR consent.claim_until<=clock_timestamp()) THEN
  RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001';
 END IF;
 IF p_action='fail' THEN
  UPDATE public.tarvx_knowledge_consents SET state='error',claim_token=NULL,claim_until=NULL WHERE file_id=fid AND user_id=p_user RETURNING * INTO consent;
 END IF;
 IF p_action='store' THEN
  IF settings.revision IS DISTINCT FROM (p_data->>'settings_revision')::bigint OR consent.file_version IS DISTINCT FROM (p_data->>'version')::integer THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
  IF jsonb_typeof(p_data->'chunks') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'chunks') NOT BETWEEN 1 AND 24 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
  DELETE FROM public.tarvx_knowledge_chunks WHERE file_id=fid AND user_id=p_user;
  n=0;
  FOR chunk IN SELECT value FROM jsonb_array_elements(p_data->'chunks') LOOP
   query_vec=NULL;
   IF chunk->>'embedding' IS NOT NULL THEN
    IF chunk->>'embedding_model' IS DISTINCT FROM 'gemini-embedding-001:768:v1' THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
    query_vec=(chunk->>'embedding')::extensions.vector(768);
    IF extensions.vector_norm(query_vec)=0 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
   END IF;
   INSERT INTO public.tarvx_knowledge_chunks(file_id,ordinal,user_id,content,line_start,line_end,embedding,embedding_model)
   VALUES(fid,n,p_user,chunk->>'content',(chunk->>'line_start')::integer,(chunk->>'line_end')::integer,query_vec,CASE WHEN query_vec IS NULL THEN NULL ELSE 'gemini-embedding-001:768:v1' END);
   n=n+1;
  END LOOP;
  UPDATE public.tarvx_knowledge_consents SET claim_token=NULL,claim_until=NULL,state=CASE WHEN EXISTS(SELECT 1 FROM public.tarvx_knowledge_chunks WHERE file_id=fid AND embedding IS NULL) THEN 'keyword' ELSE 'ready' END WHERE file_id=fid AND user_id=p_user RETURNING * INTO consent;
 END IF;
 RETURN jsonb_build_object('state',consent.state,'version',consent.file_version,'settings_revision',settings.revision);
END $$;
REVOKE ALL ON FUNCTION public.tarvx_assistant_knowledge(bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_assistant_knowledge(bigint,text,jsonb) TO service_role;
CREATE TABLE public.tarvx_memory_index (
 memory_id uuid PRIMARY KEY REFERENCES public.tarvx_memories(id) ON DELETE CASCADE,
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 memory_version integer NOT NULL,
 state text NOT NULL CHECK(state IN ('pending','ready','keyword','error')),
 claim_token uuid,
 claim_until timestamptz
);
CREATE TABLE public.tarvx_memory_index_chunks (
 memory_id uuid NOT NULL REFERENCES public.tarvx_memory_index(memory_id) ON DELETE CASCADE,
 ordinal integer NOT NULL CHECK(ordinal BETWEEN 0 AND 7),
 content text NOT NULL CHECK(length(content) BETWEEN 1 AND 1200),
 embedding extensions.vector(768),
 embedding_model text CHECK(embedding_model='gemini-embedding-001:768:v1'),
 CHECK((embedding IS NULL)=(embedding_model IS NULL)),
 PRIMARY KEY(memory_id,ordinal)
);
ALTER TABLE public.tarvx_memory_index ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tarvx_memory_index_chunks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_memory_index,public.tarvx_memory_index_chunks FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.tarvx_memory_index,public.tarvx_memory_index_chunks TO service_role;
CREATE FUNCTION public.tarvx_memory_index_invalidate() RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $$
BEGIN
 IF (NEW.version,NEW.content,NEW.title,NEW.category,NEW.user_id,NEW.project_id,NEW.conversation_id)
 IS DISTINCT FROM (OLD.version,OLD.content,OLD.title,OLD.category,OLD.user_id,OLD.project_id,OLD.conversation_id) THEN
  DELETE FROM public.tarvx_memory_index WHERE memory_id=OLD.id AND user_id=OLD.user_id;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tarvx_memory_index_invalidate() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_memory_index_invalidate() TO service_role;
CREATE TRIGGER tarvx_memory_index_invalidate AFTER UPDATE ON public.tarvx_memories FOR EACH ROW EXECUTE FUNCTION public.tarvx_memory_index_invalidate();
CREATE FUNCTION public.tarvx_assistant_memory_index(p_user bigint,p_action text,p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp,extensions AS $$
DECLARE
 s public.tarvx_assistant_settings%ROWTYPE; m public.tarvx_memories%ROWTYPE; i public.tarvx_memory_index%ROWTYPE;
 mid uuid; token uuid; pid uuid; cid bigint; query_vec extensions.vector(768); n integer; chunk jsonb; result jsonb; q text;
BEGIN
 IF current_user<>'service_role' OR p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN RAISE EXCEPTION 'assistant_access_denied' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>400000 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx_assistant:'||p_user::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('tarvx-workspace:'||p_user::text,0));
 SELECT * INTO s FROM public.tarvx_assistant_settings WHERE user_id=p_user;
 IF p_action='list' THEN
  RETURN jsonb_build_object('entries',coalesce((SELECT jsonb_agg(to_jsonb(x)-'user_id'-'claim_token'-'claim_until') FROM public.tarvx_memory_index x WHERE user_id=p_user),'[]'::jsonb));
 END IF;
 IF p_action='search' THEN
  IF s.recall_enabled IS DISTINCT FROM true OR s.knowledge_enabled IS DISTINCT FROM true OR s.memory_index_enabled IS DISTINCT FROM true THEN RETURN jsonb_build_object('passages','[]'::jsonb); END IF;
  cid=nullif(p_data->>'conversation_id','')::bigint;
  IF cid IS NOT NULL THEN
   IF NOT EXISTS(SELECT 1 FROM public.conversations WHERE id=cid AND user_id=p_user) THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
   SELECT project_id INTO pid FROM public.tarvx_project_chats WHERE conversation_id=cid AND user_id=p_user;
  END IF;
  IF pid IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM public.tarvx_projects WHERE id=pid AND user_id=p_user) OR EXISTS(SELECT 1 FROM public.tarvx_project_delete_ops WHERE user_id=p_user AND project_id=pid AND state IN ('cleaning','finalizing'))) THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
  q=left(p_data->>'query',500);
  IF q IS NULL OR length(btrim(q))=0 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
  IF p_data->>'embedding' IS NOT NULL AND p_data->>'embedding_model'='gemini-embedding-001:768:v1' THEN
   query_vec=(p_data->>'embedding')::extensions.vector(768);
   IF extensions.vector_norm(query_vec)=0 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
  END IF;
  WITH owned AS MATERIALIZED (
   SELECT k.*,mem.title,mem.version FROM public.tarvx_memory_index_chunks k
   JOIN public.tarvx_memory_index idx ON idx.memory_id=k.memory_id
   JOIN public.tarvx_memories mem ON mem.id=idx.memory_id AND mem.user_id=idx.user_id AND mem.version=idx.memory_version
   WHERE mem.user_id=p_user AND mem.conversation_id IS NULL AND (mem.project_id IS NULL OR mem.project_id=pid) AND idx.state IN ('ready','keyword')
  ), ranked AS (
   SELECT title AS name, content,version AS revision,CASE WHEN query_vec IS NOT NULL AND embedding_model='gemini-embedding-001:768:v1' THEN 'semantic' ELSE 'keyword' END AS mode,
    CASE WHEN query_vec IS NOT NULL AND embedding_model='gemini-embedding-001:768:v1' THEN 1-(embedding OPERATOR(extensions.<=>) query_vec)
    ELSE ts_rank_cd(to_tsvector('simple',content),websearch_to_tsquery('simple',q)) END AS score FROM owned
  ) SELECT coalesce(jsonb_agg(to_jsonb(x)-'score'),'[]'::jsonb) INTO result FROM
    (SELECT * FROM ranked WHERE score>0 ORDER BY score DESC,name LIMIT 3)x;
  RETURN jsonb_build_object('passages',result);
 END IF;
 mid=(p_data->>'memory_id')::uuid;
 SELECT * INTO m FROM public.tarvx_memories WHERE id=mid AND user_id=p_user AND conversation_id IS NULL AND category<>'legacy' FOR SHARE;
 IF NOT FOUND OR (m.project_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.tarvx_project_delete_ops WHERE user_id=p_user AND project_id=m.project_id AND state IN ('cleaning','finalizing'))) THEN RAISE EXCEPTION 'assistant_task_not_found' USING ERRCODE='P0002'; END IF;
 IF p_action='revoke' THEN DELETE FROM public.tarvx_memory_index WHERE memory_id=mid AND user_id=p_user; RETURN jsonb_build_object('state','revoked'); END IF;
 IF s.knowledge_enabled IS DISTINCT FROM true OR s.auto_index_enabled IS DISTINCT FROM true OR s.memory_index_enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'assistant_access_denied' USING ERRCODE='42501'; END IF;
 token=(p_data->>'claim_token')::uuid;
 IF token IS NULL OR (p_data->>'version')::integer IS DISTINCT FROM m.version THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
 IF p_action IN ('claim','queue') THEN
  INSERT INTO public.tarvx_memory_index(memory_id,user_id,memory_version,state) VALUES(mid,p_user,m.version,'pending') ON CONFLICT DO NOTHING;
 END IF;
 SELECT * INTO i FROM public.tarvx_memory_index WHERE memory_id=mid AND user_id=p_user;
 IF NOT FOUND OR i.memory_version<>m.version THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
 IF p_action='claim' AND i.state<>'ready' THEN
  IF i.claim_until>clock_timestamp() AND i.claim_token IS DISTINCT FROM token THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
  UPDATE public.tarvx_memory_index SET claim_token=token,claim_until=clock_timestamp()+interval '2 minutes' WHERE memory_id=mid RETURNING * INTO i;
 ELSIF p_action IN ('verify','store','fail') AND (i.claim_token IS DISTINCT FROM token OR i.claim_until<=clock_timestamp()) THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
 IF p_action='fail' THEN UPDATE public.tarvx_memory_index SET state='error',claim_token=NULL,claim_until=NULL WHERE memory_id=mid RETURNING * INTO i;
 ELSIF p_action='store' THEN
  IF s.revision IS DISTINCT FROM (p_data->>'settings_revision')::bigint OR jsonb_typeof(p_data->'chunks') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'chunks') NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'assistant_stale_revision' USING ERRCODE='40001'; END IF;
  DELETE FROM public.tarvx_memory_index_chunks WHERE memory_id=mid;
  n=0;
  FOR chunk IN SELECT value FROM jsonb_array_elements(p_data->'chunks') LOOP
   query_vec=NULL;
   IF chunk->>'embedding' IS NOT NULL THEN
    IF chunk->>'embedding_model' IS DISTINCT FROM 'gemini-embedding-001:768:v1' THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
    query_vec=(chunk->>'embedding')::extensions.vector(768);
    IF extensions.vector_norm(query_vec)=0 THEN RAISE EXCEPTION 'assistant_invalid_input' USING ERRCODE='22023'; END IF;
   END IF;
   INSERT INTO public.tarvx_memory_index_chunks(memory_id,ordinal,content,embedding,embedding_model)
   VALUES(mid,n,chunk->>'content',query_vec,CASE WHEN query_vec IS NULL THEN NULL ELSE 'gemini-embedding-001:768:v1' END);
   n=n+1;
  END LOOP;
  UPDATE public.tarvx_memory_index SET state=CASE WHEN EXISTS(SELECT 1 FROM public.tarvx_memory_index_chunks WHERE memory_id=mid AND embedding IS NULL) THEN 'keyword' ELSE 'ready' END,
   claim_token=NULL,claim_until=NULL WHERE memory_id=mid RETURNING * INTO i;
 ELSIF p_action NOT IN ('claim','queue','verify') THEN RAISE EXCEPTION 'assistant_invalid_action' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('state',i.state,'version',i.memory_version,'settings_revision',s.revision,'title',m.title,'content',m.content);
END $$;
REVOKE ALL ON FUNCTION public.tarvx_assistant_memory_index(bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.tarvx_assistant_memory_index(bigint,text,jsonb) TO service_role;
COMMIT;
