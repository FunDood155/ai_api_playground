/* Disposable embedded PostgreSQL only. No URLs, credentials or live DB access.
 * PGLITE_MODULE points to an externally installed @electric-sql/pglite module.
 * This does NOT establish two-session lock/concurrency behavior on live Supabase.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
(async () => {
  const db = new PGlite();
  let checks = 0;
  const check = value => {assert.ok(value); checks++;};
  const rows = async sql => (await db.query(sql)).rows;
  const migration = fs.readdirSync(path.join(__dirname,'../migrations')).find(n => n.endsWith('_prepare_owner_checked_completion.sql'));
  const sql = fs.readFileSync(path.join(__dirname,'../migrations',migration),'utf8');
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE ROLE backend_test BYPASSRLS;
    CREATE TABLE public.users(id bigserial PRIMARY KEY, username text UNIQUE);
    CREATE TABLE public.conversations(id bigserial PRIMARY KEY, user_id bigint REFERENCES public.users(id) ON DELETE CASCADE);
    CREATE TABLE public.messages(id bigserial PRIMARY KEY, conversation_id bigint REFERENCES public.conversations(id) ON DELETE CASCADE,
      role text, status text, content text, ai_model_id text, ai_preferred_model_id text, ai_model_version text, ai_model_attempts jsonb, ai_model_usage jsonb);
    ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
    GRANT ALL ON public.users,public.conversations,public.messages TO anon,authenticated,service_role,backend_test;
    GRANT ALL ON SEQUENCE public.users_id_seq,public.conversations_id_seq,public.messages_id_seq TO anon,authenticated,service_role,backend_test;
    CREATE FUNCTION public.complete_ai_prompt(bigint,bigint,text) RETURNS boolean LANGUAGE sql AS 'SELECT false';
    CREATE FUNCTION public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb) RETURNS boolean LANGUAGE sql AS 'SELECT false';
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon,authenticated,service_role,backend_test;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
    INSERT INTO public.users(id,username) VALUES(1,'Fake A'),(2,'Fake B');
    INSERT INTO public.conversations(id,user_id) VALUES(10,1),(20,2);
    INSERT INTO public.messages(id,conversation_id,role,status,content) VALUES
      (100,10,'user','pending','A'),(101,10,'user','failed','failed'),
      (102,10,'ai',null,'legacy'),(103,10,'user','pending','other'),(200,20,'user','pending','B');
  `);
  try {await db.exec(sql); assert.fail('unverified migration should abort');}
  catch (e) {check(e.message.includes('independently verify')); await db.exec('ROLLBACK');}
  check((await rows("SELECT to_regprocedure('public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)') IS NULL AS absent"))[0].absent);
  for (const [role,reviewed] of [['anon','true'],['missing_role','true'],['backend_test','false']]) {
    await db.exec(`SET ai_playground.verified_backend_role='${role}'; SET ai_playground.callers_reviewed='${reviewed}';`);
    await assert.rejects(() => db.exec(sql), /Blocked:/); checks++;
    await db.exec('ROLLBACK');
  }
  await db.exec("SET ai_playground.verified_backend_role='backend_test'; SET ai_playground.callers_reviewed='true';");
  await db.exec(sql);
  check((await rows("SELECT has_function_privilege('backend_test','public.complete_ai_prompt_with_model(bigint,bigint,text,text,text,text,jsonb,jsonb)','EXECUTE') AS allowed"))[0].allowed);
  const sig = 'public.complete_ai_prompt_with_model_v2(bigint,bigint,bigint,text,text,text,text,jsonb,jsonb)';
  const attrs = (await db.query('SELECT prosecdef,proconfig FROM pg_proc WHERE oid=$1::regprocedure',[sig])).rows[0];
  check(!attrs.prosecdef && attrs.proconfig.includes('search_path=pg_catalog, pg_temp'));
  for (const role of ['anon','authenticated','service_role']) {
    check(!(await db.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') AS allowed',[role,sig])).rows[0].allowed);
    if (role !== 'service_role') {
      for (const table of ['users','conversations','messages']) {
        check(!(await db.query('SELECT has_table_privilege($1,$2,\'SELECT\') AS allowed',[role,'public.'+table])).rows[0].allowed);
        check(!(await db.query('SELECT has_sequence_privilege($1,$2,\'USAGE\') AS allowed',[role,'public.'+table+'_id_seq'])).rows[0].allowed);
      }
      check(!(await db.query("SELECT has_function_privilege($1,'public.complete_ai_prompt(bigint,bigint,text)','EXECUTE') AS allowed",[role])).rows[0].allowed);
    }
  }
  const call = async (owner,message,conversation) => (await db.query("SELECT public.complete_ai_prompt_with_model_v2($1,$2,$3,'reply','actual','preferred','version','[{\"result\":\"success\"}]'::jsonb,'{\"tokens\":1}'::jsonb) AS ok",[owner,message,conversation])).rows[0].ok;
  for (const role of ['anon','authenticated']) {
    await db.exec('RESET ROLE; SET ROLE '+role);
    await assert.rejects(() => call(1,100,10), /permission denied/); checks++;
    await assert.rejects(() => db.query('SELECT * FROM public.users'), /permission denied/); checks++;
  }
  await db.exec('RESET ROLE; SET ROLE backend_test');
  for (const args of [[2,100,10],[1,200,10],[1,100,20],[1,100,999],[1,101,10],[1,102,10]]) check(!await call(...args));
  check(await call(1,100,10));
  check(!await call(1,100,10));
  const result = (await rows("SELECT * FROM public.messages WHERE role='ai' AND content='reply'"))[0];
  check(result.conversation_id === 10 && result.ai_model_id === 'actual' && result.ai_preferred_model_id === 'preferred' && result.ai_model_usage.tokens === 1);
  check((await rows('SELECT status FROM public.messages WHERE id=200'))[0].status === 'pending');
  // Both serial orderings around ownership changes/deletion are checked. This is
  // not a multi-session race test; FOR UPDATE is the primitive requiring live verification.
  await db.exec('UPDATE public.conversations SET user_id=2 WHERE id=10');
  check(!await call(1,103,10)); check(await call(2,103,10));
  await db.exec('DELETE FROM public.conversations WHERE id=10');
  check(!await call(2,103,10));
  check((await rows('SELECT count(*)::int AS n FROM public.messages WHERE conversation_id=10'))[0].n === 0);
  // Transaction rollback if reply insertion fails must undo the pending transition.
  await db.exec('RESET ROLE; ALTER TABLE public.messages ADD CONSTRAINT reject_test_reply CHECK(content IS DISTINCT FROM \'reply\'); SET ROLE backend_test');
  await assert.rejects(() => call(2,200,20), /reject_test_reply/); checks++;
  check((await rows('SELECT status FROM public.messages WHERE id=200'))[0].status === 'pending');
  await db.close();
  console.log(JSON.stringify({checks, engine:'disposable PGlite PostgreSQL', multiSessionConcurrency:false}));
})().catch(error => {console.error(error);process.exit(1)});
