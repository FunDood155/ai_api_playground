-- REVIEW FIRST. Run manually in Supabase SQL Editor before testing this branch.
-- This migration is additive and leaves complete_ai_prompt() unchanged.
-- Existing conversations keep their preferred model and gain automatic fallback.
-- Historic AI messages have NULL model attribution (unknown), not invented labels.

ALTER TABLE public.conversations
    ADD COLUMN IF NOT EXISTS fallback_mode text NOT NULL DEFAULT 'auto';

ALTER TABLE public.conversations
    ADD COLUMN IF NOT EXISTS fallback_models jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.messages
    ADD COLUMN IF NOT EXISTS ai_model_id text;

ALTER TABLE public.messages
    ADD COLUMN IF NOT EXISTS ai_preferred_model_id text;

ALTER TABLE public.messages
    ADD COLUMN IF NOT EXISTS ai_model_version text;

ALTER TABLE public.messages
    ADD COLUMN IF NOT EXISTS ai_model_attempts jsonb;

ALTER TABLE public.messages
    ADD COLUMN IF NOT EXISTS ai_model_usage jsonb;

-- The old RPC is retained so the existing main branch can keep working.
-- The new RPC inserts the AI reply AND actual model metadata atomically.
-- It has the same pending-prompt guard as the current complete_ai_prompt RPC.
CREATE OR REPLACE FUNCTION public.complete_ai_prompt_with_model(
    p_message_id bigint,
    p_conversation_id bigint,
    p_reply text,
    p_model_id text,
    p_preferred_model_id text,
    p_model_version text,
    p_model_attempts jsonb,
    p_model_usage jsonb
)
RETURNS boolean
LANGUAGE plpgsql
AS $function$
BEGIN
    UPDATE public.messages
    SET status = 'completed'
    WHERE id = p_message_id
      AND conversation_id = p_conversation_id
      AND role = 'user'
      AND status = 'pending';

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    INSERT INTO public.messages (
        conversation_id,
        role,
        content,
        ai_model_id,
        ai_preferred_model_id,
        ai_model_version,
        ai_model_attempts,
        ai_model_usage
    )
    VALUES (
        p_conversation_id,
        'ai',
        p_reply,
        p_model_id,
        p_preferred_model_id,
        p_model_version,
        p_model_attempts,
        p_model_usage
    );

    RETURN TRUE;
END;
$function$;

COMMENT ON COLUMN public.conversations.fallback_mode IS
'auto, custom, or off; preferred model is always attempted first.';

COMMENT ON COLUMN public.conversations.fallback_models IS
'Custom ordered backup model IDs (maximum two).';

COMMENT ON COLUMN public.messages.ai_model_id IS
'Requested model endpoint that successfully generated this AI message.';

COMMENT ON COLUMN public.messages.ai_model_version IS
'Actual model version reported by the Gemini API, if supplied.';

COMMENT ON COLUMN public.messages.ai_model_attempts IS
'Attempted model IDs, outcomes, HTTP error codes, elapsed milliseconds.';

COMMENT ON COLUMN public.messages.ai_model_usage IS
'Token usage metadata returned by Gemini, when present.';
