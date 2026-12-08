-- Apply after both WP-02 migrations. See docs/wp-03-database-hardening.md.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

DO $hardening$
DECLARE
    target regclass;
    sequence_name text;
    columns text;
    browser_role name;
    privilege_name text;
    fn record;
    fn_id regprocedure;
    table_privileges text := 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER';
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role' AND rolbypassrls AND NOT rolsuper)
       OR pg_has_role('anon', 'service_role', 'MEMBER')
       OR pg_has_role('authenticated', 'service_role', 'MEMBER')
       OR NOT has_schema_privilege('service_role', 'public', 'USAGE') THEN
        RAISE EXCEPTION 'WP-03 requires the reviewed server-only service_role and public schema access';
    END IF;
    IF current_setting('server_version_num')::integer >= 170000 THEN
        table_privileges := table_privileges || ',MAINTAIN';
    END IF;

    IF to_regprocedure('public.tarvx_ai_admit(bigint,uuid,uuid,text,text,text,boolean,jsonb,boolean)') IS NULL
       OR NOT EXISTS (
           SELECT 1 FROM pg_attribute
           WHERE attrelid = 'public.tarvx_regen_lifecycle'::regclass
             AND attname = 'candidate_no' AND NOT attisdropped
       ) THEN
        RAISE EXCEPTION 'Apply and verify both WP-02 migrations before WP-03';
    END IF;

    -- Confirm the deployed bodies and ABI before changing any search path.
    FOR fn IN
        SELECT * FROM (VALUES
            ('public.complete_ai_prompt(bigint,bigint,text)', 'bfbff0d9c2a9e367080eee1568b381fe'),
            ('public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)', 'de6ad39249342ddb4cef18527d827c75'),
            ('public.tarvx_regen_complete_linked(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)', 'ff37c32e00580c24c9067cd139d596e1')
        ) AS reviewed(signature, fingerprint)
    LOOP
        fn_id := to_regprocedure(fn.signature);
        IF NOT EXISTS (
            SELECT 1 FROM pg_proc
            WHERE oid = fn_id AND NOT prosecdef AND prorettype = 'boolean'::regtype
              AND md5(btrim(replace(prosrc, chr(13), ''), E' \n\r\t')) = fn.fingerprint
              AND (proconfig @> ARRAY['search_path=pg_catalog'] OR (
                  proname = 'complete_ai_prompt'
                  AND (proconfig IS NULL OR proconfig @> ARRAY['search_path=pg_catalog, pg_temp'])
              ))
        ) OR NOT has_function_privilege('service_role', fn_id, 'EXECUTE')
          OR has_function_privilege('anon', fn_id, 'EXECUTE')
          OR has_function_privilege('authenticated', fn_id, 'EXECUTE') THEN
            RAISE EXCEPTION 'WP-03 requires completion function review for %', fn.signature;
        END IF;
    END LOOP;

    FOREACH target IN ARRAY ARRAY['public.users'::regclass, 'public.conversations'::regclass, 'public.messages'::regclass]
    LOOP
        IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = target)
           OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = target) THEN
            RAISE EXCEPTION 'WP-03 requires server-only RLS on %', target;
        END IF;
        sequence_name := pg_get_serial_sequence(target::text, 'id');
        IF sequence_name IS NULL THEN
            RAISE EXCEPTION 'Review the owned ID sequence for % before applying WP-03', target;
        END IF;

        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %s FROM PUBLIC, anon, authenticated', target);
        SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO columns
        FROM pg_attribute a
        WHERE a.attrelid = target AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL;
        IF columns IS NOT NULL THEN
            EXECUTE format('REVOKE ALL PRIVILEGES (%s) ON TABLE %s FROM PUBLIC, anon, authenticated', columns, target);
        END IF;
        EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE %s FROM PUBLIC, anon, authenticated', sequence_name);

        FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated']::name[] LOOP
            IF has_table_privilege(browser_role, target, table_privileges)
               OR has_any_column_privilege(browser_role, target, 'SELECT,INSERT,UPDATE,REFERENCES')
               OR has_sequence_privilege(browser_role, sequence_name, 'SELECT,USAGE,UPDATE') THEN
                RAISE EXCEPTION 'Review remaining effective grants on % for %', target, browser_role;
            END IF;
        END LOOP;
        FOREACH privilege_name IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
            IF NOT has_table_privilege('service_role', target, privilege_name) THEN
                RAISE EXCEPTION 'Required service_role privilege % is missing on %', privilege_name, target;
            END IF;
        END LOOP;
        IF NOT has_sequence_privilege('service_role', sequence_name, 'USAGE') THEN
            RAISE EXCEPTION 'Required service_role sequence usage is missing for %', target;
        END IF;
    END LOOP;
END
$hardening$;

-- The existing body already qualifies public.messages. ALTER preserves its
-- owner, invoker rights, signature, body, legacy reply format and callers.
ALTER FUNCTION public.complete_ai_prompt(bigint,bigint,text)
    SET search_path = pg_catalog, pg_temp;
COMMIT;
