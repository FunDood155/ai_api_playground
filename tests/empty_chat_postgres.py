"""Two-session concurrency rehearsal in a newly spawned local PostgreSQL only.
Run with the same pgserver/psycopg environment as assistant_postgres.py.
Never accepts an external database URL.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import secrets
import socket
import subprocess
import time

import psycopg

ROOT = Path(__file__).resolve().parents[1]


def run(uri):
    with psycopg.connect(uri, autocommit=True) as db, psycopg.connect(uri) as writer:
        db.execute("""
            CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
            CREATE SCHEMA storage;
            CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
            CREATE TABLE storage.objects(bucket_id text REFERENCES storage.buckets(id),name text);
            ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
            GRANT USAGE ON SCHEMA storage TO service_role,anon,authenticated;
            GRANT SELECT ON storage.buckets TO service_role;
        """)
        setup = (ROOT / "database_setup.sql").read_text()
        marker = "-- 20261211000100_abandoned_empty_conversations"
        assert setup.count(marker) == 1
        db.execute(setup.split(marker, 1)[0] + "\nCOMMIT;")
        migration = (ROOT / "migrations/20261211000100_abandoned_empty_conversations.sql").read_text()
        db.execute(migration)
        db.execute(migration)  # Verify installation is idempotent.
        db.execute("""
            INSERT INTO public.users(id,username,password_hash) VALUES(1,'Synthetic owner','offline');
            INSERT INTO public.conversations(id,user_id,title,created_at) VALUES
                (10,1,'Old chat with concurrent message',now()-interval '3 days'),
                (20,1,'Old chat with concurrent FK insert',now()-interval '3 days'),
                (30,1,'Abandoned',now()-interval '3 days');
        """)
        # Writer wins the existing advisory chat lock, inserts a pending message,
        # and holds its transaction open. Sweeper must skip it without waiting.
        writer.execute("INSERT INTO public.messages(conversation_id,role,content,status) VALUES(10,'user','Synthetic','pending')")
        db.execute("SET statement_timeout='3s'")
        assert db.execute("SELECT public.tarvx_cleanup_abandoned_empty_chats()").fetchone()[0] == 2
        writer.commit()
        assert db.execute("SELECT count(*) FROM public.messages WHERE conversation_id=10").fetchone()[0] == 1
        assert db.execute("SELECT public.tarvx_cleanup_abandoned_empty_chats()").fetchone()[0] == 0
        # A non-user insertion also holds a foreign-key key-share lock. No
        # cascade may delete that row when the cleanup takes FOR UPDATE NOWAIT.
        db.execute("INSERT INTO public.conversations(id,user_id,title,created_at) VALUES(40,1,'FK test',now()-interval '3 days')")
        writer.execute("INSERT INTO public.messages(conversation_id,role,content) VALUES(40,'ai','Synthetic')")
        assert db.execute("SELECT public.tarvx_cleanup_abandoned_empty_chats()").fetchone()[0] == 0
        writer.commit()
        assert db.execute("SELECT count(*) FROM public.messages WHERE conversation_id=40").fetchone()[0] == 1
        print("PASS two-session advisory lock and foreign-key writer protection; idempotent cleanup")


if __name__ == "__main__":
    if os.environ.get("TARVX_TEST_PG_BIN"):
        binaries = Path(os.environ["TARVX_TEST_PG_BIN"])
    else:
        import pgserver
        binaries = Path(pgserver.__file__).with_name("pginstall") / "bin"
    with TemporaryDirectory(prefix="tarvx-cleanup-pg-") as tmp:
        root = Path(tmp)
        password = secrets.token_urlsafe(24)
        pwfile = root / "password"
        pwfile.write_text(password + "\n")
        data = root / "data"
        subprocess.run([binaries / "initdb", "-D", data, "-U", "cleanup_fixture", "-A", "scram-sha-256", "--pwfile", pwfile], check=True, stdout=subprocess.DEVNULL)
        pwfile.unlink()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        uri = f"host=127.0.0.1 port={port} user=cleanup_fixture password={password} dbname=postgres"
        with (root / "postgres.log").open("w") as log:
            proc = subprocess.Popen([binaries / "postgres", "-D", data, "-h", "127.0.0.1", "-p", str(port), "-c", "unix_socket_directories="], stdout=log, stderr=log)
            try:
                for _ in range(50):
                    try:
                        with psycopg.connect(uri, connect_timeout=1):
                            break
                    except psycopg.OperationalError:
                        time.sleep(.1)
                else:
                    raise RuntimeError("Disposable database did not start")
                run(uri)
            finally:
                proc.terminate()
                proc.wait(timeout=10)
