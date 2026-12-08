begin;

-- Preserve existing lifecycle fences while keeping candidate position separate
-- from actual dispatch allowance. Old workers can still use the original phases.
alter table public.tarvx_regen_lifecycle
    add column candidate_no smallint not null default 0 check (candidate_no between 0 and 6);
update public.tarvx_regen_lifecycle set candidate_no=attempt_no where attempt_no<>0;

do $$
declare
    old_constraint text;
begin
    select conname into strict old_constraint from pg_constraint
        where conrelid='public.tarvx_regen_lifecycle'::regclass and contype='c'
            and pg_get_constraintdef(oid) like '%jsonb_array_length(models) <= cap%';
    execute format('alter table public.tarvx_regen_lifecycle drop constraint %I',old_constraint);
end;
$$;
alter table public.tarvx_regen_lifecycle add constraint tarvx_regen_lifecycle_attempt_cap
    check (attempt_no<=cap and attempt_no<=candidate_no and candidate_no<=jsonb_array_length(models)
        and (cap<>1 or jsonb_array_length(models)=1));

CREATE OR REPLACE FUNCTION public.tarvx_regen_lifetime_claim(uid bigint,cid bigint,aid bigint,rid uuid,replace_id uuid,
    edited text,expected_revision uuid,check_revision boolean,worker uuid,cap integer,models jsonb,
    routing_revision bigint,credential_revision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
    IF worker IS NULL OR cap IS NULL OR cap NOT IN (1,3,6) OR models IS NULL OR jsonb_typeof(models)<>'array'
       OR routing_revision IS NULL OR routing_revision<0 OR credential_revision IS NULL OR credential_revision !~ '^[0-9a-f]{64}$' THEN
        RETURN jsonb_build_object('state','changed');
    END IF;
    IF jsonb_array_length(models) NOT BETWEEN 1 AND (CASE WHEN cap=1 THEN 1 ELSE 6 END) OR EXISTS (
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

CREATE OR REPLACE FUNCTION public.tarvx_regen_lifetime_step(uid bigint,cid bigint,aid bigint,rid uuid,worker uuid,ticket uuid,model text,phase text)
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
    IF phase IN ('begin','skip') THEN
        IF op.state<>'running' OR op.cancel_result IS NOT NULL OR clock_timestamp()>=op.retry_after
           OR dispatch.phase NOT IN ('ready','returned') OR dispatch.attempt_no>=dispatch.cap
           OR (dispatch.models->>dispatch.candidate_no) IS DISTINCT FROM model OR ticket IS NULL THEN
            RETURN jsonb_build_object('state','unknown');
        END IF;
        IF phase='skip' THEN
            UPDATE public.tarvx_regen_lifecycle d SET candidate_no=dispatch.candidate_no+1
                WHERE d.user_id=uid AND d.request_id=rid;
            RETURN jsonb_build_object('state','skipped');
        END IF;
        UPDATE public.tarvx_regen_lifecycle d SET phase='inflight',attempt_no=dispatch.attempt_no+1,
            candidate_no=dispatch.candidate_no+1,ticket=tarvx_regen_lifetime_step.ticket
            WHERE d.user_id=uid AND d.request_id=rid;
        RETURN jsonb_build_object('state','permitted');
    END IF;
    IF phase NOT IN ('returned','unknown','undispatched') OR dispatch.phase<>'inflight' OR dispatch.ticket IS DISTINCT FROM ticket
       OR (dispatch.models->>(dispatch.candidate_no-1)) IS DISTINCT FROM model THEN
        RETURN jsonb_build_object('state','unknown');
    END IF;
    UPDATE public.tarvx_regen_lifecycle d
        SET phase=CASE WHEN tarvx_regen_lifetime_step.phase='undispatched' THEN CASE WHEN dispatch.attempt_no=1 THEN 'ready' ELSE 'returned' END
                      ELSE tarvx_regen_lifetime_step.phase END,
            attempt_no=dispatch.attempt_no-CASE WHEN tarvx_regen_lifetime_step.phase='undispatched' THEN 1 ELSE 0 END
        WHERE d.user_id=uid AND d.request_id=rid;
    IF phase='unknown' OR clock_timestamp()>=op.retry_after THEN
        UPDATE public.tarvx_regenerations SET state='unknown' WHERE user_id=uid AND request_id=rid;
        RETURN jsonb_build_object('state','unknown');
    END IF;
    IF op.state<>'running' OR op.cancel_result IS NOT NULL THEN RETURN jsonb_build_object('state','unknown'); END IF;
    RETURN jsonb_build_object('state','returned');
END $$;

commit;
