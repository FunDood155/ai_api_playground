-- Apply manually after 20261109_cancel_edited_generation.sql. Never deletes usage records.
BEGIN;
-- Stop rather than silently rewriting a selection that may already be frozen.
LOCK TABLE public.tarvx_regenerations IN SHARE ROW EXCLUSIVE MODE;
DO $preflight$
BEGIN
    IF EXISTS (SELECT 1 FROM public.tarvx_regenerations WHERE cancel_result='restored' AND exchange_selected) THEN
        RAISE EXCEPTION 'A previously canceled edit is selected. Review its frozen context before applying.';
    END IF;
END $preflight$;
ALTER TABLE public.tarvx_regenerations ADD CONSTRAINT tarvx_no_canceled_exchange_selection
    CHECK (NOT exchange_selected OR cancel_result IS DISTINCT FROM 'restored');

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
    IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tarvx_regenerations candidate
        WHERE candidate.request_id=rid AND candidate.answer_id=aid AND candidate.conversation_id=cid
          AND candidate.user_id=uid AND candidate.state='saved' AND candidate.cancel_result IS DISTINCT FROM 'restored'
          AND NOT EXISTS (SELECT 1 FROM public.tarvx_regenerations parent
              WHERE parent.user_id=uid AND parent.conversation_id=cid AND parent.answer_id=aid
                AND parent.request_id=candidate.revision_id
                AND parent.cancel_result='restored')
          AND ((pick_revision AND candidate.edit_prompt IS NOT NULL) OR
               (NOT pick_revision AND candidate.edit_prompt IS NULL AND candidate.revision_id IS NOT DISTINCT FROM rev))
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

CREATE OR REPLACE FUNCTION public.tarvx_regen_cancel_edit(uid bigint,cid bigint,aid bigint,rid uuid)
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
           OR (r.previous_edit_id IS NOT NULL AND NOT EXISTS (
               SELECT 1 FROM public.tarvx_regenerations prior
               WHERE prior.user_id=uid AND prior.conversation_id=cid AND prior.answer_id=aid
                 AND prior.request_id=r.previous_edit_id AND prior.state='saved' AND prior.edit_prompt IS NOT NULL
                 AND prior.cancel_result IS DISTINCT FROM 'restored'
           ))
        THEN RETURN jsonb_build_object('state','saved_unchanged'); END IF;
        UPDATE public.tarvx_regenerations SET cancel_restorable=false,cancel_result='restored',exchange_selected=false
            WHERE user_id=uid AND request_id=rid;
        IF r.previous_edit_id IS NOT NULL THEN
            UPDATE public.tarvx_regenerations SET exchange_selected=true
                WHERE user_id=uid AND conversation_id=cid AND answer_id=aid AND request_id=r.previous_edit_id
                    AND state='saved' AND edit_prompt IS NOT NULL AND cancel_result IS DISTINCT FROM 'restored';
            IF NOT FOUND THEN RAISE EXCEPTION 'Previous edit is no longer available'; END IF;
        END IF;
        RETURN jsonb_build_object('state','restored');
    END IF;
    RETURN jsonb_build_object('state','ended');
END $$;

REVOKE EXECUTE ON FUNCTION public.tarvx_regen_exchange_select(bigint,bigint,bigint,uuid,uuid,boolean,boolean),
    public.tarvx_regen_cancel_edit(bigint,bigint,bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_exchange_select(bigint,bigint,bigint,uuid,uuid,boolean,boolean),
    public.tarvx_regen_cancel_edit(bigint,bigint,bigint,uuid) TO service_role;
COMMIT;
