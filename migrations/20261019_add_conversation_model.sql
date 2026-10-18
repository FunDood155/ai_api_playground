-- Run this once in the Supabase SQL Editor before testing model selection.
-- Existing conversations keep the model currently used by the app.
-- This changes no messages and does not change any conversation titles.
ALTER TABLE public.conversations
ADD COLUMN IF NOT EXISTS model_id text NOT NULL DEFAULT 'gemini-3.6-flash';

COMMENT ON COLUMN public.conversations.model_id IS
'Gemini model selected for new requests in this conversation';
