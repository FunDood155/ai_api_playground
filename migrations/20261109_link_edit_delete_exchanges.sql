-- Manual migration. Review docs/edit-delete-exchanges.md first.
BEGIN;
DO $preflight$
BEGIN
    IF current_setting('server_version_num')::integer < 150000
       OR to_regclass('public.tarvx_regenerations') IS NULL
       OR to_regclass('public.tarvx_effective_messages') IS NULL
       OR to_regprocedure('public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)') IS NULL
       OR EXISTS (
           SELECT 1 FROM pg_proc
           WHERE oid IN (to_regprocedure('public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)'),
                         to_regprocedure('public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)'))
             AND prosecdef
       )
       OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role' AND rolbypassrls)
       OR pg_has_role('anon','service_role','MEMBER')
       OR pg_has_role('authenticated','service_role','MEMBER') THEN
        RAISE EXCEPTION 'Review Feature 6, completion RPC and server-only service_role prerequisites';
    END IF;
END $preflight$;

ALTER TABLE public.messages
    ADD COLUMN reply_to_message_id bigint REFERENCES public.messages(id) ON DELETE CASCADE,
    ADD COLUMN exchange_frozen boolean NOT NULL DEFAULT false,
    ADD COLUMN verified_prompt boolean NOT NULL DEFAULT false,
    ADD COLUMN managed_prompt boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT tarvx_managed_prompt_role CHECK (NOT managed_prompt OR role IS NOT DISTINCT FROM 'user'),
    ADD CONSTRAINT tarvx_verified_prompt_role CHECK (
        NOT verified_prompt OR (role IS NOT DISTINCT FROM 'user' AND status IS NOT DISTINCT FROM 'completed')
    ),
    ADD CONSTRAINT tarvx_reply_role CHECK (
        reply_to_message_id IS NULL OR (role IS NOT DISTINCT FROM 'ai' AND (status IS NULL OR status = 'completed'))
    );
CREATE UNIQUE INDEX tarvx_reply_to_unique ON public.messages(reply_to_message_id) WHERE reply_to_message_id IS NOT NULL;

-- Verify same-conversation completed user target and keep both sides immutable
-- as an association. The FK and row lock protect concurrent target deletion.
CREATE FUNCTION public.tarvx_verify_reply_link() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE protected_row boolean;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        protected_row := OLD.reply_to_message_id IS NOT NULL OR OLD.verified_prompt;
        IF TG_OP='DELETE' THEN
            IF (protected_row OR OLD.managed_prompt) AND NOT EXISTS (
                SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolbypassrls OR rolsuper)
            ) THEN RAISE EXCEPTION 'Verified exchange requires a trusted backend'; END IF;
            RETURN OLD;
        END IF;
        IF NEW.reply_to_message_id IS DISTINCT FROM OLD.reply_to_message_id
           OR (protected_row AND (NEW.id,NEW.conversation_id,NEW.role,NEW.status,NEW.content,
               NEW.created_at,NEW.ai_model_id,NEW.ai_preferred_model_id,NEW.ai_model_version,
               NEW.ai_model_attempts,NEW.ai_model_usage)
               IS DISTINCT FROM (OLD.id,OLD.conversation_id,OLD.role,OLD.status,OLD.content,
               OLD.created_at,OLD.ai_model_id,OLD.ai_preferred_model_id,OLD.ai_model_version,
               OLD.ai_model_attempts,OLD.ai_model_usage))
           OR (OLD.exchange_frozen AND NOT NEW.exchange_frozen)
           OR (OLD.verified_prompt AND NOT NEW.verified_prompt)
           OR NEW.managed_prompt IS DISTINCT FROM OLD.managed_prompt THEN
            RAISE EXCEPTION 'Verified exchange is immutable';
        END IF;
        IF (NEW.exchange_frozen IS DISTINCT FROM OLD.exchange_frozen
            OR NEW.verified_prompt IS DISTINCT FROM OLD.verified_prompt
            OR (OLD.managed_prompt AND (NEW.id,NEW.role,NEW.conversation_id,NEW.status)
                IS DISTINCT FROM (OLD.id,OLD.role,OLD.conversation_id,OLD.status))) AND NOT EXISTS (
            SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolbypassrls OR rolsuper)
        ) THEN RAISE EXCEPTION 'Verified exchange requires a trusted backend'; END IF;
        RETURN NEW;
    END IF;
    IF NEW.managed_prompt AND (NEW.role IS DISTINCT FROM 'user' OR NEW.status IS DISTINCT FROM 'pending'
        OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolbypassrls OR rolsuper))) THEN
        RAISE EXCEPTION 'Invalid managed prompt';
    END IF;
    IF NEW.verified_prompt OR NEW.exchange_frozen THEN
        RAISE EXCEPTION 'A new row cannot start with a verified or frozen prompt marker';
    END IF;
    IF NEW.reply_to_message_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolbypassrls OR rolsuper))
        THEN RAISE EXCEPTION 'Verified exchange requires a trusted backend'; END IF;
        PERFORM 1 FROM public.messages WHERE id=NEW.reply_to_message_id
            AND conversation_id=NEW.conversation_id AND role='user' AND status='completed' AND verified_prompt
            FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid reply target'; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER tarvx_verify_reply_link BEFORE INSERT OR UPDATE OR DELETE
    ON public.messages FOR EACH ROW EXECUTE FUNCTION public.tarvx_verify_reply_link();

-- Same parameter names, Boolean contract, and atomic pending -> completed guard.
CREATE OR REPLACE FUNCTION public.complete_ai_prompt_with_model(
    p_message_id bigint,p_conversation_id bigint,p_reply text,p_model_id text,
    p_preferred_model_id text,p_model_version text,p_model_attempts jsonb,p_model_usage jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM public.tarvx_regen_lock('chat',p_conversation_id);
    UPDATE public.messages SET status='completed',verified_prompt=true WHERE id=p_message_id AND conversation_id=p_conversation_id
        AND role='user' AND status='pending';
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO public.messages(conversation_id,role,content,ai_model_id,ai_preferred_model_id,
        ai_model_version,ai_model_attempts,ai_model_usage,reply_to_message_id)
    VALUES (p_conversation_id,'ai',p_reply,p_model_id,p_preferred_model_id,
        p_model_version,p_model_attempts,p_model_usage,p_message_id);
    RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)
    FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb) TO service_role;

-- The upgraded Flask default passes the session owner to this entry point.
-- Keep the older procedure callable by its trusted server-only callers.
CREATE FUNCTION public.tarvx_regen_complete_linked(
    p_user_id bigint,p_message_id bigint,p_conversation_id bigint,p_reply text,p_model_id text,
    p_preferred_model_id text,p_model_version text,p_model_attempts jsonb,p_model_usage jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM public.tarvx_regen_lock('chat',p_conversation_id);
    PERFORM 1 FROM public.conversations WHERE id=p_conversation_id AND user_id=p_user_id FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    RETURN public.complete_ai_prompt_with_model(p_message_id,p_conversation_id,p_reply,p_model_id,
        p_preferred_model_id,p_model_version,p_model_attempts,p_model_usage);
END $$;
REVOKE EXECUTE ON FUNCTION public.tarvx_regen_complete_linked(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)
    FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_complete_linked(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)
    TO service_role;

-- Preserve the review-only RPC when already installed; do not install it.
DO $optional$
BEGIN
    IF to_regprocedure('public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)') IS NOT NULL THEN
        EXECUTE $ddl$
            CREATE OR REPLACE FUNCTION public.complete_ai_prompt_with_model_v2(
                p_user_id bigint,p_message_id bigint,p_conversation_id bigint,p_reply text,p_model_id text,
                p_preferred_model_id text,p_model_version text,p_model_attempts jsonb,p_model_usage jsonb
            ) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog,pg_temp AS $body$
            BEGIN
                PERFORM public.tarvx_regen_lock('chat',p_conversation_id);
                PERFORM 1 FROM public.conversations WHERE id=p_conversation_id AND user_id=p_user_id FOR UPDATE;
                IF NOT FOUND THEN RETURN false; END IF;
                UPDATE public.messages SET status='completed',verified_prompt=true WHERE id=p_message_id AND conversation_id=p_conversation_id
                    AND role='user' AND status='pending';
                IF NOT FOUND THEN RETURN false; END IF;
                INSERT INTO public.messages(conversation_id,role,content,ai_model_id,ai_preferred_model_id,
                    ai_model_version,ai_model_attempts,ai_model_usage,reply_to_message_id)
                VALUES (p_conversation_id,'ai',p_reply,p_model_id,p_preferred_model_id,
                    p_model_version,p_model_attempts,p_model_usage,p_message_id);
                RETURN true;
            END $body$
        $ddl$;
        REVOKE EXECUTE ON FUNCTION public.complete_ai_prompt_with_model_v2(
            bigint,bigint,bigint,text,text,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
    END IF;
    IF to_regprocedure('public.complete_ai_prompt(bigint,bigint,text)') IS NOT NULL THEN
        IF has_function_privilege('service_role','public.complete_ai_prompt(bigint,bigint,text)','EXECUTE') THEN
            GRANT EXECUTE ON FUNCTION public.complete_ai_prompt(bigint,bigint,text) TO service_role;
        END IF;
        REVOKE EXECUTE ON FUNCTION public.complete_ai_prompt(bigint,bigint,text) FROM PUBLIC,anon,authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN (
        to_regprocedure('public.complete_ai_prompt(bigint,bigint,text)'),
        to_regprocedure('public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)'),
        to_regprocedure('public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)')
    ) AND (has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE'))) THEN
        RAISE EXCEPTION 'Review inherited completion RPC privileges before applying';
    END IF;
END $optional$;

-- Share the existing operation log and account-wide active-request index.
-- An edit row is the immutable base answer of its revision. Regenerations
-- reference that row; NULL identifies the original prompt revision.
ALTER TABLE public.tarvx_regenerations
    ADD COLUMN edit_prompt text,
    ADD COLUMN revision_id uuid,
    ADD COLUMN exchange_selected boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT tarvx_edit_text CHECK (edit_prompt IS NULL OR length(btrim(edit_prompt)) BETWEEN 1 AND 32000),
    ADD CONSTRAINT tarvx_edit_selection CHECK (
        NOT exchange_selected OR (edit_prompt IS NOT NULL AND state='saved')
    ),
    ADD CONSTRAINT tarvx_edit_not_regeneration CHECK (edit_prompt IS NULL OR (revision_id IS NULL AND NOT selected)),
    ADD CONSTRAINT tarvx_revision_identity UNIQUE(user_id,conversation_id,answer_id,request_id),
    ADD CONSTRAINT tarvx_regeneration_revision FOREIGN KEY(user_id,conversation_id,answer_id,revision_id)
        REFERENCES public.tarvx_regenerations(user_id,conversation_id,answer_id,request_id) ON DELETE CASCADE;
DROP INDEX public.tarvx_regeneration_selection;
CREATE UNIQUE INDEX tarvx_regeneration_selection ON public.tarvx_regenerations(answer_id,revision_id)
    NULLS NOT DISTINCT WHERE selected;
CREATE UNIQUE INDEX tarvx_exchange_selection ON public.tarvx_regenerations(answer_id) WHERE exchange_selected;

-- Keep only a non-reversible replay fence, with no user/turn IDs or content.
-- A superseded provider worker can return after its entire exchange was deleted.
CREATE TABLE public.tarvx_generation_replay_fences (digest bytea PRIMARY KEY);
ALTER TABLE public.tarvx_generation_replay_fences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_generation_replay_fences FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.tarvx_generation_replay_fences TO service_role;
INSERT INTO public.tarvx_generation_replay_fences(digest)
    SELECT DISTINCT sha256(convert_to(user_id::text||':'||request_id::text,'UTF8'))
    FROM public.tarvx_regenerations;

CREATE OR REPLACE VIEW public.tarvx_effective_messages WITH (security_invoker = true) AS
SELECT m.id,m.conversation_id,m.role,m.status,m.created_at,
       CASE WHEN m.role='user' AND e.request_id IS NOT NULL THEN e.edit_prompt
            WHEN v.request_id IS NOT NULL THEN v.content WHEN e.request_id IS NOT NULL THEN e.content
            ELSE m.content END AS content,
       CASE WHEN v.request_id IS NOT NULL THEN v.ai_model_id WHEN m.role='ai' AND e.request_id IS NOT NULL THEN e.ai_model_id ELSE m.ai_model_id END AS ai_model_id,
       CASE WHEN v.request_id IS NOT NULL THEN v.ai_preferred_model_id WHEN m.role='ai' AND e.request_id IS NOT NULL THEN e.ai_preferred_model_id ELSE m.ai_preferred_model_id END AS ai_preferred_model_id,
       CASE WHEN v.request_id IS NOT NULL THEN v.ai_model_version WHEN m.role='ai' AND e.request_id IS NOT NULL THEN e.ai_model_version ELSE m.ai_model_version END AS ai_model_version,
       CASE WHEN v.request_id IS NOT NULL THEN v.ai_model_attempts WHEN m.role='ai' AND e.request_id IS NOT NULL THEN e.ai_model_attempts ELSE m.ai_model_attempts END AS ai_model_attempts,
       CASE WHEN v.request_id IS NOT NULL THEN v.ai_model_usage WHEN m.role='ai' AND e.request_id IS NOT NULL THEN e.ai_model_usage ELSE m.ai_model_usage END AS ai_model_usage,
       coalesce(v.finished_at,e.finished_at) AS version_created_at,
       m.reply_to_message_id,m.exchange_frozen
FROM public.messages m
LEFT JOIN public.messages a ON a.reply_to_message_id=m.id
LEFT JOIN public.tarvx_regenerations e ON e.answer_id=coalesce(a.id,m.id)
    AND e.conversation_id=m.conversation_id AND e.exchange_selected
LEFT JOIN public.tarvx_regenerations v ON v.answer_id=m.id AND v.conversation_id=m.conversation_id
    AND v.selected AND v.revision_id IS NOT DISTINCT FROM e.request_id;

CREATE OR REPLACE FUNCTION public.tarvx_regen_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE cid bigint;
BEGIN
    IF TG_OP='DELETE' THEN cid:=OLD.id; ELSE cid:=NEW.conversation_id; END IF;
    PERFORM public.tarvx_regen_lock('chat',cid);
    IF EXISTS (SELECT 1 FROM public.tarvx_regenerations r WHERE r.conversation_id=cid AND r.state IN ('running','unknown'))
       OR (TG_OP='INSERT' AND EXISTS (SELECT 1 FROM public.messages
           WHERE conversation_id=cid AND role='user' AND status='pending')) THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='tarvx_regeneration_in_progress';
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    -- IDs are allocated before BEFORE INSERT. A racing later allocation can
    -- win the lock and finish first; refuse the stale insert rather than
    -- allowing canonical history order to disagree with provider context.
    IF EXISTS (SELECT 1 FROM public.messages WHERE conversation_id=cid AND id>=NEW.id) THEN
        RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='tarvx_regeneration_in_progress';
    END IF;
    NEW.managed_prompt := NEW.status IS NOT DISTINCT FROM 'pending'
        AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolbypassrls OR rolsuper));
    UPDATE public.messages p SET exchange_frozen=true
      WHERE p.conversation_id=cid AND NOT p.exchange_frozen
        AND EXISTS (SELECT 1 FROM public.messages a WHERE a.reply_to_message_id=p.id);
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.tarvx_regen_prompt(cid bigint, aid bigint) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
    SELECT p.id
    FROM public.messages a
    JOIN public.messages p ON p.id=coalesce(a.reply_to_message_id,(
        SELECT m.id FROM public.messages m WHERE m.conversation_id=cid AND m.id<aid ORDER BY m.id DESC LIMIT 1
    ))
    WHERE a.id=aid AND a.conversation_id=cid AND a.role='ai' AND (a.status IS NULL OR a.status='completed')
      AND p.conversation_id=cid AND p.role='user' AND p.status='completed' AND NOT p.exchange_frozen
      AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id=cid AND
        (m.id>aid OR (m.role='user' AND (m.status='pending' OR m.id>p.id))))
$$;

CREATE FUNCTION public.tarvx_regen_exchange_claim(uid bigint,cid bigint,aid bigint,rid uuid,replace_id uuid,
    edited text, expected_revision uuid, check_revision boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE current_claim public.tarvx_regenerations%ROWTYPE; pid bigint; rev uuid; current_prompt text; fence bytea;
BEGIN
    PERFORM public.tarvx_regen_lock('user',uid);
    PERFORM public.tarvx_regen_lock('chat',cid);
    IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id=cid AND user_id=uid) THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    fence:=sha256(convert_to(uid::text||':'||rid::text,'UTF8'));
    IF EXISTS (SELECT 1 FROM public.tarvx_generation_replay_fences WHERE digest=fence) THEN
        RETURN jsonb_build_object('state','duplicate');
    END IF;
    pid:=public.tarvx_regen_prompt(cid,aid);
    IF pid IS NULL OR (edited IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.messages WHERE id=aid AND reply_to_message_id=pid
    )) THEN RETURN jsonb_build_object('state','ineligible'); END IF;
    SELECT request_id INTO rev FROM public.tarvx_regenerations WHERE answer_id=aid AND exchange_selected;
    IF check_revision AND rev IS DISTINCT FROM expected_revision THEN RETURN jsonb_build_object('state','changed'); END IF;
    SELECT content INTO current_prompt FROM public.tarvx_effective_messages WHERE id=pid;
    IF edited IS NOT NULL AND (length(btrim(edited)) NOT BETWEEN 1 AND 32000 OR edited=current_prompt) THEN
        RETURN jsonb_build_object('state','invalid_edit');
    END IF;
    SELECT * INTO current_claim FROM public.tarvx_regenerations WHERE user_id=uid AND state IN ('running','unknown');
    IF FOUND THEN
        IF replace_id IS NULL OR current_claim.request_id<>replace_id OR current_claim.conversation_id<>cid
           OR current_claim.answer_id<>aid OR (current_claim.edit_prompt IS NULL)<>(edited IS NULL)
           OR current_claim.state<>'unknown' OR current_claim.checked_at IS NULL
           OR clock_timestamp()<current_claim.retry_after THEN
            RETURN jsonb_build_object('state','busy','conversation_id',current_claim.conversation_id);
        END IF;
    ELSIF replace_id IS NOT NULL THEN RETURN jsonb_build_object('state','changed');
    END IF;
    INSERT INTO public.tarvx_generation_replay_fences VALUES(fence) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','duplicate'); END IF;
    IF replace_id IS NOT NULL THEN
        UPDATE public.tarvx_regenerations SET state='superseded' WHERE request_id=replace_id AND user_id=uid;
    END IF;
    INSERT INTO public.tarvx_regenerations(request_id,user_id,conversation_id,answer_id,state,edit_prompt,revision_id)
        VALUES(rid,uid,cid,aid,'running',edited,CASE WHEN edited IS NULL THEN rev END);
    RETURN jsonb_build_object('state','claimed','prompt_id',pid,'prompt',coalesce(edited,current_prompt));
END $$;

CREATE OR REPLACE FUNCTION public.tarvx_regen_claim(uid bigint,cid bigint,aid bigint,rid uuid,replace_id uuid)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog AS $$
    SELECT public.tarvx_regen_exchange_claim(uid,cid,aid,rid,replace_id,NULL,NULL,false)
$$;

CREATE OR REPLACE FUNCTION public.tarvx_regen_finish(uid bigint,rid uuid,outcome text,payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE r public.tarvx_regenerations%ROWTYPE; number integer;
BEGIN
    PERFORM public.tarvx_regen_lock('user',uid);
    SELECT * INTO r FROM public.tarvx_regenerations WHERE request_id=rid AND user_id=uid;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','missing'); END IF;
    PERFORM public.tarvx_regen_lock('chat',r.conversation_id);
    -- A historical delete can cascade while this session waits for the lock.
    SELECT * INTO r FROM public.tarvx_regenerations WHERE request_id=rid AND user_id=uid;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','missing'); END IF;
    IF r.finished_at IS NOT NULL THEN RETURN jsonb_build_object('state',r.state); END IF;
    IF outcome NOT IN ('saved','failed','unknown') THEN RAISE EXCEPTION 'Invalid generation outcome'; END IF;
    IF r.state='superseded' OR public.tarvx_regen_prompt(r.conversation_id,r.answer_id) IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.conversations WHERE id=r.conversation_id AND user_id=uid) THEN
        outcome:='superseded';
    END IF;
    IF outcome='saved' THEN
        IF nullif(btrim(payload->>'content'),'') IS NULL THEN RAISE EXCEPTION 'Missing response'; END IF;
        SELECT coalesce(max(version_number),1)+1 INTO number FROM public.tarvx_regenerations WHERE answer_id=r.answer_id;
        IF r.edit_prompt IS NOT NULL THEN
            UPDATE public.tarvx_regenerations SET exchange_selected=false WHERE answer_id=r.answer_id AND exchange_selected;
        ELSE
            UPDATE public.tarvx_regenerations SET selected=false WHERE answer_id=r.answer_id
                AND revision_id IS NOT DISTINCT FROM r.revision_id AND selected;
        END IF;
    END IF;
    UPDATE public.tarvx_regenerations SET state=outcome,version_number=number,
        selected=outcome='saved' AND r.edit_prompt IS NULL,exchange_selected=outcome='saved' AND r.edit_prompt IS NOT NULL,
        content=CASE WHEN outcome='saved' THEN payload->>'content' END,
        ai_model_id=payload->>'ai_model_id',ai_preferred_model_id=payload->>'ai_preferred_model_id',
        ai_model_version=payload->>'ai_model_version',ai_model_attempts=nullif(payload->'ai_model_attempts','null'),
        ai_model_usage=nullif(payload->'ai_model_usage','null'),
        finished_at=CASE WHEN outcome<>'unknown' THEN clock_timestamp() END
    WHERE request_id=rid AND user_id=uid;
    RETURN jsonb_build_object('state',outcome);
END $$;

CREATE FUNCTION public.tarvx_regen_exchange_select(uid bigint,cid bigint,aid bigint,rid uuid,
    expected_revision uuid, pick_revision boolean, check_revision boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE rev uuid;
BEGIN
    PERFORM public.tarvx_regen_lock('chat',cid);
    IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id=cid AND user_id=uid) THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    IF public.tarvx_regen_prompt(cid,aid) IS NULL OR EXISTS (
        SELECT 1 FROM public.tarvx_regenerations WHERE conversation_id=cid AND state IN ('running','unknown')
    ) OR (pick_revision AND NOT EXISTS (SELECT 1 FROM public.messages WHERE id=aid AND reply_to_message_id IS NOT NULL))
    THEN RETURN jsonb_build_object('state','ineligible'); END IF;
    SELECT request_id INTO rev FROM public.tarvx_regenerations WHERE answer_id=aid AND exchange_selected;
    IF check_revision AND rev IS DISTINCT FROM expected_revision THEN RETURN jsonb_build_object('state','changed'); END IF;
    IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tarvx_regenerations
        WHERE request_id=rid AND answer_id=aid AND conversation_id=cid AND user_id=uid AND state='saved'
          AND ((pick_revision AND edit_prompt IS NOT NULL) OR
               (NOT pick_revision AND edit_prompt IS NULL AND revision_id IS NOT DISTINCT FROM rev))
    ) THEN RETURN jsonb_build_object('state','missing'); END IF;
    IF pick_revision THEN
        UPDATE public.tarvx_regenerations SET exchange_selected=false WHERE answer_id=aid AND exchange_selected;
        IF rid IS NOT NULL THEN UPDATE public.tarvx_regenerations SET exchange_selected=true WHERE request_id=rid AND user_id=uid; END IF;
    ELSE
        UPDATE public.tarvx_regenerations SET selected=false WHERE answer_id=aid AND selected AND revision_id IS NOT DISTINCT FROM rev;
        IF rid IS NOT NULL THEN UPDATE public.tarvx_regenerations SET selected=true WHERE request_id=rid AND user_id=uid; END IF;
    END IF;
    RETURN jsonb_build_object('state','selected');
END $$;

CREATE OR REPLACE FUNCTION public.tarvx_regen_select(uid bigint,cid bigint,aid bigint,rid uuid) RETURNS jsonb
LANGUAGE sql SET search_path=pg_catalog AS $$
    SELECT public.tarvx_regen_exchange_select(uid,cid,aid,rid,NULL,false,false)
$$;

CREATE FUNCTION public.tarvx_regen_delete_exchange(uid bigint,cid bigint,pid bigint) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE aid bigint; p public.messages%ROWTYPE;
BEGIN
    PERFORM public.tarvx_regen_lock('chat',cid);
    IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id=cid AND user_id=uid) THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    SELECT * INTO p FROM public.messages WHERE id=pid AND conversation_id=cid AND role='user' FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','missing'); END IF;
    SELECT a.id INTO aid FROM public.messages a WHERE a.reply_to_message_id=pid AND a.conversation_id=cid
        AND a.role='ai' AND (a.status IS NULL OR a.status='completed');
    IF NOT ((p.status IS NOT DISTINCT FROM 'completed' AND p.verified_prompt AND aid IS NOT NULL)
        OR (p.status IS NOT DISTINCT FROM 'failed' AND p.managed_prompt AND aid IS NULL)) THEN
        RETURN jsonb_build_object('state','ineligible');
    END IF;
    IF EXISTS (SELECT 1 FROM public.tarvx_regenerations WHERE conversation_id=cid AND state IN ('running','unknown'))
       OR EXISTS (SELECT 1 FROM public.messages WHERE conversation_id=cid AND role='user' AND status='pending')
    THEN RETURN jsonb_build_object('state','busy'); END IF;
    -- The exact linked answer and its operation/revision records cascade.
    DELETE FROM public.messages WHERE id=pid AND conversation_id=cid AND role='user' AND status=p.status;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','missing'); END IF;
    RETURN jsonb_build_object('state','deleted','answer_id',aid::text);
END $$;

REVOKE EXECUTE ON FUNCTION public.tarvx_verify_reply_link(),
    public.tarvx_regen_exchange_claim(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean),
    public.tarvx_regen_exchange_select(bigint,bigint,bigint,uuid,uuid,boolean,boolean),
    public.tarvx_regen_delete_exchange(bigint,bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_verify_reply_link(),
    public.tarvx_regen_exchange_claim(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean),
    public.tarvx_regen_exchange_select(bigint,bigint,bigint,uuid,uuid,boolean,boolean),
    public.tarvx_regen_delete_exchange(bigint,bigint,bigint) TO service_role;
COMMIT;
