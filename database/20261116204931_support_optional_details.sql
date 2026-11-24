-- REVIEW ONLY. Apply separately after approval; Flask does not run this file.
-- Requires the existing Features 10/14 Support migration. No row changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE
    target oid := pg_catalog.to_regclass('public.support_submissions');
    details_attribute smallint;
    actual_definition text;
    expected_definition constant text := 'CHECK ((((char_length(details) >= 1) AND (char_length(details) <= 3000)) AND (char_length(btrim(details)) > 0)))';
BEGIN
    IF target IS NULL OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class WHERE oid=target AND relkind='r'
    ) THEN
        RAISE EXCEPTION 'Blocked: install and verify the original Support migration first';
    END IF;
    -- Serialize validation and replacement; never act on a schema changed mid-check.
    LOCK TABLE public.support_submissions IN ACCESS EXCLUSIVE MODE;
    SELECT attnum INTO details_attribute FROM pg_catalog.pg_attribute
      WHERE attrelid=target AND attname='details' AND attnum>0
        AND NOT attisdropped AND atttypid='pg_catalog.text'::regtype AND attnotnull;
    IF details_attribute IS NULL OR pg_catalog.to_regprocedure(
        'public.tarvx_submit_support(bigint,uuid,text,text,text,text,integer,jsonb)'
    ) IS NULL THEN
        RAISE EXCEPTION 'Blocked: incompatible Support column or missing RPC';
    END IF;
    SELECT pg_catalog.pg_get_constraintdef(oid) INTO actual_definition
      FROM pg_catalog.pg_constraint WHERE conrelid=target
        AND conname='support_submissions_details_check' AND contype='c'
        AND convalidated AND NOT connoinherit AND conkey=ARRAY[details_attribute];
    IF actual_definition IS NULL OR
       pg_catalog.regexp_replace(actual_definition, '[[:space:]]+', '', 'g') <>
       pg_catalog.regexp_replace(expected_definition, '[[:space:]]+', '', 'g') OR
       (SELECT count(*) FROM pg_catalog.pg_constraint WHERE conrelid=target
          AND contype='c' AND details_attribute=ANY(conkey)) <> 1 THEN
        RAISE EXCEPTION 'Blocked: unexpected Details constraint; inspect schema before proceeding';
    END IF;
    ALTER TABLE public.support_submissions
        DROP CONSTRAINT support_submissions_details_check,
        ADD CONSTRAINT support_submissions_details_check
            CHECK (char_length(details) BETWEEN 0 AND 3000);
    -- details stays NOT NULL. All other constraints, RLS, grants and RPC stay intact.
END $$;
COMMIT;
