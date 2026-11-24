-- REVIEW ONLY. Do not apply until reviewed and separately authorized.
BEGIN;
CREATE TABLE public.tarvx_provider_keys (
    user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    provider text NOT NULL CHECK (provider IN ('gemini','groq','openrouter')),
    mode text NOT NULL CHECK (mode IN ('app','personal','disabled')),
    ciphertext text CHECK (ciphertext IS NULL OR
        (length(ciphertext) BETWEEN 60 AND 6000 AND ciphertext ~ '^v1\.[A-Za-z0-9_=-]+$')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    PRIMARY KEY (user_id, provider),
    CHECK (mode <> 'personal' OR ciphertext IS NOT NULL)
);
ALTER TABLE public.tarvx_provider_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tarvx_provider_keys FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.tarvx_provider_keys TO service_role;
-- No browser policies. Backend uses Flask's integer identity, not auth.uid().
CREATE FUNCTION public.tarvx_change_provider_key(
    p_user_id bigint, p_provider text, p_versions jsonb,
    p_mode text, p_ciphertext text, p_usable jsonb
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE q text; v bigint; modes jsonb := '{}'::jsonb; disabled integer := 0;
BEGIN
    IF p_user_id IS NULL OR p_user_id < 1 OR p_provider NOT IN ('gemini','groq','openrouter')
        OR p_mode NOT IN ('app','personal','disabled') OR p_provider IS NULL OR p_mode IS NULL
        OR jsonb_typeof(p_versions) IS DISTINCT FROM 'object'
        OR jsonb_typeof(p_usable) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid provider settings';
    END IF;
    -- Serialize every provider transition for this owner, across all app workers.
    PERFORM pg_catalog.pg_advisory_xact_lock(170198437, (p_user_id % 2147483647)::integer);
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_user_id) THEN
        RAISE EXCEPTION 'Unknown owner';
    END IF;
    FOREACH q IN ARRAY ARRAY['gemini','groq','openrouter'] LOOP
        SELECT version INTO v FROM public.tarvx_provider_keys WHERE user_id=p_user_id AND provider=q;
        IF (p_versions->>q)::bigint IS DISTINCT FROM COALESCE(v,0) THEN
            RAISE EXCEPTION 'Provider settings changed';
        END IF;
        modes := modes || jsonb_build_object(q, COALESCE(
            (SELECT mode FROM public.tarvx_provider_keys WHERE user_id=p_user_id AND provider=q),'app'));
    END LOOP;
    modes := modes || jsonb_build_object(p_provider,p_mode);
    SELECT count(*) INTO disabled FROM jsonb_each_text(modes) WHERE value='disabled';
    IF disabled > 2 OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(p_usable) AS u(provider)
        WHERE u.provider IN ('gemini','groq','openrouter') AND modes->>u.provider <> 'disabled'
    ) THEN RAISE EXCEPTION 'Keep a usable provider active'; END IF;
    -- Usability is determined by the trusted server snapshot, never browser input.
    INSERT INTO public.tarvx_provider_keys(user_id,provider,mode,ciphertext,version)
        VALUES(p_user_id,p_provider,p_mode,p_ciphertext,1)
    ON CONFLICT(user_id,provider) DO UPDATE
        SET mode=EXCLUDED.mode,ciphertext=EXCLUDED.ciphertext,
            version=public.tarvx_provider_keys.version+1;
    RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.tarvx_change_provider_key(bigint,text,jsonb,text,text,jsonb)
    FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_change_provider_key(bigint,text,jsonb,text,text,jsonb)
    TO service_role;
COMMIT;
