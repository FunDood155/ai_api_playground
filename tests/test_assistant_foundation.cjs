'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261209000100_assistant_foundation.sql'),'utf8');
const reviews=fs.readFileSync(path.join(__dirname,'../migrations/20261209000200_assistant_task_reviews.sql'),'utf8');
(async()=>{
 const db=new PGlite();
 try{
 await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE TABLE public.users(id bigint PRIMARY KEY); INSERT INTO public.users VALUES(1),(2); GRANT SELECT ON public.users TO service_role;");
 await db.exec(migration);
 await db.exec("CREATE TABLE public.tarvx_memories(id uuid PRIMARY KEY,user_id bigint,version integer); CREATE TABLE public.conversations(id bigint PRIMARY KEY,user_id bigint); CREATE TABLE public.messages(id bigint PRIMARY KEY,conversation_id bigint,role text,status text,content text); CREATE VIEW public.tarvx_effective_messages AS SELECT * FROM public.messages; CREATE FUNCTION public.tarvx_regen_lock(text,bigint) RETURNS void LANGUAGE sql AS 'SELECT pg_advisory_xact_lock($2)'; INSERT INTO public.conversations VALUES(10,1),(20,2); INSERT INTO public.messages VALUES(100,10,'user','pending','Create task named QA'),(200,20,'user','pending','Create task named B'),(101,10,'user','pending','Create task named R'); GRANT SELECT ON public.tarvx_memories TO service_role; GRANT SELECT,UPDATE ON public.messages TO service_role; GRANT SELECT ON public.conversations,public.tarvx_effective_messages TO service_role;");
 await db.exec(reviews);
 const run=async(uid,action,data={})=>(await db.query('SELECT public.tarvx_assistant($1,$2,$3::jsonb) AS result',[uid,action,JSON.stringify(data)])).rows[0].result;
 for(const role of ['anon','authenticated']){
  await db.exec('SET ROLE '+role);
  await assert.rejects(()=>run(1,'tasks'),/permission denied/i);
  await assert.rejects(()=>db.query('SELECT * FROM public.tarvx_tasks'),/permission denied/i);
  await db.exec('RESET ROLE');
 }
 await db.exec('SET ROLE service_role');
 const a=await run(1,'settings');
 assert.equal(a.revision,0);assert.equal(a.permission_mode,'approval');assert.equal(a.agent_enabled,false);
 const one='00000000-0000-4000-8000-000000000001',two='00000000-0000-4000-8000-000000000002',three='00000000-0000-4000-8000-000000000003',four='00000000-0000-4000-8000-000000000004',five='00000000-0000-4000-8000-000000000005';
 const data={id:one,operation_id:one,title:'QA Task',description:'Test',status:'todo',priority:'high',due_date:'2026-12-31'};
 const first=await run(1,'task_create',data);assert.equal(first.task.id,one);assert.equal(first.task.revision,1);
 assert.deepEqual(await run(1,'task_create',data),first);
 await assert.rejects(()=>run(1,'task_create',{...data,title:'different'}),/assistant_operation_conflict/);
 assert.deepEqual((await run(2,'tasks')).tasks,[]);
 await assert.rejects(()=>run(2,'task_delete',{id:one,operation_id:two,revision:1}),/assistant_task_not_found/);
 const updated=await run(1,'task_update',{...data,operation_id:two,revision:1,status:'done'});
 assert.equal(updated.task.status,'done');assert.equal(updated.task.revision,2);assert.ok(updated.task.completed_at);
 await assert.rejects(()=>run(1,'task_update',{...data,operation_id:three,revision:1}),/assistant_stale_revision/);
 const settings={operation_id:three,revision:0,agent_enabled:true,capture_enabled:false,recall_enabled:false,knowledge_enabled:false,auto_index_enabled:false,permission_mode:'low_risk',timezone_name:'Asia/Kolkata'};
 assert.equal((await run(1,'settings_save',settings)).settings.revision,1);
 assert.equal((await run(2,'settings')).agent_enabled,false);
 await assert.rejects(()=>run(1,'settings_save',{...settings,operation_id:four}),/assistant_stale_revision/);
 const deleted=await run(1,'task_delete',{id:one,operation_id:five,revision:2});
 assert.equal(deleted.deleted,true);assert.deepEqual(await run(1,'task_delete',{id:one,operation_id:five,revision:2}),deleted);
 assert.deepEqual((await run(1,'tasks')).tasks,[]);
 const review=async(uid,action,data={})=>(await db.query('SELECT public.tarvx_assistant_task_review($1,$2,$3::jsonb) AS result',[uid,action,JSON.stringify(data)])).rows[0].result;
 const six='00000000-0000-4000-8000-000000000006',seven='00000000-0000-4000-8000-000000000007',eight='00000000-0000-4000-8000-000000000008';
 const args={id:six,conversation_id:10,prompt_id:100,prompt_text:'Create task named QA',settings_revision:1,task_data:{title:'QA',description:'',status:'todo',priority:'normal',due_date:null}};
 const applied=await review(1,'propose',args);assert.equal(applied.state,'applied');assert.deepEqual(await review(1,'propose',args),applied);
 assert.equal((await run(1,'tasks')).tasks.length,1);
 assert.deepEqual((await review(2,'list')).reviews,[]);
 await assert.rejects(()=>review(2,'approve',{id:six}),/assistant_task_not_found/);
 await run(1,'settings_save',{...settings,operation_id:seven,revision:1,permission_mode:'approval'});
 const pending=await review(1,'propose',{...args,id:eight,prompt_id:101,prompt_text:'Create task named R',settings_revision:2});
 assert.equal(pending.state,'pending');assert.equal((await run(1,'tasks')).tasks.length,1);
 await db.exec("UPDATE public.messages SET status='completed' WHERE id=101");
 const approval=await review(1,'approve',{id:eight});assert.equal(approval.state,'applied');assert.deepEqual(await review(1,'approve',{id:eight}),approval);
 assert.equal((await run(1,'tasks')).tasks.length,2);
 console.log('PASS assistant migration, anonymous denial, two-account isolation, exact replay, stale revisions, settings and task lifecycle');
 }finally{await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
