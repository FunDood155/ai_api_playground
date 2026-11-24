-- REVIEW and apply manually. Work has NOT APPLIED this migration.
-- Existing accounts remain NULL/exempt. Only registrations after activation
-- receive pending via the database default; registration code need not name an
-- optional column, so missing schema cannot break account creation.
BEGIN;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS tour_status text;
-- Set the default separately, after adding the nullable column WITHOUT a default.
-- Do not backfill historical accounts, including accounts with no conversations.
ALTER TABLE public.users ALTER COLUMN tour_status SET DEFAULT 'pending';
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.users'::regclass
                   AND conname = 'users_tour_status_choice') THEN
        ALTER TABLE public.users ADD CONSTRAINT users_tour_status_choice
            CHECK (tour_status IS NULL OR tour_status IN ('pending', 'started', 'skipped', 'completed'));
    END IF;
END $$;
COMMENT ON COLUMN public.users.tour_status IS
'NULL historical/exempt. New accounts default pending after activation. Start consumes the invitation. Terminal states never auto-reset for new content.';
COMMIT;
