-- Run manually after reviewing docs/response-regeneration.md. PostgreSQL 15+.
BEGIN;
DO $preflight$
BEGIN
    IF current_setting('server_version_num')::integer < 150000 THEN
        RAISE EXCEPTION 'Response regeneration requires PostgreSQL 15 or newer';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role' AND rolbypassrls)
       OR pg_catalog.pg_has_role('anon', 'service_role', 'MEMBER')
       OR pg_catalog.pg_has_role('authenticated', 'service_role', 'MEMBER') THEN
        RAISE EXCEPTION 'Review the server-only service_role and RLS before applying';
    END IF;
END $preflight$;

CREATE TABLE public.tarvx_regenerations (
    request_id uuid NOT NULL,
    user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    conversation_id bigint NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    answer_id bigint NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
    state text NOT NULL CHECK (state IN ('running','unknown','failed','saved','superseded')),
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    retry_after timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '6 minutes'),
    checked_at timestamptz,
    finished_at timestamptz,
    version_number integer CHECK (version_number >= 2),
    selected boolean NOT NULL DEFAULT false,
    content text,
    ai_model_id text,
    ai_preferred_model_id text,
    ai_model_version text,
    ai_model_attempts jsonb,
    ai_model_usage jsonb,
    PRIMARY KEY (user_id, request_id),
    UNIQUE (answer_id, version_number),
    CHECK ((state = 'saved') = (version_number IS NOT NULL AND content IS NOT NULL)),
    CHECK (NOT selected OR state = 'saved')
);
CREATE UNIQUE INDEX tarvx_regeneration_active_user ON public.tarvx_regenerations(user_id)
    WHERE state IN ('running','unknown');
CREATE UNIQUE INDEX tarvx_regeneration_selection ON public.tarvx_regenerations(answer_id) WHERE selected;
CREATE INDEX tarvx_regeneration_conversation ON public.tarvx_regenerations(conversation_id);
CREATE INDEX tarvx_regeneration_usage ON public.tarvx_regenerations(user_id, started_at);
ALTER TABLE public.tarvx_regenerations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_regenerations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tarvx_regenerations TO service_role;

CREATE VIEW public.tarvx_effective_messages WITH (security_invoker = true) AS
SELECT m.id, m.conversation_id, m.role, m.status, m.created_at,
       CASE WHEN v.request_id IS NULL THEN m.content ELSE v.content END AS content,
       CASE WHEN v.request_id IS NULL THEN m.ai_model_id ELSE v.ai_model_id END AS ai_model_id,
       CASE WHEN v.request_id IS NULL THEN m.ai_preferred_model_id ELSE v.ai_preferred_model_id END AS ai_preferred_model_id,
       CASE WHEN v.request_id IS NULL THEN m.ai_model_version ELSE v.ai_model_version END AS ai_model_version,
       CASE WHEN v.request_id IS NULL THEN m.ai_model_attempts ELSE v.ai_model_attempts END AS ai_model_attempts,
       CASE WHEN v.request_id IS NULL THEN m.ai_model_usage ELSE v.ai_model_usage END AS ai_model_usage,
       v.finished_at AS version_created_at
FROM public.messages m LEFT JOIN public.tarvx_regenerations v
    ON v.answer_id = m.id AND v.conversation_id = m.conversation_id AND v.selected;
REVOKE ALL ON public.tarvx_effective_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.tarvx_effective_messages TO service_role;

-- The two lock namespaces serialize short database operations, never a Gemini call.
CREATE FUNCTION public.tarvx_regen_lock(scope text, key_id bigint) RETURNS void
LANGUAGE sql SET search_path = pg_catalog AS $$
    SELECT pg_advisory_xact_lock(hashtextextended('tarvx-regeneration:' || scope || ':' || key_id, 0))
$$;

CREATE FUNCTION public.tarvx_regen_prompt(cid bigint, aid bigint) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT p.id
    FROM public.messages a
    CROSS JOIN LATERAL (
        SELECT m.id, m.role, m.status FROM public.messages m
        WHERE m.conversation_id = cid AND m.id < aid ORDER BY m.id DESC LIMIT 1
    ) p
    WHERE a.id = aid AND a.conversation_id = cid AND a.role = 'ai' AND (a.status IS NULL OR a.status = 'completed')
      AND p.role = 'user' AND p.status = 'completed'
      AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = cid
                      AND (m.id > aid OR (m.role = 'user' AND m.status = 'pending')))
$$;

CREATE FUNCTION public.tarvx_regen_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE cid bigint;
BEGIN
    IF TG_OP = 'DELETE' THEN cid := OLD.id; ELSE cid := NEW.conversation_id; END IF;
    PERFORM public.tarvx_regen_lock('chat', cid);
    IF EXISTS (SELECT 1 FROM public.tarvx_regenerations r
               WHERE r.conversation_id = cid AND r.state IN ('running','unknown')) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'tarvx_regeneration_in_progress';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER tarvx_regen_guard_send BEFORE INSERT ON public.messages
FOR EACH ROW WHEN (NEW.role = 'user') EXECUTE FUNCTION public.tarvx_regen_guard();
CREATE TRIGGER tarvx_regen_guard_delete BEFORE DELETE ON public.conversations
FOR EACH ROW EXECUTE FUNCTION public.tarvx_regen_guard();

CREATE FUNCTION public.tarvx_regen_claim(uid bigint, cid bigint, aid bigint, rid uuid, replace_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE current_claim public.tarvx_regenerations%ROWTYPE; pid bigint;
BEGIN
    PERFORM public.tarvx_regen_lock('user', uid);
    PERFORM public.tarvx_regen_lock('chat', cid);
    IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = cid AND user_id = uid) THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    IF EXISTS (SELECT 1 FROM public.tarvx_regenerations WHERE request_id = rid AND user_id = uid) THEN
        RETURN jsonb_build_object('state','duplicate');
    END IF;
    pid := public.tarvx_regen_prompt(cid, aid);
    IF pid IS NULL THEN RETURN jsonb_build_object('state','ineligible'); END IF;
    SELECT * INTO current_claim FROM public.tarvx_regenerations WHERE user_id = uid AND state IN ('running','unknown');
    IF FOUND THEN
        IF replace_id IS NULL OR current_claim.request_id <> replace_id
           OR current_claim.conversation_id <> cid OR current_claim.answer_id <> aid
           OR current_claim.state <> 'unknown' OR current_claim.checked_at IS NULL
           OR clock_timestamp() < current_claim.retry_after THEN
            RETURN jsonb_build_object('state','busy','conversation_id',current_claim.conversation_id);
        END IF;
        UPDATE public.tarvx_regenerations SET state = 'superseded' WHERE request_id = replace_id AND user_id = uid;
    ELSIF replace_id IS NOT NULL THEN
        RETURN jsonb_build_object('state','changed');
    END IF;
    INSERT INTO public.tarvx_regenerations(request_id,user_id,conversation_id,answer_id,state)
        VALUES (rid,uid,cid,aid,'running');
    RETURN jsonb_build_object('state','claimed','prompt_id',pid);
END $$;

CREATE FUNCTION public.tarvx_regen_status(uid bigint, cid bigint) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE active jsonb; recent jsonb; aid bigint; pid bigint;
BEGIN
    PERFORM public.tarvx_regen_lock('user', uid);
    PERFORM public.tarvx_regen_lock('chat', cid);
    IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = cid AND user_id = uid) THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    UPDATE public.tarvx_regenerations SET state = 'unknown'
        WHERE user_id = uid AND state = 'running' AND retry_after <= clock_timestamp();
    UPDATE public.tarvx_regenerations SET checked_at = clock_timestamp()
        WHERE user_id = uid AND conversation_id = cid AND state = 'unknown'
          AND retry_after <= clock_timestamp() AND checked_at IS NULL;
    SELECT jsonb_build_object('id',request_id,'state',state,'conversation_id',conversation_id,
           'answer_id',answer_id,'retry_after',retry_after,'can_retry',
           state = 'unknown' AND checked_at IS NOT NULL AND retry_after <= clock_timestamp())
        INTO active FROM public.tarvx_regenerations WHERE user_id = uid AND state IN ('running','unknown');
    SELECT id INTO aid FROM public.messages WHERE conversation_id = cid ORDER BY id DESC LIMIT 1;
    pid := public.tarvx_regen_prompt(cid,aid);
    SELECT jsonb_build_object('id',request_id,'state',state) INTO recent
        FROM public.tarvx_regenerations WHERE user_id = uid AND conversation_id = cid AND answer_id = aid
        ORDER BY started_at DESC LIMIT 1;
    RETURN jsonb_build_object('state','ready','answer_id',CASE WHEN pid IS NOT NULL THEN aid END,
        'prompt_id',pid,'active',active,'recent',recent);
END $$;

CREATE FUNCTION public.tarvx_regen_finish(uid bigint, rid uuid, outcome text, payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE r public.tarvx_regenerations%ROWTYPE; number integer;
BEGIN
    PERFORM public.tarvx_regen_lock('user', uid);
    SELECT * INTO r FROM public.tarvx_regenerations WHERE request_id = rid AND user_id = uid;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','missing'); END IF;
    PERFORM public.tarvx_regen_lock('chat', r.conversation_id);
    IF r.finished_at IS NOT NULL THEN RETURN jsonb_build_object('state',r.state); END IF;
    IF outcome NOT IN ('saved','failed','unknown') THEN RAISE EXCEPTION 'Invalid regeneration outcome'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = r.conversation_id AND user_id = uid)
       OR public.tarvx_regen_prompt(r.conversation_id,r.answer_id) IS NULL OR r.state = 'superseded' THEN
        outcome := 'superseded';
    END IF;
    IF outcome = 'saved' THEN
        IF nullif(btrim(payload->>'content'),'') IS NULL THEN RAISE EXCEPTION 'Missing response'; END IF;
        SELECT coalesce(max(version_number),1)+1 INTO number FROM public.tarvx_regenerations WHERE answer_id = r.answer_id;
        UPDATE public.tarvx_regenerations SET selected = false WHERE answer_id = r.answer_id AND selected;
    END IF;
    UPDATE public.tarvx_regenerations SET state = outcome, version_number = number,
        selected = outcome = 'saved', content = CASE WHEN outcome = 'saved' THEN payload->>'content' END,
        ai_model_id = payload->>'ai_model_id', ai_preferred_model_id = payload->>'ai_preferred_model_id',
        ai_model_version = payload->>'ai_model_version', ai_model_attempts = nullif(payload->'ai_model_attempts','null'),
        ai_model_usage = nullif(payload->'ai_model_usage','null'),
        finished_at = CASE WHEN outcome <> 'unknown' THEN clock_timestamp() END
    WHERE request_id = rid AND user_id = uid;
    RETURN jsonb_build_object('state',outcome);
END $$;

CREATE FUNCTION public.tarvx_regen_select(uid bigint, cid bigint, aid bigint, rid uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    PERFORM public.tarvx_regen_lock('chat', cid);
    IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = cid AND user_id = uid) THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    IF public.tarvx_regen_prompt(cid,aid) IS NULL OR EXISTS (
        SELECT 1 FROM public.tarvx_regenerations WHERE conversation_id = cid AND state IN ('running','unknown')
    ) THEN RETURN jsonb_build_object('state','ineligible'); END IF;
    IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tarvx_regenerations
        WHERE request_id = rid AND answer_id = aid AND conversation_id = cid AND user_id = uid AND state = 'saved'
    ) THEN RETURN jsonb_build_object('state','missing'); END IF;
    UPDATE public.tarvx_regenerations SET selected = false WHERE answer_id = aid AND selected;
    IF rid IS NOT NULL THEN UPDATE public.tarvx_regenerations SET selected = true WHERE request_id = rid AND user_id = uid; END IF;
    RETURN jsonb_build_object('state','selected');
END $$;

REVOKE EXECUTE ON FUNCTION public.tarvx_regen_lock(text,bigint), public.tarvx_regen_prompt(bigint,bigint),
    public.tarvx_regen_guard(), public.tarvx_regen_claim(bigint,bigint,bigint,uuid,uuid),
    public.tarvx_regen_status(bigint,bigint), public.tarvx_regen_finish(bigint,uuid,text,jsonb),
    public.tarvx_regen_select(bigint,bigint,bigint,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_lock(text,bigint), public.tarvx_regen_prompt(bigint,bigint),
    public.tarvx_regen_guard(), public.tarvx_regen_claim(bigint,bigint,bigint,uuid,uuid),
    public.tarvx_regen_status(bigint,bigint), public.tarvx_regen_finish(bigint,uuid,text,jsonb),
    public.tarvx_regen_select(bigint,bigint,bigint,uuid) TO service_role;
COMMIT;
