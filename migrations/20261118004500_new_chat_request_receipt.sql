-- UI_09: REVIEW ONLY / UNAPPLIED. Apply once as one transaction after approval.
-- No permission changes, backfill, deletion, foreign-key cascade or runtime execution.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.conversations
    ADD COLUMN new_chat_request_id uuid,
    ADD COLUMN new_chat_request_prompt_id bigint,
    ADD CONSTRAINT tarvx_new_chat_request_prompt_check CHECK (
        new_chat_request_prompt_id IS NULL OR
        (new_chat_request_id IS NOT NULL AND new_chat_request_prompt_id > 0)
    );
CREATE UNIQUE INDEX tarvx_new_chat_request_owner_unique
    ON public.conversations (user_id, new_chat_request_id)
    WHERE new_chat_request_id IS NOT NULL;
COMMIT;
