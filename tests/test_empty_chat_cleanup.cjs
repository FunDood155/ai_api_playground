/* Disposable PostgreSQL test. PGLITE_MODULE must point to an existing PGlite install.
 * Single-session classification/permissions/idempotence, not concurrent locking proof. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
(async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
   CREATE SCHEMA storage;
   CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   CREATE TABLE storage.objects(bucket_id text REFERENCES storage.buckets(id),name text);
   ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
   GRANT USAGE ON SCHEMA storage TO service_role,anon,authenticated;
   GRANT SELECT ON storage.buckets TO service_role;
  `);
  const root=path.resolve(__dirname,'..');
  const setup=fs.readFileSync(path.join(root,'database_setup.sql'),'utf8');
  await db.exec(setup);
  await db.exec(`
   INSERT INTO public.users(id,username,password_hash) VALUES (1,'Synthetic one','hash'),(2,'Synthetic two','hash');
   INSERT INTO public.conversations(id,user_id,title,created_at) VALUES
    (10,1,'Abandoned',now()-interval '3 days'),(11,1,'Recent',now()),
    (12,1,'Has prompt',now()-interval '3 days'),(13,2,'Other owner',now()-interval '3 days'),
    (14,1,'New chat',now()-interval '3 days'),(15,1,'Renamed later',now()-interval '3 days'),
    (16,1,'Has receipt',now()-interval '3 days');
   INSERT INTO public.messages(conversation_id,role,content,status) VALUES (12,'user','Synthetic','pending');
   UPDATE public.conversations SET title='Intentional rename' WHERE id=15;
   UPDATE public.conversations SET new_chat_request_id='11111111-1111-4111-8111-111111111111' WHERE id=16;
  `);
  const ids=async sql=>(await db.query(sql)).rows.map(r=>Number(r.conversation_id??r.id));
  await db.exec('SET ROLE service_role');
  assert.deepEqual(await ids('SELECT * FROM public.tarvx_abandoned_empty_chat_ids(1) ORDER BY 1'),[10]);
  assert.deepEqual(await ids('SELECT * FROM public.tarvx_abandoned_empty_chat_ids(2)'),[13]);
  await assert.rejects(()=>db.exec('SELECT public.tarvx_cleanup_abandoned_empty_chats()'),/permission denied/);
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(()=>db.exec('SELECT * FROM public.tarvx_abandoned_empty_chat_ids(1)'),/permission denied/);
  await db.exec('RESET ROLE');
  assert.equal(Number((await db.query('SELECT public.tarvx_cleanup_abandoned_empty_chats() n')).rows[0].n),2);
  assert.equal(Number((await db.query('SELECT public.tarvx_cleanup_abandoned_empty_chats() n')).rows[0].n),0);
  assert.deepEqual(await ids('SELECT id FROM public.conversations ORDER BY id'),[11,12,14,15,16]);
  // Reapply migration idempotently, including trigger and grants.
  await db.exec(fs.readFileSync(path.join(root,'migrations/20261211000100_abandoned_empty_conversations.sql'),'utf8'));
  console.log('PASS owner classification, recent/pending/intentional/receipt protection, ACLs and idempotent cleanup');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
