-- Review and apply manually. Existing conversation settings are untouched.
BEGIN;

CREATE TABLE public.tarvx_global_prompt_tools (
    user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    prompt_tools jsonb NOT NULL
        DEFAULT '{"quick_prompts":[],"auto_repeat":{"prompt":"","count":1,"retry_once":false}}'::jsonb,
    CONSTRAINT tarvx_global_prompt_tools_shape CHECK (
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
    )
);

ALTER TABLE public.tarvx_global_prompt_tools ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tarvx_global_prompt_tools FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.tarvx_global_prompt_tools TO service_role;

COMMENT ON TABLE public.tarvx_global_prompt_tools IS
'Account-owned reusable prompt configuration. No execution, scheduling or resume state.';
COMMIT;
