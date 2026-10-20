-- Dashboard V1 account customization (ADDITIVE).
-- REVIEW and run manually in Supabase SQL Editor before using Profile saves.
-- Historical account creation timestamps cannot be reconstructed.
-- Existing users therefore keep NULL created_at unless already recorded.

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS created_at timestamptz;
ALTER TABLE public.users ALTER COLUMN created_at SET DEFAULT now();

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS display_name text;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS avatar_preset text NOT NULL DEFAULT 'initial';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS avatar_image text;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS default_model_id text NOT NULL DEFAULT 'gemini-3.6-flash';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS default_fallback_mode text NOT NULL DEFAULT 'auto';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS default_fallback_models jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS appearance text NOT NULL DEFAULT 'dark';

COMMENT ON COLUMN public.users.avatar_image IS
'Optional resized JPEG data URI generated server-side; never original file, no EXIF.';
COMMENT ON COLUMN public.users.default_model_id IS
'Default for future conversations; does not change existing chats.';
COMMENT ON COLUMN public.users.created_at IS
'Nullable for historic accounts; defaults to now() for new registrations.';
