-- REVIEW-ONLY / NOT APPLIED. Manual deployment requires separate authorization.
-- Execution prerequisites, in THIS connection only, set by an authorized operator:
-- ai_playground.verified_backend_role = independently verified server role NAME;
-- ai_playground.callers_reviewed = true after caller/privilege compatibility review.
-- Neither setting is populated here. No secret/JWT/key belongs in this file.
-- Missing prerequisites abort the entire transaction before DDL.
BEGIN;
DO $preflight$
DECLARE
    backend_role text := nullif(current_setting('ai_playground.verified_backend_role', true), '');
    table_name text;
    privilege_name text;
BEGIN
    IF backend_role IS NULL OR current_setting('ai_playground.callers_reviewed', true) IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'Blocked: independently verify backend role and review all callers before applying';
    END IF;
    IF backend_role IN ('anon', 'authenticated', 'authenticator', 'postgres', 'supabase_admin')
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=backend_role AND NOT rolsuper) THEN
        RAISE EXCEPTION 'Blocked: choose the verified non-superuser server-only backend role';
    END IF;
    IF pg_catalog.pg_has_role('anon', backend_role, 'MEMBER')
       OR pg_catalog.pg_has_role('authenticated', backend_role, 'MEMBER') THEN
        RAISE EXCEPTION 'Blocked: an untrusted role can inherit or assume the backend role';
    END IF;
    -- Current no-policy RLS architecture requires a verified server bypass role.
    -- A non-bypass dedicated role needs a separately reviewed policy design.
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=backend_role AND rolbypassrls) THEN
        RAISE EXCEPTION 'Blocked: current no-policy RLS requires a verified server bypass role';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname IN ('users','conversations','messages') AND a.attacl IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Blocked: column grants need separate review';
    END IF;
    FOREACH table_name IN ARRAY ARRAY['users','conversations','messages'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
                       WHERE n.nspname='public' AND c.relname=table_name AND c.relrowsecurity)
           OR EXISTS (SELECT 1 FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename=table_name) THEN
            RAISE EXCEPTION 'Blocked: RLS/policy state changed; review before deployment';
        END IF;
        FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE'] LOOP
            IF NOT pg_catalog.has_table_privilege(backend_role, 'public.'||table_name, privilege_name) THEN
                RAISE EXCEPTION 'Blocked: verified backend lacks required table privileges';
            END IF;
        END LOOP;
        IF pg_catalog.pg_get_serial_sequence('public.'||table_name,'id') IS NULL
           OR NOT pg_catalog.has_sequence_privilege(backend_role, pg_catalog.pg_get_serial_sequence('public.'||table_name,'id'), 'USAGE') THEN
            RAISE EXCEPTION 'Blocked: verify ID sequence and backend sequence usage';
        END IF;
    END LOOP;
    IF to_regprocedure('public.complete_ai_prompt(bigint,bigint,text)') IS NULL
       OR to_regprocedure('public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)') IS NULL THEN
        RAISE EXCEPTION 'Blocked: legacy RPC signatures changed';
    END IF;
    IF NOT pg_catalog.has_schema_privilege(backend_role, 'public', 'USAGE')
       OR NOT pg_catalog.has_function_privilege(backend_role, 'public.complete_ai_prompt(bigint,bigint,text)', 'EXECUTE')
       OR NOT pg_catalog.has_function_privilege(backend_role, 'public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Blocked: verified backend lacks legacy RPC/schema access';
    END IF;
    IF to_regprocedure('public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)') IS NOT NULL THEN
        RAISE EXCEPTION 'Blocked: v2 already exists; inspect rather than replacing its code/ACL';
    END IF;
END;
$preflight$;

CREATE FUNCTION public.complete_ai_prompt_with_model_v2(
    p_user_id bigint,
    p_message_id bigint,
    p_conversation_id bigint,
    p_reply text,
    p_model_id text,
    p_preferred_model_id text,
    p_model_version text,
    p_model_attempts jsonb,
    p_model_usage jsonb
) RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    -- Supplied owner identity is trusted ONLY because EXECUTE is server-only.
    -- Do not grant this function to browser roles or assume auth.uid() mapping.
    PERFORM 1 FROM public.conversations
    WHERE id=p_conversation_id AND user_id=p_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    UPDATE public.messages SET status='completed'
    WHERE id=p_message_id AND conversation_id=p_conversation_id
      AND role='user' AND status='pending';
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    INSERT INTO public.messages (
        conversation_id, role, content, ai_model_id, ai_preferred_model_id,
        ai_model_version, ai_model_attempts, ai_model_usage
    ) VALUES (
        p_conversation_id, 'ai', p_reply, p_model_id, p_preferred_model_id,
        p_model_version, p_model_attempts, p_model_usage
    );
    RETURN true;
END;
$function$;

-- No permissive policies, no DEFINER, no role creation, no row cleanup.
REVOKE ALL PRIVILEGES ON TABLE public.users, public.conversations, public.messages
FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.complete_ai_prompt(bigint,bigint,text)
FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)
FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.complete_ai_prompt(bigint,bigint,text) SET search_path = pg_catalog, pg_temp;
ALTER FUNCTION public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)
SET search_path = pg_catalog, pg_temp;

DO $privileges$
DECLARE
    backend_role text := current_setting('ai_playground.verified_backend_role');
    table_name text;
    sequence_name text;
    recipient record;
    function_id oid := 'public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)'::regprocedure;
BEGIN
    FOREACH table_name IN ARRAY ARRAY['users','conversations','messages'] LOOP
        sequence_name := pg_catalog.pg_get_serial_sequence('public.'||table_name,'id');
        EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE %s FROM PUBLIC, anon, authenticated', sequence_name);
    END LOOP;
    -- Explicitly remove default-granted execution from EVERY non-owner recipient.
    -- This covers broad Supabase defaults without globally altering other apps.
    FOR recipient IN
        SELECT DISTINCT a.grantee, pg_catalog.pg_get_userbyid(a.grantee) AS name
        FROM pg_catalog.pg_proc p,
             LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f',p.proowner))) a
        WHERE p.oid=function_id AND a.grantee<>p.proowner
    LOOP
        EXECUTE format('REVOKE ALL PRIVILEGES ON FUNCTION public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb) FROM %s',
                       CASE WHEN recipient.grantee=0 THEN 'PUBLIC' ELSE quote_ident(recipient.name) END);
    END LOOP;
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb) TO %I',backend_role);
END;
$privileges$;
COMMIT;
