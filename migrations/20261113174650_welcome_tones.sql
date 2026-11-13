-- Custom Feature 6. REVIEW and apply manually in the intended Supabase project.
-- NOT APPLIED by Work. No conversation/message rows or existing grants change.
BEGIN;
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS welcome_messages jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS response_tone text NOT NULL DEFAULT 'balanced';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.users'::regclass
                   AND conname = 'users_welcome_messages_shape') THEN
        ALTER TABLE public.users ADD CONSTRAINT users_welcome_messages_shape CHECK (
            CASE WHEN jsonb_typeof(welcome_messages) = 'array'
                 THEN jsonb_array_length(welcome_messages) <= 30 ELSE false END
        );
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.users'::regclass
                   AND conname = 'users_response_tone_choice') THEN
        ALTER TABLE public.users ADD CONSTRAINT users_response_tone_choice
            CHECK (response_tone IN ('balanced', 'friendly', 'professional', 'concise'));
    END IF;
END $$;
-- The authenticated Flask save path also validates every element, Unicode length,
-- trimmed duplicates and control characters. Only that trusted path writes preferences.
-- This migration adds no browser grants, policies or public RPCs.
COMMENT ON COLUMN public.users.welcome_messages IS
'Account welcome text only. Flask validates 0–30 unique trimmed strings, each 1–100 Unicode code points. Never provider instructions.';
COMMENT ON COLUMN public.users.response_tone IS
'Account-wide soft preference captured per generation. Existing saved answers remain unchanged.';
COMMIT;
