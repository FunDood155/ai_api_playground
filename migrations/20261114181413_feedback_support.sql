-- Features 10/14. REVIEW AND APPLY MANUALLY. NOT EXECUTED BY WORK.
-- Verify the actual server-only Supabase runtime role without sharing its key.
-- No auth.uid() policy: TARVX uses its own Flask integer user identities.
BEGIN;
-- After independent verification, uncomment and replace this role if appropriate:
-- SET LOCAL ai_playground.support_backend_role = 'service_role';
DO $$
DECLARE
    backend text := nullif(current_setting('ai_playground.support_backend_role', true), '');
    user_type text;
BEGIN
    IF backend IS NULL OR backend IN ('anon','authenticated','authenticator','postgres','supabase_admin')
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=backend AND rolbypassrls AND NOT rolsuper) THEN
        RAISE EXCEPTION 'Blocked: set the independently verified non-superuser, server-only BYPASSRLS backend role';
    END IF;
    IF pg_catalog.pg_has_role('anon',backend,'MEMBER') OR pg_catalog.pg_has_role('authenticated',backend,'MEMBER') THEN
        RAISE EXCEPTION 'Blocked: browser roles must not inherit the backend role';
    END IF;
    SELECT pg_catalog.format_type(a.atttypid,a.atttypmod) INTO user_type
      FROM pg_catalog.pg_attribute a WHERE a.attrelid='public.users'::regclass
      AND a.attname='id' AND a.attnum>0 AND NOT a.attisdropped AND a.atttypid IN (20,21,23);
    IF user_type IS NULL THEN
        RAISE EXCEPTION 'Blocked: verify users.id integer type against the Flask session identity design';
    END IF;
    -- Copy the actual users.id type, not an assumed bigint declaration.
    EXECUTE format('CREATE TABLE public.support_submissions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id %s NOT NULL REFERENCES public.users(id),
        request_nonce uuid NOT NULL,
        kind text NOT NULL CHECK (kind IN (''error'',''feedback'',''suggestion'',''review'')),
        title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120 AND char_length(btrim(title))>0),
        details text NOT NULL CHECK (char_length(details) BETWEEN 1 AND 3000 AND char_length(btrim(details))>0),
        feature text,
        rating smallint,
        diagnostics jsonb,
        status text NOT NULL DEFAULT ''submitted'' CHECK (status IN (''submitted'',''reviewed'',''closed'')),
        created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        UNIQUE(user_id, request_nonce),
        CHECK ((kind=''error'' AND feature IS NOT NULL AND feature IN (''chat'',''gemini'',''account'',''conversations'',''search'',''export'',''dashboard'',''appearance'',''prompt_assistance'',''prompt_automation'',''other''))
               OR (kind<>''error'' AND feature IS NULL)),
        CHECK ((kind=''review'' AND rating IS NOT NULL AND rating BETWEEN 1 AND 5) OR (kind<>''review'' AND rating IS NULL)),
        CHECK (diagnostics IS NULL OR (kind=''error'' AND jsonb_typeof(diagnostics)=''object'' AND octet_length(diagnostics::text)<=2048))
    )',user_type);
END $$;
ALTER TABLE public.support_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.support_submissions FROM PUBLIC, anon, authenticated;
CREATE INDEX support_submissions_user_recent ON public.support_submissions(user_id,created_at DESC);
CREATE INDEX support_submissions_recent ON public.support_submissions(created_at DESC);

CREATE FUNCTION public.tarvx_submit_support(
    p_user_id bigint, p_nonce uuid, p_kind text, p_title text, p_details text,
    p_feature text, p_rating integer, p_diagnostics jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    previous public.support_submissions%ROWTYPE;
    submission_id uuid;
    cid bigint;
BEGIN
    -- Transaction-scoped, per-account coordination; no per-process counter.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tarvx-support:'||p_user_id::text,0));
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_user_id) THEN
        RAISE EXCEPTION 'tarvx_support_user_unavailable' USING ERRCODE='P0001';
    END IF;
    SELECT * INTO previous FROM public.support_submissions WHERE user_id=p_user_id AND request_nonce=p_nonce;
    IF FOUND THEN
        IF previous.kind IS DISTINCT FROM p_kind OR previous.title IS DISTINCT FROM p_title
           OR previous.details IS DISTINCT FROM p_details OR previous.feature IS DISTINCT FROM p_feature
           OR previous.rating IS DISTINCT FROM p_rating OR previous.diagnostics IS DISTINCT FROM p_diagnostics THEN
            RAISE EXCEPTION 'tarvx_support_nonce_reused' USING ERRCODE='P0001';
        END IF;
        RETURN jsonb_build_object('id',previous.id);
    END IF;
    IF p_diagnostics IS NOT NULL THEN
        IF p_kind IS DISTINCT FROM 'error' OR jsonb_typeof(p_diagnostics) IS DISTINCT FROM 'object'
           OR octet_length(p_diagnostics::text)>2048
           OR p_diagnostics - ARRAY['browser','os','build','feature','error_code','model_id','conversation_id']::text[] <> '{}'::jsonb
           OR p_diagnostics->>'feature' IS DISTINCT FROM p_feature
           OR EXISTS (SELECT 1 FROM jsonb_each(p_diagnostics) AS v WHERE jsonb_typeof(v.value)<>'string' OR char_length(v.value#>>'{}')>80) THEN
            RAISE EXCEPTION 'tarvx_support_invalid_diagnostics' USING ERRCODE='22023';
        END IF;
        IF p_diagnostics ? 'conversation_id' THEN
            IF (p_diagnostics->>'conversation_id') !~ '^[1-9][0-9]{0,18}$' THEN
                RAISE EXCEPTION 'tarvx_support_invalid_diagnostics' USING ERRCODE='22023';
            END IF;
            cid := (p_diagnostics->>'conversation_id')::bigint;
            -- Lock only the referenced row against concurrent ownership change/deletion.
            PERFORM 1 FROM public.conversations WHERE id=cid AND user_id=p_user_id FOR SHARE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'tarvx_support_conversation_unavailable' USING ERRCODE='P0001';
            END IF;
        END IF;
    END IF;
    IF (SELECT count(*) FROM public.support_submissions
        WHERE user_id=p_user_id AND created_at>statement_timestamp()-interval '1 hour')>=5 THEN
        RAISE EXCEPTION 'tarvx_support_rate_limited' USING ERRCODE='P0001';
    END IF;
    INSERT INTO public.support_submissions(user_id,request_nonce,kind,title,details,feature,rating,diagnostics)
        VALUES(p_user_id,p_nonce,p_kind,p_title,p_details,p_feature,p_rating,p_diagnostics) RETURNING id INTO submission_id;
    RETURN jsonb_build_object('id',submission_id);
END $$;
REVOKE ALL ON FUNCTION public.tarvx_submit_support(bigint,uuid,text,text,text,text,integer,jsonb) FROM PUBLIC,anon,authenticated;
DO $$
DECLARE backend text := current_setting('ai_playground.support_backend_role');
BEGIN
    -- Only the new objects are granted. No existing role, table or policy changes.
    EXECUTE format('REVOKE ALL ON TABLE public.support_submissions FROM %I',backend);
    EXECUTE format('REVOKE ALL ON FUNCTION public.tarvx_submit_support(bigint,uuid,text,text,text,text,integer,jsonb) FROM %I',backend);
    EXECUTE format('GRANT SELECT, INSERT ON TABLE public.support_submissions TO %I',backend);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.tarvx_submit_support(bigint,uuid,text,text,text,text,integer,jsonb) TO %I',backend);
END $$;
COMMENT ON TABLE public.support_submissions IS
'Private TARVX reports/feedback. Developer manages via Supabase Dashboard only. No app history, admin inbox, public reviews, email or automatic cleanup.';
COMMIT;
