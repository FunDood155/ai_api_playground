-- MANUAL APPLICATION ONLY. Work has NOT applied this migration.
-- Prerequisites: Feature 6 + linked edit/delete + cancellation + hidden canceled
-- revision migrations. Review docs/final-regression-fixes.md; pause writes first.
-- Replaces one existing server-only function; no data sweep/backfill or FK change.
BEGIN;
DO $preflight$
BEGIN
    IF to_regprocedure('public.tarvx_regen_delete_exchange(bigint,bigint,bigint)') IS NULL THEN
        RAISE EXCEPTION 'Install linked edit/delete migrations first';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
        JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
        WHERE c.contype='f' AND c.convalidated AND cardinality(c.conkey)=1
          AND c.conrelid='public.messages'::regclass AND c.confrelid='public.conversations'::regclass
          AND a.attname='conversation_id' AND b.attname='id'
    ) THEN RAISE EXCEPTION 'A validated messages.conversation_id foreign key is required'; END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION public.tarvx_regen_delete_exchange(uid bigint,cid bigint,pid bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE aid bigint; p public.messages%ROWTYPE; conversation_removed boolean := false;
BEGIN
    -- The post-lock queries must see commits made by the preceding lock holder.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Exchange deletion requires READ COMMITTED';
    END IF;
    PERFORM public.tarvx_regen_lock('chat',cid);
    PERFORM 1 FROM public.conversations WHERE id=cid AND user_id=uid FOR UPDATE;
    IF NOT FOUND THEN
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
    -- Same transaction and chat lock as INSERT's guard and completion RPCs.
    -- Inspect physical rows, including legacy/failed/hidden messages.
    IF NOT EXISTS (SELECT 1 FROM public.messages WHERE conversation_id=cid) THEN
        DELETE FROM public.conversations WHERE id=cid AND user_id=uid;
        conversation_removed := FOUND;
    END IF;
    RETURN jsonb_build_object('state','deleted','answer_id',aid::text,
        'conversation_deleted',conversation_removed);
END $$;

-- Preserve the established server-only exposure, including on reapplication.
REVOKE EXECUTE ON FUNCTION public.tarvx_regen_delete_exchange(bigint,bigint,bigint)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_regen_delete_exchange(bigint,bigint,bigint) TO service_role;
COMMIT;
