/* Run the actual migration against disposable embedded PostgreSQL. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');

async function main() {
    const db = new PGlite();
    try {
        await db.exec(`
            CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
            CREATE TABLE public.conversations(id bigint PRIMARY KEY, user_id bigint, title text);
            CREATE TABLE public.messages(id bigint PRIMARY KEY, conversation_id bigint, role text, status text);
            GRANT SELECT, INSERT, UPDATE ON public.conversations, public.messages TO service_role;
            INSERT INTO public.conversations VALUES (1, 1, 'New chat');
        `);
        await db.exec(fs.readFileSync(path.join(
            __dirname, '../database/20261203020000_workspace_first_titles.sql',
        ), 'utf8'));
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
            INSERT INTO public.conversations VALUES
                (2,1,'New chat','pending'), (3,1,'New chat','pending'), (4,2,'New chat','pending');
            INSERT INTO public.messages VALUES
                (100,1,'user','completed'), (200,2,'user','failed'), (201,2,'user','completed'),
                (202,2,'user','pending'), (203,2,'user','completed'), (300,3,'user','completed'),
                (400,4,'user','completed');
            UPDATE public.conversations SET title='New chat' WHERE id=3;
        `);
        assert.equal(await call(1, 1, 100), false, 'Legacy placeholder is ineligible');
        assert.equal(await call(1, 2, 200), false, 'Failed prompt is ineligible');
        assert.equal(await call(1, 2, 202), false, 'Pending prompt is ineligible');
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
        console.log('PASS workspace title migration, ownership, first completed prompt, rename and replay guards');
    } finally {
        await db.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
