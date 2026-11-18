-- UI_12A REVIEW FILE ONLY. Not executed. Apply once after owner approval.
-- Requires all regeneration/edit/cancel/hide-canceled and global-routing migrations.
-- Existing rows/deadlines and original RPC signatures are retained. No provider IO in SQL.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
    IF to_regclass('public.tarvx_regen_lifecycle') IS NOT NULL THEN
        RAISE EXCEPTION 'Lifecycle migration already present: verify installation; do not replay';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
               WHERE n.nspname='public' AND (p.proname LIKE 'tarvx_regen_lifetime_%' OR p.proname LIKE 'tarvx_regen_%_legacy_v1')) THEN
        RAISE EXCEPTION 'Partial/conflicting lifecycle RPCs exist: review rather than overwrite';
    END IF;
    IF (SELECT md5(btrim(replace(prosrc,chr(13),''),E' \n\r\t')) FROM pg_proc WHERE oid='public.tarvx_regen_exchange_claim(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean)'::regprocedure) IS DISTINCT FROM '75f535b7fbf7f3ed94b6416942129fbc' THEN RAISE EXCEPTION 'Installed tarvx_regen_exchange_claim differs from reviewed definition'; END IF;
    IF (SELECT md5(btrim(replace(prosrc,chr(13),''),E' \n\r\t')) FROM pg_proc WHERE oid='public.tarvx_regen_status(bigint,bigint)'::regprocedure) IS DISTINCT FROM '7eb719609bd2e6d0eb6df49f0978ac14' THEN RAISE EXCEPTION 'Installed tarvx_regen_status differs from reviewed definition'; END IF;
    IF (SELECT md5(btrim(replace(prosrc,chr(13),''),E' \n\r\t')) FROM pg_proc WHERE oid='public.tarvx_regen_finish(bigint,uuid,text,jsonb)'::regprocedure) IS DISTINCT FROM 'd39f00462eb1d56669337c988179bdd6' THEN RAISE EXCEPTION 'Installed tarvx_regen_finish differs from reviewed definition'; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.tarvx_regenerations'::regclass
                   AND conname='tarvx_no_canceled_exchange_selection') THEN
        RAISE EXCEPTION 'Apply/verify the separately reviewed 20261111_hide_canceled_edit_revisions prerequisite first';
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.tarvx_regenerations'::regclass)
       OR has_table_privilege('anon','public.tarvx_regenerations','SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('authenticated','public.tarvx_regenerations','SELECT,INSERT,UPDATE,DELETE') THEN
        RAISE EXCEPTION 'Review existing regeneration RLS/permissions';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role' AND rolbypassrls)
       OR pg_has_role('anon','service_role','MEMBER') OR pg_has_role('authenticated','service_role','MEMBER') THEN
        RAISE EXCEPTION 'Review server-only service_role';
    END IF;
END $preflight$;

CREATE TABLE public.tarvx_regen_lifecycle (
    user_id bigint NOT NULL,
    request_id uuid NOT NULL,
    worker uuid NOT NULL,
    cap smallint NOT NULL CHECK (cap IN (1,3,6)),
    models jsonb NOT NULL CHECK (jsonb_typeof(models)='array' AND jsonb_array_length(models) BETWEEN 1 AND 6),
    routing_revision bigint NOT NULL CHECK (routing_revision>=0),
    credential_revision text NOT NULL CHECK (credential_revision ~ '^[0-9a-f]{64}$'),
    attempt_no smallint NOT NULL DEFAULT 0 CHECK (attempt_no BETWEEN 0 AND 6),
    phase text NOT NULL DEFAULT 'ready' CHECK (phase IN ('ready','inflight','returned','unknown','finished')),
    ticket uuid,
    PRIMARY KEY(user_id,request_id),
    FOREIGN KEY(user_id,request_id) REFERENCES public.tarvx_regenerations(user_id,request_id) ON DELETE CASCADE,
    CHECK (attempt_no<=cap AND jsonb_array_length(models)<=cap),
    CHECK (phase<>'inflight' OR ticket IS NOT NULL)
);
ALTER TABLE public.tarvx_regen_lifecycle ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_regen_lifecycle FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.tarvx_regen_lifecycle TO service_role;

-- Reviewed legacy bodies preserve cancellation/version/usage semantics.
CREATE OR REPLACE FUNCTION public.tarvx_regen_exchange_claim_legacy_v1(uid bigint, cid bigint, aid bigint, rid uuid, replace_id uuid, edited text, expected_revision uuid, check_revision boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
    INSERT INTO public.tarvx_regenerations(request_id,user_id,conversation_id,answer_id,state,edit_prompt,revision_id,previous_edit_id,cancel_capture)
        VALUES(rid,uid,cid,aid,'running',edited,CASE WHEN edited IS NULL THEN rev END,CASE WHEN edited IS NOT NULL THEN rev END,edited IS NOT NULL);
    RETURN jsonb_build_object('state','claimed','prompt_id',pid,'prompt',coalesce(edited,current_prompt));
END $function$;
CREATE OR REPLACE FUNCTION public.tarvx_regen_status_legacy_v1(uid bigint, cid bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE active jsonb; recent jsonb; aid bigint; pid bigint;
BEGIN
    PERFORM public.tarvx_regen_lock('user', uid);
    PERFORM public.tarvx_regen_lock('chat', cid);
    IF NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = cid AND user_id = uid) THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    UPDATE public.tarvx_regenerations SET state = 'unknown'
        WHERE user_id = uid AND state = 'running' AND retry_after <= clock_timestamp() AND NOT EXISTS (SELECT 1 FROM public.tarvx_regen_lifecycle d WHERE d.user_id=tarvx_regenerations.user_id AND d.request_id=tarvx_regenerations.request_id);
    UPDATE public.tarvx_regenerations SET checked_at = clock_timestamp()
        WHERE user_id = uid AND conversation_id = cid AND state = 'unknown'
          AND retry_after <= clock_timestamp() AND checked_at IS NULL AND NOT EXISTS (SELECT 1 FROM public.tarvx_regen_lifecycle d WHERE d.user_id=tarvx_regenerations.user_id AND d.request_id=tarvx_regenerations.request_id);
    SELECT jsonb_build_object('id',request_id,'state',state,'conversation_id',conversation_id,
           'answer_id',answer_id,'retry_after',retry_after,'can_retry',
           state = 'unknown' AND checked_at IS NOT NULL AND retry_after <= clock_timestamp() AND NOT EXISTS (SELECT 1 FROM public.tarvx_regen_lifecycle d WHERE d.user_id=tarvx_regenerations.user_id AND d.request_id=tarvx_regenerations.request_id))
        INTO active FROM public.tarvx_regenerations WHERE user_id = uid AND state IN ('running','unknown');
    SELECT id INTO aid FROM public.messages WHERE conversation_id = cid ORDER BY id DESC LIMIT 1;
    pid := public.tarvx_regen_prompt(cid,aid);
    SELECT jsonb_build_object('id',request_id,'state',state) INTO recent
        FROM public.tarvx_regenerations WHERE user_id = uid AND conversation_id = cid AND answer_id = aid
        ORDER BY started_at DESC LIMIT 1;
    RETURN jsonb_build_object('state','ready','answer_id',CASE WHEN pid IS NOT NULL THEN aid END,
        'prompt_id',pid,'active',active,'recent',recent);
END $function$;
CREATE OR REPLACE FUNCTION public.tarvx_regen_finish_legacy_v1(uid bigint, rid uuid, outcome text, payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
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
    -- A discarded edit keeps the existing active state on an ambiguous
    -- provider outcome. Only a confirmed terminal result releases its slot.
    IF r.cancel_result='discarded' AND outcome<>'unknown' THEN outcome:='superseded'; END IF;
    IF outcome='saved' THEN
        UPDATE public.tarvx_regenerations SET cancel_restorable=false
            WHERE answer_id=r.answer_id AND cancel_restorable;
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
        cancel_restorable=outcome='saved' AND r.cancel_capture,
        content=CASE WHEN outcome='saved' THEN payload->>'content' END,
        ai_model_id=payload->>'ai_model_id',ai_preferred_model_id=payload->>'ai_preferred_model_id',
        ai_model_version=payload->>'ai_model_version',ai_model_attempts=nullif(payload->'ai_model_attempts','null'),
        ai_model_usage=nullif(payload->'ai_model_usage','null'),
        finished_at=CASE WHEN outcome<>'unknown' THEN clock_timestamp() END
    WHERE request_id=rid AND user_id=uid;
    RETURN jsonb_build_object('state',outcome,'cancel_result',r.cancel_result);
END $function$;

-- Old app code can read new claims, but cannot replace or finish them.
CREATE OR REPLACE FUNCTION public.tarvx_regen_exchange_claim(uid bigint,cid bigint,aid bigint,rid uuid,replace_id uuid,edited text,expected_revision uuid,check_revision boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM public.tarvx_regen_lock('user',uid);
    IF EXISTS (SELECT 1 FROM public.tarvx_regenerations req JOIN public.tarvx_regen_lifecycle d USING(user_id,request_id)
               WHERE req.user_id=uid AND req.state IN ('running','unknown')) THEN
        RETURN jsonb_build_object('state','busy');
    END IF;
    RETURN public.tarvx_regen_exchange_claim_legacy_v1(uid,cid,aid,rid,replace_id,edited,expected_revision,check_revision);
END $$;
CREATE OR REPLACE FUNCTION public.tarvx_regen_status(uid bigint,cid bigint)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT public.tarvx_regen_status_legacy_v1(uid,cid)
$$;
CREATE OR REPLACE FUNCTION public.tarvx_regen_finish(uid bigint,rid uuid,outcome text,payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
    PERFORM public.tarvx_regen_lock('user',uid);
    IF EXISTS (SELECT 1 FROM public.tarvx_regen_lifecycle d WHERE d.user_id=uid AND d.request_id=rid) THEN
        RETURN jsonb_build_object('state','unknown');
    END IF;
    RETURN public.tarvx_regen_finish_legacy_v1(uid,rid,outcome,payload);
END $$;

CREATE FUNCTION public.tarvx_regen_lifetime_contract()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object('version',1)
$$;

CREATE FUNCTION public.tarvx_regen_lifetime_claim(uid bigint,cid bigint,aid bigint,rid uuid,replace_id uuid,
    edited text,expected_revision uuid,check_revision boolean,worker uuid,cap integer,models jsonb,
    routing_revision bigint,credential_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
    IF worker IS NULL OR cap IS NULL OR cap NOT IN (1,3,6) OR models IS NULL OR jsonb_typeof(models)<>'array'
       OR routing_revision IS NULL OR routing_revision<0 OR credential_revision IS NULL OR credential_revision !~ '^[0-9a-f]{64}$' THEN
        RETURN jsonb_build_object('state','changed');
    END IF;
    IF jsonb_array_length(models) NOT BETWEEN 1 AND cap OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(models) AS element(value) WHERE jsonb_typeof(element.value)<>'string' OR length(element.value#>>'{}')=0
    ) OR (SELECT count(DISTINCT element.value) FROM jsonb_array_elements(models) AS element(value))<>jsonb_array_length(models) THEN
        RETURN jsonb_build_object('state','changed');
    END IF;
    PERFORM public.tarvx_regen_lock('user',uid);
    PERFORM public.tarvx_regen_lock('chat',cid);
    -- The legacy claim preserves exact target/kind/revision/replay and acknowledged-replace checks.
    result:=public.tarvx_regen_exchange_claim_legacy_v1(uid,cid,aid,rid,replace_id,edited,expected_revision,check_revision);
    IF result->>'state'<>'claimed' THEN RETURN result; END IF;
    INSERT INTO public.tarvx_regen_lifecycle(user_id,request_id,worker,cap,models,routing_revision,credential_revision)
        VALUES(uid,rid,worker,cap,models,routing_revision,credential_revision);
    -- A protected review window, NOT proof that external execution has stopped.
    UPDATE public.tarvx_regenerations SET retry_after=greatest(retry_after,started_at+make_interval(secs=>cap*90+90))
        WHERE user_id=uid AND request_id=rid;
    RETURN result;
END $$;

CREATE FUNCTION public.tarvx_regen_lifetime_step(uid bigint,cid bigint,aid bigint,rid uuid,worker uuid,ticket uuid,model text,phase text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE op public.tarvx_regenerations%ROWTYPE; dispatch public.tarvx_regen_lifecycle%ROWTYPE;
BEGIN
    PERFORM public.tarvx_regen_lock('user',uid);
    PERFORM public.tarvx_regen_lock('chat',cid);
    SELECT * INTO op FROM public.tarvx_regenerations req WHERE req.user_id=uid AND req.request_id=rid;
    SELECT * INTO dispatch FROM public.tarvx_regen_lifecycle d WHERE d.user_id=uid AND d.request_id=rid;
    IF dispatch.worker IS DISTINCT FROM worker OR op.request_id IS NULL OR dispatch.request_id IS NULL
       OR op.conversation_id<>cid OR op.answer_id<>aid OR NOT EXISTS (
        SELECT 1 FROM public.conversations c WHERE c.id=cid AND c.user_id=uid
    ) THEN RETURN jsonb_build_object('state','missing'); END IF;
    IF op.state IN ('saved','failed','superseded') THEN RETURN jsonb_build_object('state','superseded'); END IF;
    IF phase='begin' THEN
        IF op.state<>'running' OR op.cancel_result IS NOT NULL OR clock_timestamp()>=op.retry_after
           OR dispatch.phase NOT IN ('ready','returned') OR dispatch.attempt_no>=dispatch.cap
           OR (dispatch.models->>dispatch.attempt_no) IS DISTINCT FROM model OR ticket IS NULL THEN
            RETURN jsonb_build_object('state','unknown');
        END IF;
        UPDATE public.tarvx_regen_lifecycle d SET phase='inflight',attempt_no=dispatch.attempt_no+1,ticket=tarvx_regen_lifetime_step.ticket
            WHERE d.user_id=uid AND d.request_id=rid;
        RETURN jsonb_build_object('state','permitted');
    END IF;
    IF phase NOT IN ('returned','unknown') OR dispatch.phase<>'inflight' OR dispatch.ticket IS DISTINCT FROM ticket
       OR (dispatch.models->>(dispatch.attempt_no-1)) IS DISTINCT FROM model THEN
        RETURN jsonb_build_object('state','unknown');
    END IF;
    UPDATE public.tarvx_regen_lifecycle d SET phase=tarvx_regen_lifetime_step.phase WHERE d.user_id=uid AND d.request_id=rid;
    IF phase='unknown' OR clock_timestamp()>=op.retry_after THEN
        UPDATE public.tarvx_regenerations SET state='unknown' WHERE user_id=uid AND request_id=rid;
        RETURN jsonb_build_object('state','unknown');
    END IF;
    IF op.state<>'running' OR op.cancel_result IS NOT NULL THEN RETURN jsonb_build_object('state','unknown'); END IF;
    RETURN jsonb_build_object('state','returned');
END $$;

CREATE FUNCTION public.tarvx_regen_lifetime_status(uid bigint,cid bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE result jsonb; op public.tarvx_regenerations%ROWTYPE;
BEGIN
    PERFORM public.tarvx_regen_lock('user',uid);
    PERFORM public.tarvx_regen_lock('chat',cid);
    IF NOT EXISTS (SELECT 1 FROM public.conversations c WHERE c.id=cid AND c.user_id=uid) THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    UPDATE public.tarvx_regenerations req SET state='unknown' WHERE req.user_id=uid AND req.state='running'
        AND clock_timestamp()>=req.retry_after AND EXISTS (
            SELECT 1 FROM public.tarvx_regen_lifecycle d WHERE d.user_id=req.user_id AND d.request_id=req.request_id);
    UPDATE public.tarvx_regenerations req SET checked_at=clock_timestamp() WHERE req.user_id=uid AND req.conversation_id=cid
        AND req.state='unknown' AND req.checked_at IS NULL AND clock_timestamp()>=req.retry_after AND EXISTS (
            SELECT 1 FROM public.tarvx_regen_lifecycle d WHERE d.user_id=req.user_id AND d.request_id=req.request_id);
    result:=public.tarvx_regen_status_legacy_v1(uid,cid);
    IF result->'active' IS NOT NULL AND result->'active'<>'null'::jsonb THEN
        SELECT * INTO op FROM public.tarvx_regenerations req WHERE req.user_id=uid AND req.request_id=(result->'active'->>'id')::uuid;
        IF EXISTS (SELECT 1 FROM public.tarvx_regen_lifecycle d WHERE d.user_id=uid AND d.request_id=op.request_id) THEN
            -- can_retry means ONLY explicit, acknowledged UNKNOWN/overlap-risk recovery.
            result:=jsonb_set(result,'{active,can_retry}',to_jsonb(op.state='unknown' AND op.checked_at IS NOT NULL AND clock_timestamp()>=op.retry_after));
        END IF;
    END IF;
    RETURN result;
END $$;

CREATE FUNCTION public.tarvx_regen_lifetime_finish(uid bigint,cid bigint,aid bigint,rid uuid,worker uuid,outcome text,payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE op public.tarvx_regenerations%ROWTYPE; dispatch public.tarvx_regen_lifecycle%ROWTYPE; result jsonb;
BEGIN
    PERFORM public.tarvx_regen_lock('user',uid);
    PERFORM public.tarvx_regen_lock('chat',cid);
    SELECT * INTO op FROM public.tarvx_regenerations req WHERE req.user_id=uid AND req.request_id=rid;
    SELECT * INTO dispatch FROM public.tarvx_regen_lifecycle d WHERE d.user_id=uid AND d.request_id=rid;
    IF op.request_id IS NULL OR dispatch.request_id IS NULL OR dispatch.worker IS DISTINCT FROM worker
       OR op.conversation_id<>cid OR op.answer_id<>aid THEN RETURN jsonb_build_object('state','missing'); END IF;
    IF op.finished_at IS NOT NULL THEN RETURN jsonb_build_object('state',op.state); END IF;
    IF outcome NOT IN ('saved','failed','unknown') OR outcome IS NULL THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
    IF op.state='superseded' THEN outcome:='failed';
    ELSIF op.cancel_result='discarded' AND dispatch.phase='returned' THEN outcome:='failed';
    ELSIF op.state='unknown' OR clock_timestamp()>=op.retry_after OR dispatch.phase IN ('inflight','unknown') THEN outcome:='unknown';
    ELSIF outcome='saved' AND dispatch.phase<>'returned' THEN outcome:='unknown';
    END IF;
    result:=public.tarvx_regen_finish_legacy_v1(uid,rid,outcome,payload);
    IF result->>'state' IN ('saved','failed','superseded') THEN
        UPDATE public.tarvx_regen_lifecycle SET phase='finished' WHERE user_id=uid AND request_id=rid;
    END IF;
    RETURN result;
END $$;

-- New helper/worker RPCs are server-only; no PUBLIC execute defaults survive commit.
REVOKE ALL ON FUNCTION public.tarvx_regen_exchange_claim_legacy_v1(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_exchange_claim_legacy_v1(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_status_legacy_v1(bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_status_legacy_v1(bigint,bigint) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_finish_legacy_v1(bigint,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_finish_legacy_v1(bigint,uuid,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_exchange_claim(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_exchange_claim(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_status(bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_status(bigint,bigint) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_finish(bigint,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_finish(bigint,uuid,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_lifetime_contract() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_lifetime_contract() TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_lifetime_claim(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean,uuid,integer,jsonb,bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_lifetime_claim(bigint,bigint,bigint,uuid,uuid,text,uuid,boolean,uuid,integer,jsonb,bigint,text) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_lifetime_step(bigint,bigint,bigint,uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_lifetime_step(bigint,bigint,bigint,uuid,uuid,uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_lifetime_status(bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_lifetime_status(bigint,bigint) TO service_role;
REVOKE ALL ON FUNCTION public.tarvx_regen_lifetime_finish(bigint,bigint,bigint,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_lifetime_finish(bigint,bigint,bigint,uuid,uuid,text,jsonb) TO service_role;

COMMIT;

-- Verification (READ ONLY; see docs for full activation/rollback):
-- SELECT public.tarvx_regen_lifetime_contract(); -- service_role only
-- SELECT relrowsecurity FROM pg_class WHERE oid='public.tarvx_regen_lifecycle'::regclass;
-- SELECT oid::regprocedure,prosecdef,proacl FROM pg_proc WHERE proname LIKE 'tarvx_regen_lifetime_%';
