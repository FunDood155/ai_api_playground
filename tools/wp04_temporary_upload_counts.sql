-- Read-only review. Returns bounded counts, never filenames or cleanup targets.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';

WITH buckets(bucket, key_pattern) AS (
    VALUES
        ('tarvx-voice-temp', '^[1-9][0-9]{0,18}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
        ('tarvx-workspaces', '^[1-9][0-9]{0,18}/_pending/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
)
SELECT b.bucket, least(matches.n, 1000) AS older_temporary_count,
       matches.n > 1000 AS count_capped
FROM buckets b
CROSS JOIN LATERAL (
    SELECT count(*) AS n
    FROM (
        SELECT 1
        FROM storage.objects o
        WHERE o.bucket_id = b.bucket AND o.name ~ b.key_pattern
          AND o.created_at < now() - interval '24 hours'
          AND coalesce(o.updated_at, o.created_at) < now() - interval '24 hours'
        LIMIT 1001
    ) candidates
) matches
ORDER BY b.bucket;
COMMIT;
