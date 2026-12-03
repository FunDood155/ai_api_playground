-- Review and apply manually. Existing accounts default to Auto.
BEGIN;

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS voice_transcription_mode text NOT NULL DEFAULT 'auto';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.users'::regclass
          AND conname = 'users_voice_transcription_mode_check'
    ) THEN
        ALTER TABLE public.users
            ADD CONSTRAINT users_voice_transcription_mode_check
            CHECK (voice_transcription_mode IN ('auto', 'fast', 'accuracy'));
    END IF;
END $$;

COMMENT ON COLUMN public.users.voice_transcription_mode IS
    'Account transcription preference: auto and fast use Whisper V3 Turbo; accuracy uses Whisper V3.';

COMMIT;
