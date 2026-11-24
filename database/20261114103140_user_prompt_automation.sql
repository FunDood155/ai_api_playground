-- Feature 8: REVIEW and apply manually in the intended Supabase project.
-- NOT EXECUTED by Work. Configuration only, never browser execution state.
BEGIN;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS prompt_tools jsonb NOT NULL
    DEFAULT '{"quick_prompts":[],"auto_repeat":{"prompt":"","count":1,"retry_once":false}}'::jsonb;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.conversations'::regclass
                   AND conname='conversations_prompt_tools_shape') THEN
        ALTER TABLE public.conversations ADD CONSTRAINT conversations_prompt_tools_shape CHECK (
            CASE WHEN jsonb_typeof(prompt_tools)='object'
                      AND jsonb_typeof(prompt_tools->'quick_prompts')='array'
                      AND jsonb_typeof(prompt_tools->'auto_repeat')='object'
                 THEN jsonb_array_length(prompt_tools->'quick_prompts') <= 5
                      AND jsonb_typeof(prompt_tools->'auto_repeat'->'prompt')='string'
                      AND jsonb_typeof(prompt_tools->'auto_repeat'->'retry_once')='boolean'
                      AND (prompt_tools->'auto_repeat'->'count') IN
                          ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb,'5'::jsonb,
                           '6'::jsonb,'7'::jsonb,'8'::jsonb,'9'::jsonb,'10'::jsonb,
                           '11'::jsonb,'12'::jsonb,'13'::jsonb,'14'::jsonb,'15'::jsonb)
                 ELSE false END IS TRUE
        );
    END IF;
END $$;
-- No grants, policies, RPCs, triggers or security-definer functions are added.
-- Existing conversation RLS/grants remain intact. Flask uses integer user IDs,
-- not Supabase Auth JWTs. SELECT/UPDATE filter id AND user_id server-side.
-- No privileged key is exposed to browsers. Flask additionally validates exact
-- keys, every label/message, UTF-16 sizes, control characters and count/type.
COMMENT ON COLUMN public.conversations.prompt_tools IS
'Owner-scoped Tools configuration: five Quick Prompts and one Auto Repeat prompt/count/retry preference. No execution/resume state.';
COMMIT;
