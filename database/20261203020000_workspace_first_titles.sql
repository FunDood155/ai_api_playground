-- Only newly pre-created workspace chats opt in. Existing titles have no
-- provenance, so the migration deliberately leaves their eligibility unset.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

ALTER TABLE public.conversations
    ADD COLUMN workspace_title_state text
    CHECK (workspace_title_state IN ('pending', 'fallback', 'attempted'));

-- A rename cancels eligibility even if it writes the exact same title.
CREATE FUNCTION public.tarvx_cancel_workspace_title()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
    IF NEW.workspace_title_state IS NOT DISTINCT FROM OLD.workspace_title_state THEN
        NEW.workspace_title_state := NULL;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.tarvx_cancel_workspace_title() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER tarvx_cancel_workspace_title
BEFORE UPDATE OF title ON public.conversations
FOR EACH ROW EXECUTE FUNCTION public.tarvx_cancel_workspace_title();

-- The server supplies the bounded title, but only the first stored completed
-- prompt in the owned conversation can transition it out of pending.
CREATE FUNCTION public.tarvx_workspace_first_title(
    p_user_id bigint, p_conversation_id bigint, p_message_id bigint, p_title text
) RETURNS boolean LANGUAGE sql SECURITY INVOKER
SET search_path = pg_catalog
AS $$
    WITH saved AS (
        UPDATE public.conversations AS c
        SET title = p_title, workspace_title_state = 'fallback'
        WHERE c.id = p_conversation_id AND c.user_id = p_user_id
          AND c.workspace_title_state = 'pending' AND c.title = 'New chat'
          AND char_length(p_title) BETWEEN 1 AND 60
          AND p_message_id = (
              SELECT m.id FROM public.messages AS m
              WHERE m.conversation_id = c.id AND m.role = 'user'
                AND m.status = 'completed'
              ORDER BY m.id LIMIT 1
          )
        RETURNING c.id
    )
    SELECT EXISTS (SELECT 1 FROM saved);
$$;
REVOKE EXECUTE ON FUNCTION public.tarvx_workspace_first_title(bigint,bigint,bigint,text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tarvx_workspace_first_title(bigint,bigint,bigint,text)
    TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
