-- Small-table transactional build. See docs/wp-03-database-hardening.md for
-- lock budget, preflight and the large-table alternative.
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
LOCK TABLE public.conversations, public.messages IN SHARE MODE;

DO $indexes$
DECLARE
    target record;
BEGIN
    FOR target IN
        SELECT * FROM (VALUES
            ('public.conversations'::regclass, 'user_id', 'tarvx_conversations_user_created_idx', 'user_id, created_at DESC'),
            ('public.messages'::regclass, 'conversation_id', 'tarvx_messages_conversation_id_idx', 'conversation_id, id')
        ) AS candidate(relation, leading_column, index_name, index_keys)
    LOOP
        -- Pending-message and receipt-only partial indexes do not cover all FK rows.
        IF EXISTS (
            SELECT 1 FROM pg_index i JOIN pg_class idx ON idx.oid = i.indexrelid
            JOIN pg_am am ON am.oid = idx.relam
            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
            WHERE i.indrelid = target.relation AND i.indisvalid AND i.indisready
              AND i.indislive AND i.indpred IS NULL AND am.amname = 'btree'
              AND a.attname = target.leading_column
        ) THEN
            CONTINUE;
        END IF;
        IF pg_relation_size(target.relation) > 8 * 1024 * 1024 THEN
            RAISE EXCEPTION 'WP-03 requires an independently reviewed concurrent index build for %', target.relation;
        END IF;
        EXECUTE format('CREATE INDEX %I ON %s (%s)',
                       target.index_name, target.relation, target.index_keys);
    END LOOP;
END
$indexes$;
COMMIT;
