-- Additive sidebar metadata. Review and run manually in Supabase SQL Editor.
-- Existing conversations remain in Recent; no messages or ownership are changed.
ALTER TABLE public.conversations
    ADD COLUMN IF NOT EXISTS is_pinned boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
