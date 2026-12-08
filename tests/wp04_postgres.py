"""Verify the temporary-object dry run against disposable Storage metadata."""
from pathlib import Path
from uuid import uuid4

from wp03_postgres import disposable_postgres


QUERY = Path(__file__).resolve().parent / 'fixtures/historical_schema/wp04_temporary_upload_counts.sql'


def run(connect):
    with connect() as db:
        db.execute("""
          CREATE SCHEMA storage;
          CREATE TABLE storage.objects(bucket_id text, name text, created_at timestamptz, updated_at timestamptz);
        """)
        voice = 'tarvx-voice-temp'
        workspace = 'tarvx-workspaces'
        rows = [
            (voice, f'1/{uuid4()}', '48 hours', None),
            (voice, f'1/{uuid4()}', '48 hours', '5 minutes'),
            (voice, f'1/{uuid4()}', '2 hours', None),
            (voice, '1/not-a-uuid', '48 hours', None),
            ('foreign-bucket', f'1/{uuid4()}', '48 hours', None),
            (workspace, f'2/_pending/{uuid4()}', '48 hours', '26 hours'),
            (workspace, f'2/_pending/{uuid4()}', '23 hours', None),
            (workspace, f'2/_common/{uuid4()}', '48 hours', None),
            (workspace, f'2/{uuid4()}/{uuid4()}', '48 hours', None),
        ]
        with db.cursor() as cursor:
            cursor.executemany("INSERT INTO storage.objects VALUES (%s,%s,now()-%s::interval,now()-%s::interval)", rows)
        db.execute("""
            INSERT INTO storage.objects
            SELECT 'tarvx-voice-temp', '1/' || gen_random_uuid(), now() - interval '2 days', NULL
            FROM generate_series(1,1000)
        """)
        before = db.execute("SELECT * FROM storage.objects ORDER BY bucket_id,name").fetchall()
        db.execute("SET default_transaction_read_only=on")
        for _ in range(2):
            cursor = db.execute(QUERY.read_text())
            while cursor.description is None and cursor.nextset():
                pass
            assert cursor.fetchall() == [(voice, 1000, True), (workspace, 1, False)]
        assert db.execute("SELECT * FROM storage.objects ORDER BY bucket_id,name").fetchall() == before
        print('WP-04 temporary upload dry run passed with bounded, repeatable counts and zero row changes.')


if __name__ == '__main__':
    with disposable_postgres() as connect:
        run(connect)
