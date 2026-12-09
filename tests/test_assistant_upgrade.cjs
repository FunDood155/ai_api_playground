/* Upgrade real pre-assistant SQL in a disposable PGlite database. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const root=path.join(__dirname,'..');
(async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
   CREATE SCHEMA storage;
   CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   CREATE TABLE storage.objects(bucket_id text REFERENCES storage.buckets(id),name text);
   ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
   GRANT USAGE ON SCHEMA storage TO service_role,anon,authenticated;
   GRANT SELECT ON storage.buckets TO service_role;
  `);
  const complete=fs.readFileSync(path.join(root,'database_setup.sql'),'utf8');
  const legacy=complete.split('\n-- 20261209000100_assistant_foundation\n')[0]+'\nCOMMIT;';
  assert(!legacy.includes('CREATE TABLE public.tarvx_assistant_settings'));
  await db.exec(legacy);
  await db.exec("INSERT INTO public.users(id,username,password_hash) VALUES(1,'Synthetic 1','hash'),(2,'Synthetic 2','hash'); INSERT INTO public.conversations(id,user_id,title) VALUES(10,1,'Old chat'),(20,2,'Foreign'); SET ROLE service_role;");
  const rpc=async(name,uid,action,data)=>(await db.query('SELECT public.tarvx_'+name+'($1,$2,$3::jsonb) AS result',[uid,action,JSON.stringify(data)])).rows[0].result;
  const nonce='00000000-0000-4000-8000-000000000001';
  const saved=await rpc('workspace',1,'memory_save',{cid:10,title:'Legacy',content:'Old value',nonce});
  assert.ok(saved.ok);
  let oldRows=(await rpc('workspace',1,'memories',{cid:10})).entries;assert.equal(oldRows.length,1);
  await db.exec('RESET ROLE');
  for(const file of fs.readdirSync(path.join(root,'migrations')).filter(x=>/20261209000[123]00/.test(x)).sort()){
   const sql=fs.readFileSync(path.join(root,'migrations',file),'utf8');
   assert(complete.includes(sql.split('BEGIN;\n')[1].split('COMMIT;')[0]));
   await db.exec(sql);
  }
  await db.exec('SET ROLE service_role');
  oldRows=(await rpc('workspace',1,'memories',{cid:10})).entries;
  assert.equal(oldRows[0].category,'legacy');assert.equal(oldRows[0].content,'Old value');
  await rpc('workspace',1,'memory_save',{cid:10,id:oldRows[0].id,version:1,title:'Legacy',content:'Edited by old app'});
  assert.equal((await rpc('workspace',1,'memories',{cid:10})).entries[0].content,'Edited by old app');
  const newNonce='00000000-0000-4000-8000-000000000002';
  await rpc('assistant_memory',1,'save',{category:'preference',title:'Global',content:'Private global',operation_id:newNonce});
  assert.equal((await rpc('workspace',1,'snapshot',{cid:10})).entries.length,1);
  assert.equal((await rpc('assistant_memory',1,'list',{})).entries.length,1);
  assert.equal((await rpc('assistant_memory',2,'list',{})).entries.length,0);
  console.log('PASS historical full schema upgrade, fresh-core parity, prior RPCs, legacy data and no global scope expansion');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
