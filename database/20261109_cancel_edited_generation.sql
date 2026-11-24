-- Apply manually AFTER 20261109_link_edit_delete_exchanges.sql.
BEGIN;
ALTER TABLE public.tarvx_regenerations
    ADD COLUMN previous_edit_id uuid,
    ADD COLUMN cancel_capture boolean NOT NULL DEFAULT false,
    ADD COLUMN cancel_restorable boolean NOT NULL DEFAULT false,
    ADD COLUMN cancel_result text,
    ADD CONSTRAINT tarvx_edit_cancel_state CHECK (
        (cancel_result IS NULL OR (edit_prompt IS NOT NULL AND (
            (cancel_result='discarded' AND state IN ('running','unknown','superseded')) OR
            (cancel_result='restored' AND state='saved')
        ))) AND (NOT cancel_restorable OR (edit_prompt IS NOT NULL AND state='saved'
                 AND exchange_selected AND cancel_result IS NULL))
    );

CREATE OR REPLACE FUNCTION public.tarvx_regen_exchange_claim(uid bigint,cid bigint,aid bigint,rid uuid,replace_id uuid,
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
    INSERT INTO public.tarvx_regenerations(request_id,user_id,conversation_id,answer_id,state,edit_prompt,revision_id,previous_edit_id,cancel_capture)
        VALUES(rid,uid,cid,aid,'running',edited,CASE WHEN edited IS NULL THEN rev END,CASE WHEN edited IS NOT NULL THEN rev END,edited IS NOT NULL);
    RETURN jsonb_build_object('state','claimed','prompt_id',pid,'prompt',coalesce(edited,current_prompt));
END $$;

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
END $$;

CREATE OR REPLACE FUNCTION public.tarvx_regen_exchange_select(uid bigint,cid bigint,aid bigint,rid uuid,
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
    -- Even an away-and-back selection by another tab revokes a stale rollback.
    UPDATE public.tarvx_regenerations SET cancel_restorable=false WHERE answer_id=aid AND cancel_restorable;
    IF pick_revision THEN
        UPDATE public.tarvx_regenerations SET exchange_selected=false WHERE answer_id=aid AND exchange_selected;
        IF rid IS NOT NULL THEN UPDATE public.tarvx_regenerations SET exchange_selected=true WHERE request_id=rid AND user_id=uid; END IF;
    ELSE
        UPDATE public.tarvx_regenerations SET selected=false WHERE answer_id=aid AND selected AND revision_id IS NOT DISTINCT FROM rev;
        IF rid IS NOT NULL THEN UPDATE public.tarvx_regenerations SET selected=true WHERE request_id=rid AND user_id=uid; END IF;
    END IF;
    RETURN jsonb_build_object('state','selected');
END $$;

CREATE FUNCTION public.tarvx_regen_cancel_edit(uid bigint,cid bigint,aid bigint,rid uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r public.tarvx_regenerations%ROWTYPE;
BEGIN
    PERFORM public.tarvx_regen_lock('user',uid);
    PERFORM public.tarvx_regen_lock('chat',cid);
    IF NOT EXISTS (
        SELECT 1 FROM public.conversations c JOIN public.messages a ON a.conversation_id=c.id
        JOIN public.messages p ON p.id=a.reply_to_message_id AND p.conversation_id=c.id
        WHERE c.id=cid AND c.user_id=uid AND a.id=aid AND a.role='ai'
          AND p.role='user' AND p.verified_prompt AND p.status='completed'
    ) THEN RETURN jsonb_build_object('state','missing'); END IF;
    SELECT * INTO r FROM public.tarvx_regenerations WHERE user_id=uid AND request_id=rid;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','missing'); END IF;
    IF r.conversation_id<>cid OR r.answer_id<>aid OR r.edit_prompt IS NULL THEN
        RETURN jsonb_build_object('state','missing');
    END IF;
    IF r.cancel_result IS NOT NULL THEN RETURN jsonb_build_object('state',r.cancel_result); END IF;
    IF r.state IN ('running','unknown') THEN
        UPDATE public.tarvx_regenerations SET cancel_result='discarded' WHERE user_id=uid AND request_id=rid;
        RETURN jsonb_build_object('state','discarded');
    END IF;
    IF r.state='saved' THEN
        IF NOT r.cancel_restorable OR NOT r.exchange_selected OR public.tarvx_regen_prompt(cid,aid) IS NULL
           OR EXISTS (SELECT 1 FROM public.tarvx_regenerations WHERE conversation_id=cid AND state IN ('running','unknown'))
        THEN RETURN jsonb_build_object('state','saved_unchanged'); END IF;
        UPDATE public.tarvx_regenerations SET cancel_restorable=false,cancel_result='restored',exchange_selected=false
            WHERE user_id=uid AND request_id=rid;
        IF r.previous_edit_id IS NOT NULL THEN
            UPDATE public.tarvx_regenerations SET exchange_selected=true
                WHERE user_id=uid AND conversation_id=cid AND answer_id=aid AND request_id=r.previous_edit_id
                    AND state='saved' AND edit_prompt IS NOT NULL;
            IF NOT FOUND THEN RAISE EXCEPTION 'Previous edit is no longer available'; END IF;
        END IF;
        RETURN jsonb_build_object('state','restored');
    END IF;
    RETURN jsonb_build_object('state','ended');
END $$;

REVOKE EXECUTE ON FUNCTION public.tarvx_regen_cancel_edit(bigint,bigint,bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_cancel_edit(bigint,bigint,bigint,uuid) TO service_role;
COMMIT;
