"""Isolated native PostgreSQL/pgvector rehearsal. Never accepts external DB URLs."""
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4
import secrets
import socket
import subprocess
import time
import pgserver
import psycopg
from psycopg.types.json import Jsonb

ROOT=Path(__file__).resolve().parents[1]

def run(uri):
    with psycopg.connect(uri,autocommit=True) as db:
        assert db.execute('show listen_addresses').fetchone()[0]=='127.0.0.1'
        db.execute("""
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
        CREATE TABLE public.users(id bigint PRIMARY KEY);
        CREATE TABLE public.conversations(id bigint PRIMARY KEY,user_id bigint);
        CREATE TABLE public.messages(id bigint PRIMARY KEY,conversation_id bigint,role text,status text,content text);
        CREATE VIEW public.tarvx_effective_messages AS SELECT * FROM public.messages;
        CREATE FUNCTION public.tarvx_regen_lock(text,bigint) RETURNS void LANGUAGE SQL AS 'SELECT pg_advisory_xact_lock($2)';
        CREATE TABLE public.tarvx_projects(id uuid PRIMARY KEY,user_id bigint,name text);
        CREATE TABLE public.tarvx_project_chats(conversation_id bigint,user_id bigint,project_id uuid);
        CREATE TABLE public.tarvx_project_delete_ops(user_id bigint,project_id uuid,state text);
        CREATE TABLE public.tarvx_files(id uuid PRIMARY KEY,user_id bigint,project_id uuid,name text,version integer,sha256 text,state text,extractable boolean);
        CREATE TABLE public.tarvx_memories(id uuid PRIMARY KEY,user_id bigint,conversation_id bigint,project_id uuid,title text,content text,source jsonb default '{}',version integer default 1,nonce uuid,created_at timestamptz default now(),CONSTRAINT tarvx_memories_check CHECK(num_nonnulls(conversation_id,project_id)=1));
        GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;
        INSERT INTO public.users VALUES(1),(2);
        INSERT INTO public.conversations VALUES(10,1),(20,2);
        INSERT INTO public.messages VALUES(100,10,'user','pending','Create task named X'),(101,10,'user','pending','Remember that I prefer tea'),(102,10,'user','pending','Conditional X'),(103,10,'user','pending','Remember project fact'),(104,10,'user','pending','Review then revoke');
        """)
        pid,private,common,other=(str(uuid4()) for _ in range(4))
        db.execute("INSERT INTO public.tarvx_projects VALUES(%s,1,'Synthetic Project')",(pid,))
        db.execute("INSERT INTO public.tarvx_project_chats VALUES(10,1,%s)",(pid,))
        for identifier,owner,project,name in [(private,1,pid,'Private'),(common,1,None,'Common'),(other,2,None,'Foreign')]:
            db.execute("INSERT INTO public.tarvx_files VALUES(%s,%s,%s,%s,1,'synthetic','ready',true)",(identifier,owner,project,name))
        legacy=str(uuid4())
        db.execute("INSERT INTO public.tarvx_memories(id,user_id,conversation_id,title,content,nonce) VALUES(%s,1,10,'Legacy','Old',%s)",(legacy,legacy))
        for migration in sorted((ROOT/'migrations').glob('*_assistant_*.sql')):
            db.execute(migration.read_text())
        def call(name,owner,action,data=None):
            assert name in ('assistant','assistant_task_review','assistant_memory','assistant_knowledge','assistant_memory_index')
            return db.execute(f'SELECT public.tarvx_{name}(%s,%s,%s)',(owner,action,Jsonb(data or {}))).fetchone()[0]
        for role in ('anon','authenticated'):
            db.execute('SET ROLE '+role)
            try:
                call('assistant_knowledge',1,'list')
                raise AssertionError('browser RPC access granted')
            except psycopg.errors.InsufficientPrivilege:pass
            db.execute('RESET ROLE')
        db.execute('SET ROLE service_role')
        settings=dict(agent_enabled=True,capture_enabled=True,recall_enabled=True,knowledge_enabled=True,auto_index_enabled=True,memory_index_enabled=True,permission_mode='all',timezone_name='UTC',revision=0,operation_id=str(uuid4()))
        for owner in (1,2):call('assistant',owner,'settings_save',settings)
        task_data=dict(title='X',description='',status='todo',priority='normal',due_date='2026-12-31')
        forced_id=str(uuid4())
        forced=call('assistant_task_review',1,'propose',dict(id=forced_id,conversation_id=10,prompt_id=100,prompt_text='Create task named X',settings_revision=1,kind='task_create',force_review=True,task_data=task_data))
        assert forced['state']=='pending' and not call('assistant',1,'tasks')['tasks']
        assert call('assistant_task_review',1,'approve',{'id':forced_id})['state']=='pending'
        db.execute("UPDATE public.messages SET status='completed' WHERE id=100")
        applied=call('assistant_task_review',1,'approve',{'id':forced_id})
        assert applied['state']=='applied' and applied['result']['task']['title']=='X'
        assert call('assistant_task_review',1,'approve',{'id':forced_id})==applied
        conditional=call('assistant_task_review',1,'propose',dict(id=str(uuid4()),conversation_id=10,prompt_id=102,prompt_text='Conditional X',settings_revision=1,kind='task_conditional',task_data=task_data))
        assert conditional['result']['already_exists'] and len(call('assistant',1,'tasks')['tasks'])==1
        pending_id=str(uuid4())
        call('assistant_task_review',1,'propose',dict(id=pending_id,conversation_id=10,prompt_id=104,prompt_text='Review then revoke',settings_revision=1,kind='task_create',force_review=True,task_data={**task_data,'title':'Revoked'}))
        db.execute("UPDATE public.messages SET status='completed' WHERE id=104")
        before=db.execute('SELECT category,content FROM public.tarvx_memories WHERE id=%s',(legacy,)).fetchone()
        assert before==('legacy','Old')
        memory=call('assistant_memory',1,'save',dict(category='preference',title='Drink',content='Tea at 7 PM',operation_id=str(uuid4())))['entry']
        updated=call('assistant_memory',1,'save',dict(id=memory['id'],version=1,category='preference',title='Drink',content='Tea at 8 PM',operation_id=str(uuid4())))['entry']
        assert updated['version']==2
        assert call('assistant_memory',1,'history',{'id':memory['id']})['revisions'][0]['content']=='Tea at 7 PM'
        assert call('assistant_memory',2,'list')['entries']==[]
        review=call('assistant_task_review',1,'propose',dict(id=str(uuid4()),conversation_id=10,prompt_id=101,prompt_text='Remember that I prefer tea',settings_revision=1,kind='memory_create',task_data={'category':'preference','title':'Tea','content':'I prefer tea'}))
        assert review['state']=='applied'
        assert review['result']['entry']['source']['prompt_id']==101
        project_review=call('assistant_task_review',1,'propose',dict(id=str(uuid4()),conversation_id=10,prompt_id=103,prompt_text='Remember project fact',settings_revision=1,kind='memory_create',task_data={'category':'project_fact','title':'Project note','content':'Private project content','project_id':pid}))
        assert project_review['state']=='applied'
        assert all(r.get('project_id') is None for r in call('assistant_memory',1,'list')['entries'])
        assert call('assistant_memory',1,'list',{'project_id':pid})['entries'][0]['content']=='Private project content'
        try:
            call('assistant_memory',2,'list',{'project_id':pid})
            raise AssertionError('cross-owner project recall')
        except psycopg.errors.NoDataFound:pass

        vec=[1.0]+[0.0]*767
        for entry in (updated,project_review['result']['entry']):
            token=str(uuid4());args=dict(memory_id=entry['id'],version=entry['version'],claim_token=token)
            assert call('assistant_memory_index',1,'claim',args)['state']=='pending'
            assert call('assistant_memory_index',1,'store',{**args,'settings_revision':1,'chunks':[dict(content=entry['content'],embedding=vec,embedding_model='gemini-embedding-001:768:v1')]})['state']=='ready'
        def memory_search(owner,cid):
            return call('assistant_memory_index',owner,'search',dict(conversation_id=cid,query='Tea',embedding=vec,embedding_model='gemini-embedding-001:768:v1'))['passages']
        assert [r['name'] for r in memory_search(1,None)]==['Drink']
        assert 'score' not in memory_search(1,None)[0]
        ranked=call('assistant_memory_index',1,'search',dict(query='Tea',embedding=vec,embedding_model='gemini-embedding-001:768:v1',rank_metadata=True))['passages']
        assert ranked[0]['revision']==2 and ranked[0]['score']>.99
        assert {r['name'] for r in memory_search(1,10)}=={'Drink','Project note'}
        assert memory_search(2,20)==[]
        call('assistant_memory',1,'save',dict(id=updated['id'],version=2,category='preference',title='Drink',content='Tea at 9 PM',operation_id=str(uuid4())))
        assert memory_search(1,None)==[]

        for fid,uid,content in [(common,1,'Maple-83 synthetic common'),(private,1,'Maple-83 project private'),(other,2,'Maple-83 foreign')]:
            token=str(uuid4())
            assert call('assistant_knowledge',uid,'authorize',dict(file_id=fid,version=1,claim_token=token))['state']=='pending'
            try:
                call('assistant_knowledge',uid,'prepare',dict(file_id=fid,claim_token=str(uuid4())))
                raise AssertionError('parallel index claim')
            except psycopg.errors.SerializationFailure:pass
            state=call('assistant_knowledge',uid,'store',dict(file_id=fid,version=1,claim_token=token,settings_revision=1,chunks=[dict(content=content,line_start=1,line_end=1,embedding=vec,embedding_model='gemini-embedding-001:768:v1')]))
            assert state['state']=='ready'
        def search(owner,cid,embedding=True):
            args={'conversation_id':cid,'query':'Maple-83'}
            if embedding:args.update(embedding=vec,embedding_model='gemini-embedding-001:768:v1')
            return call('assistant_knowledge',owner,'search',args)['passages']
        assert {x['name'] for x in search(1,None)}=={'Common'}
        assert 'score' not in search(1,None)[0]
        ranked=call('assistant_knowledge',1,'search',dict(query='Maple-83',embedding=vec,embedding_model='gemini-embedding-001:768:v1',rank_metadata=True))['passages']
        assert ranked[0]['name']=='Common' and ranked[0]['score']>.99
        assert {x['name'] for x in search(1,10)}=={'Common','Private'}
        assert {x['name'] for x in search(2,20)}=={'Foreign'}
        assert {x['mode'] for x in search(1,10,False)}=={'keyword'}
        call('assistant_knowledge',1,'revoke',{'file_id':common})
        assert {x['name'] for x in search(1,10)}=={'Private'}
        db.execute('UPDATE public.tarvx_files SET version=2 WHERE id=%s',(private,))
        assert search(1,10)==[]
        assert db.execute('SELECT count(*) FROM public.tarvx_knowledge_chunks WHERE file_id=%s',(private,)).fetchone()[0]==0
        # Revocation prevents stale approvals and subsequent retrieval.
        call('assistant',1,'settings_save',{**settings,'operation_id':str(uuid4()),'revision':1,'knowledge_enabled':False})
        assert call('assistant_task_review',1,'approve',{'id':pending_id})['state']=='expired'
        assert len(call('assistant',1,'tasks')['tasks'])==1
        try:
            search(1,10)
            raise AssertionError('revoked search')
        except psycopg.errors.InsufficientPrivilege:pass
        # QA-02 natural input reaches exactly the existing durable review contract.
        from backend.assistant import task_create_reply
        class SQLService:
            def rpc(self,owner,action,**data):return call('assistant',owner,action,data)
            def review(self,owner,action,**data):return call('assistant_task_review',owner,action,data)
            def memory(self,owner,action,**data):return call('assistant_memory',owner,action,data)
        service=SQLService()
        natural='I need to buy vegetables tomorrow evening. Could you add that to my to-do list?'
        current=call('assistant',1,'settings')
        call('assistant',1,'settings_save',{**settings,'operation_id':str(uuid4()),'revision':current['revision'],'permission_mode':'approval'})
        db.execute("INSERT INTO public.messages VALUES(105,10,'user','pending',%s)",(natural,))
        response=task_create_reply(service,1,10,105,natural)
        assert response.assistant_details['pending']==1 and len(call('assistant',1,'tasks')['tasks'])==1
        review=next(r for r in call('assistant_task_review',1,'list')['reviews'] if r['prompt_id']==105)
        db.execute("UPDATE public.messages SET status='completed' WHERE id=105")
        assert call('assistant_task_review',1,'reject',{'id':review['id']})['state']=='rejected'
        assert len(call('assistant',1,'tasks')['tasks'])==1
        db.execute("INSERT INTO public.messages VALUES(106,10,'user','pending',%s)",(natural,))
        response=task_create_reply(service,1,10,106,natural)
        review=next(r for r in call('assistant_task_review',1,'list')['reviews'] if r['prompt_id']==106)
        db.execute("UPDATE public.messages SET status='completed' WHERE id=106")
        approved=call('assistant_task_review',1,'approve',{'id':review['id']})
        assert approved['state']=='applied' and approved['result']['task']['title']=='Buy vegetables'
        assert call('assistant_task_review',1,'approve',{'id':review['id']})==approved
        current=call('assistant',1,'settings')
        call('assistant',1,'settings_save',{**settings,'operation_id':str(uuid4()),'revision':current['revision'],'permission_mode':'all'})
        mixed='Create a task named QA mixed and remember that I prefer concise explanations.'
        db.execute("INSERT INTO public.messages VALUES(107,10,'user','pending',%s)",(mixed,))
        response=task_create_reply(service,1,10,107,mixed)
        assert response.assistant_details['applied']==2
        assert len([r for r in call('assistant',1,'tasks')['tasks'] if r['title']=='QA mixed'])==1
        assert len([r for r in call('assistant_memory',1,'list')['entries'] if r['content']=='I prefer concise explanations'])==1
        # The deterministic continuation key cannot create the same step under
        # a new pending prompt, even if a concurrent continuation raced a read.
        previous=next(r for r in call('assistant_task_review',1,'list')['reviews'] if r['prompt_id']==107 and r['ordinal']==0)
        db.execute("UPDATE public.messages SET status='completed' WHERE id=107")
        db.execute("INSERT INTO public.messages VALUES(108,10,'user','pending','Continue request 107')")
        try:
            call('assistant_task_review',1,'propose',dict(id=previous['id'],conversation_id=10,prompt_id=108,ordinal=0,prompt_text='Continue request 107',
                settings_revision=current['revision']+1,kind=previous['kind'],task_data=previous['task_data']))
            raise AssertionError('duplicate continuation key')
        except psycopg.errors.SerializationFailure:pass
        assert len([r for r in call('assistant',1,'tasks')['tasks'] if r['title']=='QA mixed'])==1
        print('PASS native PostgreSQL/pgvector: migration, legacy records, memory revision, reviewed capture, isolated vector/keyword search, consent, claim, invalidation and revocation')

if __name__=='__main__':
    binaries=Path(pgserver.__file__).with_name('pginstall')/'bin'
    with TemporaryDirectory(prefix='tarvx-assistant-pg-') as tmp:
        root=Path(tmp); password=secrets.token_urlsafe(24); pwfile=root/'password'
        pwfile.write_text(password+'\n'); data=root/'data'
        subprocess.run([binaries/'initdb','-D',data,'-U','assistant_fixture','-A','scram-sha-256','--pwfile',pwfile],check=True,stdout=subprocess.DEVNULL)
        pwfile.unlink()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
        uri=f'host=127.0.0.1 port={port} user=assistant_fixture password={password} dbname=postgres'
        with (root/'postgres.log').open('w') as log:
            proc=subprocess.Popen([binaries/'postgres','-D',data,'-h','127.0.0.1','-p',str(port),'-c','unix_socket_directories='],stdout=log,stderr=log)
            try:
                for _ in range(50):
                    try:
                        with psycopg.connect(uri,connect_timeout=1):break
                    except psycopg.OperationalError:time.sleep(.1)
                else:raise RuntimeError('Disposable database did not start')
                run(uri)
            finally:
                proc.terminate();proc.wait(timeout=10)
