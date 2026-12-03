/* Exercise fresh-install PostgreSQL permissions and first-title behavior. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const modulePath = process.env.PGLITE_MODULE || '@electric-sql/pglite';
const {PGlite} = require(modulePath);

async function main() {
    const db = new PGlite();
    try {
        // Storage creates these roles and tables before user SQL runs on Supabase.
        // Grant the broad default browser permissions first to test the restrictions.
        await db.exec(`
            CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
            ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
            ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
            ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
            CREATE SCHEMA storage;
            CREATE TABLE storage.buckets (
                id text PRIMARY KEY, name text NOT NULL, public boolean,
                file_size_limit bigint, allowed_mime_types text[]
            );
            CREATE TABLE storage.objects (bucket_id text REFERENCES storage.buckets(id), name text);
            ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
            GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
            GRANT SELECT ON storage.buckets TO service_role;
            GRANT SELECT, INSERT ON storage.objects TO anon, authenticated, service_role;
            CREATE POLICY simulated_permissive_storage_policy ON storage.objects
                FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
        `);
        await db.exec(fs.readFileSync(path.join(__dirname, '../database_setup.sql'), 'utf8'));

        const browserPrivileges = await db.query(`
            SELECT role, object FROM (
              SELECT r.role, c.relname AS object FROM pg_class c
              CROSS JOIN (VALUES ('anon'), ('authenticated')) r(role)
              WHERE c.relnamespace='public'::regnamespace AND (
                (c.relkind IN ('r','v') AND has_table_privilege(r.role,c.oid,'SELECT,INSERT,UPDATE,DELETE'))
                OR (c.relkind='S' AND has_sequence_privilege(r.role,c.oid,'SELECT,USAGE,UPDATE'))
              )
              UNION ALL
              SELECT r.role, p.proname FROM pg_proc p
              CROSS JOIN (VALUES ('anon'), ('authenticated')) r(role)
              WHERE p.pronamespace='public'::regnamespace AND has_function_privilege(r.role,p.oid,'EXECUTE')
            ) exposed;
        `);
        assert.deepEqual(browserPrivileges.rows, []);
        const buckets = (await db.query('SELECT id, public, file_size_limit FROM storage.buckets ORDER BY id')).rows;
        assert.deepEqual(buckets.map(x=>[x.id,x.public,Number(x.file_size_limit)]),
            [['tarvx-voice-temp',false,8388608],['tarvx-workspaces',false,5242880]]);
        await db.exec(`
            INSERT INTO storage.buckets VALUES ('unrelated','unrelated',false,NULL,NULL);
            INSERT INTO storage.objects VALUES
                ('tarvx-voice-temp','private'),('tarvx-workspaces','private'),('unrelated','public fixture');
        `);
        for (const role of ['anon','authenticated']) {
            await db.exec('SET ROLE ' + role);
            assert.deepEqual((await db.query('SELECT bucket_id FROM storage.objects')).rows,
                [{bucket_id:'unrelated'}]);
            await assert.rejects(()=>db.exec("INSERT INTO storage.objects VALUES ('tarvx-workspaces','denied')"),
                /row-level security/);
            await db.exec('RESET ROLE');
        }
        await db.exec(`
            SET ROLE service_role;
            INSERT INTO public.users (id,username,password_hash) VALUES (1,'fixture-one','offline'), (2,'fixture-two','offline');
            INSERT INTO public.conversations (id,user_id,title) VALUES (1, 1, 'New chat');
            RESET ROLE;
        `);
        const readValue = async sql => (await db.query(sql)).rows[0].result;
        await db.exec('SET ROLE service_role');
        assert.deepEqual(await readValue("SELECT public.tarvx_workspace_status() AS result"),
            {version:1,role:'service_role',browser_denied:true});
        const scope = await readValue("SELECT public.tarvx_workspace(1,'overview','{}') AS result");
        assert.deepEqual(scope.projects, []);
        assert.equal(scope.chats.length, 1);
        assert.equal((await readValue("SELECT public.tarvx_project_delete_status() AS result")).ready, false);
        for (let i=0;i<5;i++) {
            assert.equal((await readValue("SELECT public.tarvx_auth_admit('login',repeat('a',64),repeat('b',64)) AS result")).allowed, true);
        }
        assert.equal((await readValue("SELECT public.tarvx_auth_admit('login',repeat('a',64),repeat('b',64)) AS result")).allowed, false);
        await db.exec('RESET ROLE');
        const call = async (uid, cid, mid) => (await db.query(
            "SELECT public.tarvx_workspace_first_title($1,$2,$3,'First successful prompt') AS saved",
            [uid, cid, mid],
        )).rows[0].saved;
        for (const role of ['anon', 'authenticated']) {
            await db.exec('SET ROLE ' + role);
            await assert.rejects(() => call(1, 1, 100), /permission denied/);
            await db.exec('RESET ROLE');
        }
        await db.exec(`
            SET ROLE service_role;
            INSERT INTO public.conversations (id,user_id,title,workspace_title_state) VALUES
                (2,1,'New chat','pending'), (3,1,'New chat','pending'), (4,2,'New chat','pending');
            INSERT INTO public.messages (id,conversation_id,role,status,content) VALUES
                (100,1,'user','completed','Offline prompt'), (200,2,'user','failed','Offline prompt'), (201,2,'user','completed','Offline prompt'),
                (203,2,'user','completed','Offline prompt'), (300,3,'user','completed','Offline prompt'),
                (400,4,'user','completed','Offline prompt'), (204,2,'user','pending','Offline prompt');
            UPDATE public.conversations SET title='New chat' WHERE id=3;
        `);
        assert.equal(await call(1, 1, 100), false, 'Legacy placeholder is ineligible');
        assert.equal(await call(1, 2, 200), false, 'Failed prompt is ineligible');
        assert.equal(await call(1, 2, 204), false, 'Pending prompt is ineligible');
        assert.equal(await call(1, 2, 203), false, 'Later completed prompt is ineligible');
        assert.equal(await call(1, 3, 300), false, 'Explicit same-title rename cancels eligibility');
        assert.equal(await call(1, 4, 400), false, 'Other-owner prompt is ineligible');
        assert.equal(await call(1, 2, 201), true);
        assert.equal(await call(1, 2, 201), false, 'Fallback is one-time');
        const read = async () => (await db.query(
            'SELECT title, workspace_title_state FROM public.conversations WHERE id=2',
        )).rows[0];
        assert.deepEqual(await read(), {title:'First successful prompt', workspace_title_state:'fallback'});
        const claim = () => db.query(`UPDATE public.conversations SET workspace_title_state='attempted'
            WHERE id=2 AND workspace_title_state='fallback' RETURNING id`);
        assert.equal((await claim()).rows.length, 1);
        assert.equal((await claim()).rows.length, 0);
        await db.exec("UPDATE public.conversations SET title='First successful prompt' WHERE id=2");
        const stale = await db.query(`UPDATE public.conversations SET title='Late AI title', workspace_title_state=NULL
            WHERE id=2 AND workspace_title_state='attempted' RETURNING id`);
        assert.equal(stale.rows.length, 0);
        assert.deepEqual(await read(), {title:'First successful prompt', workspace_title_state:null});
        console.log('PASS fresh setup, role permissions, private buckets, ownership, first completed prompt, rename and replay guards');
    } finally {
        await db.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
