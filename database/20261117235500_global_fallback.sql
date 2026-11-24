-- MODEL_01. Apply once after reviewing the matching code. No ACL/RLS/data cleanup.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE public.users, public.tarvx_file_grants IN ACCESS EXCLUSIVE MODE;
DO $preflight$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.users'::regclass AND attname IN ('default_fallback_max_attempts','model_routing_revision') AND NOT attisdropped) THEN
  RAISE EXCEPTION 'MODEL_01 columns already exist; review migration history instead of replaying';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.tarvx_file_grants'::regclass AND conname='tarvx_file_grants_model_order_check' AND convalidated AND contype='c' AND pg_get_constraintdef(oid)='CHECK (((jsonb_typeof(model_order) = ''array''::text) AND ((jsonb_array_length(model_order) >= 1) AND (jsonb_array_length(model_order) <= 3))))') THEN
  RAISE EXCEPTION 'Unexpected grant recipient constraint; no changes applied';
 END IF;
END $preflight$;
ALTER TABLE public.users
 ADD COLUMN default_fallback_max_attempts smallint NOT NULL DEFAULT 3 CHECK(default_fallback_max_attempts IN (3,6)),
 ADD COLUMN model_routing_revision bigint NOT NULL DEFAULT 1 CHECK(model_routing_revision>0);
-- User separately authorized the precise 1..3 -> 1..6 recipient constraint.
-- Owner, expiry, one-use, prompt digest, project and file checks are unchanged.
ALTER TABLE public.tarvx_file_grants DROP CONSTRAINT tarvx_file_grants_model_order_check;
ALTER TABLE public.tarvx_file_grants ADD CONSTRAINT tarvx_file_grants_model_order_check
 CHECK(jsonb_typeof(model_order)='array' AND jsonb_array_length(model_order) BETWEEN 1 AND 6);
COMMIT;
