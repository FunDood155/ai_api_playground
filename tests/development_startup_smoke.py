"""Optional loopback smoke of the real 'python app.py' entry point; fake services only.

Run explicitly: python tests/development_startup_smoke.py
Port 5000 must be free. No .env is loaded and no external service is contacted.
"""
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import threading
from time import monotonic
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]


def install():
    """Called by a temporary sitecustomize in the child process only."""
    from exchange_fixture import ExchangeDatabase
    from flask import Flask, request
    from werkzeug.security import generate_password_hash
    import werkzeug.serving
    db = ExchangeDatabase()
    db.postgrest = object()  # The fake has no lazy HTTP transport.
    db.records["users"][0]["password_hash"] = generate_password_hash("offline-browser-only")
    db.records["users"][0]["session_version"] = 1
    from support import LegacyKeyDatabase, PermissiveUsageDatabase
    quotas = PermissiveUsageDatabase()
    original_rpc = db.rpc

    def rpc(name, params):
        if name == 'tarvx_auth_admit':
            return SimpleNamespace(execute=lambda: SimpleNamespace(data={'allowed': True}))
        if name.startswith('tarvx_ai_'):
            return quotas.rpc(name, params)
        return original_rpc(name, params)

    db.rpc = rpc
    original_table = db.table
    legacy_keys = LegacyKeyDatabase()
    db.table = lambda name: legacy_keys.table(name) if name == 'tarvx_provider_keys' else original_table(name)
    db.records["conversations"] = [
        dict(id=cid,user_id=1,title="Synthetic startup",model_id="gemini-3.6-flash",
             fallback_mode="off",fallback_models=[],created_at="2026-11-13T00:00:00Z",
             is_archived=False,is_pinned=False) for cid in (1,2)
    ]
    db.records["messages"] = [
        dict(id=1,conversation_id=1,role="user",status="completed",content="Synthetic original",
             managed_prompt=True,verified_prompt=True,created_at="2026-11-13T00:00:00Z"),
        dict(id=2,conversation_id=1,role="ai",status=None,content="Synthetic answer",
             reply_to_message_id=1,created_at="2026-11-13T00:00:01Z")
    ]
    lock = threading.Lock()
    release = threading.Event()

    def emit(event, **values):
        with lock:
            print(json.dumps(dict(event=event,**values)),flush=True)

    def provider(model, history):
        def send(prompt):
            editing = request.path.endswith("/edit")
            if editing:
                emit("provider_waiting")
                if not release.wait(15):
                    raise TimeoutError("Synthetic provider gate expired")
            return SimpleNamespace(text="Synthetic generated answer",model_version="fake",
                                   usage_metadata=SimpleNamespace(total_token_count=7))
        return SimpleNamespace(send_message=send)
    client = Mock()
    client.chats.create.side_effect = provider
    # Patches last for the child lifetime and never access user configuration.
    for item in (patch("dotenv.load_dotenv"),patch("google.genai.Client",return_value=client),
                 patch("supabase.create_client",return_value=db)):
        item.start()
    real_run = Flask.run
    real_make_server = werkzeug.serving.make_server

    def make_server(*args, **kwargs):
        server = real_make_server(*args, **kwargs)
        emit("bound",host=server.server_address[0],port=server.server_address[1],
             threaded=server.multithread,multiprocess=server.multiprocess)
        return server

    def run(app, *args, **kwargs):
        emit("startup",pid=os.getpid(),threaded=kwargs.get("threaded"),
             reload=kwargs.get("use_reloader"),debugger=kwargs.get("use_debugger"),
             old_server_imported="livereload" in sys.modules)
        return real_run(app,*args,**kwargs)
    patch.object(Flask,"run",run).start()
    patch.object(werkzeug.serving,"make_server",make_server).start()

    def commands():
        for line in sys.stdin:
            if line.strip() == "release":
                release.set()
    threading.Thread(target=commands,daemon=True).start()


def main():
    # Never stop or replace a developer's already-running app.
    probe = socket.socket()
    try:
        probe.bind(("127.0.0.1",5000))
    except OSError:
        print("NOT RUN — BLOCKED: localhost port 5000 is already in use.")
        return 2
    finally:
        probe.close()
    output = []
    events = []
    changed = threading.Condition()
    with tempfile.TemporaryDirectory(prefix="tarvx-startup-") as folder:
        custom = Path(folder)/"sitecustomize.py"
        custom.write_text(
            "import sys\nsys.path[:0] = " + repr([str(ROOT),str(ROOT/"tests")]) +
            "\nfrom development_startup_smoke import install\ninstall()\n",encoding="utf-8"
        )
        env = {**os.environ,"PYTHONPATH":folder,"PYTHONDONTWRITEBYTECODE":"1",
               "APP_ENV":"testing","GEMINI_API_KEY":"offline","SUPABASE_URL":"https://offline.invalid",
               "SUPABASE_KEY":"offline","FLASK_SECRET_KEY":"offline-test-only",
               "AI_COMPLETION_RPC":"complete_ai_prompt_with_model","FLASK_DEBUG":"0"}
        child = subprocess.Popen([sys.executable,"-B",str(ROOT/"app.py")],cwd=ROOT,env=env,
                                 stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        def collect(stream):
            for line in stream:
                with changed:
                    output.append(line)
                    try: events.append(json.loads(line))
                    except (ValueError,TypeError): pass
                    changed.notify_all()
        readers = [threading.Thread(target=collect,args=(stream,),daemon=True)
                   for stream in (child.stdout,child.stderr)]
        for reader in readers: reader.start()
        checks = 0
        def check(value):
            nonlocal checks
            assert value
            checks += 1
        def wait(name):
            deadline = monotonic()+8
            with changed:
                while not any(e.get("event")==name for e in events):
                    remaining=deadline-monotonic()
                    if remaining<=0 or child.poll() is not None:
                        raise RuntimeError("Synthetic startup barrier failed: "+name)
                    changed.wait(remaining)
        def http(method,path,body=None,cookie=None,token=None):
            conn=HTTPConnection("127.0.0.1",5000,timeout=8)
            headers={}
            if cookie:headers["Cookie"]=cookie
            if token:headers["X-CSRF-Token"]=token
            if isinstance(body,dict):
                body=json.dumps(body);headers["Content-Type"]="application/json"
            elif body is not None:headers["Content-Type"]="application/x-www-form-urlencoded"
            start=monotonic()
            conn.request(method,path,body=body,headers=headers)
            response=conn.getresponse()
            data=response.read();result=(response.status,data,dict(response.getheaders()),(monotonic()-start)*1000)
            conn.close()
            return result
        try:
            wait("bound")
            bound=next(e for e in events if e.get("event")=="bound")
            startup=next(e for e in events if e.get("event")=="startup")
            check(bound["host"]=="127.0.0.1" and bound["port"]==5000 and bound["threaded"])
            check(not bound["multiprocess"] and startup["pid"]==child.pid)
            check(startup["reload"] is False and startup["debugger"] is False and not startup["old_server_imported"])
            code,body,headers,_=http("GET","/login")
            check(code==200 and b"livereload.js" not in body)
            cookie=headers["Set-Cookie"].split(";",1)[0]
            token=re.search(rb'name="csrf_token"\s+value="([^"]+)"',body).group(1).decode()
            from urllib.parse import urlencode
            code,_,headers,_=http("POST","/login",urlencode(dict(
                username="Account 1",password="offline-browser-only",csrf_token=token)),cookie)
            check(code==302)
            cookie=headers["Set-Cookie"].split(";",1)[0]
            _,body,_,_=http("GET","/?conversation_id=1",cookie=cookie)
            token=re.search(rb'name="csrf_token"\s+value="([^"]+)"',body).group(1).decode()
            key_revision = re.search(rb'"keySettingsRevision"\s*:\s*"([^"]+)"',body).group(1).decode()
            routing = dict(routing_revision=1, credential_revision=key_revision,
                           confirmed_models='gemini-3.6-flash')
            from concurrent.futures import ThreadPoolExecutor
            rid=str(uuid4())
            with ThreadPoolExecutor(1) as pool:
                edit=pool.submit(http,"POST","/conversation/1/regeneration/edit",dict(
                    prompt_id="1",prompt="Synthetic edit",revision_id=None,request_id=rid,
                    routing_revision=1,credential_revision=key_revision,
                    confirmed_models=["gemini-3.6-flash"]),cookie,token)
                wait("provider_waiting")
                code,data,_,status_ms=http("GET","/conversation/1/regeneration",cookie=cookie,token=token)
                check(code==200 and json.loads(data)["active"]["state"]=="running")
                check(status_ms<1000 and not edit.done())
                code,data,_,cancel_ms=http("POST","/conversation/1/regeneration/edit/cancel",
                                          dict(answer_id="2",request_id=rid),cookie,token)
                check(code==200 and json.loads(data)["state"]=="discarded")
                check(cancel_ms<1000 and not edit.done())
                code,data,_,_=http("POST","/",urlencode(dict(conversation_id="1",prompt="Synthetic blocked",
                    csrf_token=token,model_id="gemini-3.6-flash",**routing)),cookie)
                check(code==409 and json.loads(data)["error_code"]=="request_in_progress")
                code,_,_,_=http("POST","/",urlencode(dict(conversation_id="2",prompt="Synthetic other chat",
                    csrf_token=token,model_id="gemini-3.6-flash",**routing)),cookie)
                check(code==200 and not edit.done())
                child.stdin.write("release\n");child.stdin.flush()
                check(json.loads(edit.result()[1])["state"]=="superseded")
            code,data,_,_=http("GET","/conversation/1/regeneration",cookie=cookie,token=token)
            state=json.loads(data)
            check(state["active"] is None and len(state["exchanges"]["2"]["revisions"])==1)
            check(http("GET","/missing?SYNTHETIC_PRIVATE_QUERY")[0]==404)
            check(http("GET","/livereload.js")[0]==404)
            child.terminate();child.wait(timeout=4)
            for reader in readers:reader.join(timeout=1)
            text="".join(output)
            check("SYNTHETIC_PRIVATE_QUERY" not in text and "offline-browser-only" not in text)
            check("HTTP 404" in text and "AI API Playground - Development Server" in text)
            check("Debugger PIN" not in text and "Traceback" not in text)
            print(json.dumps(dict(passed=checks,failed=0,status_ms=round(status_ms,2),
                                  cancel_ms=round(cancel_ms,2),scope="actual python app.py; mocked services")))
            return 0
        finally:
            if child.poll() is None:
                child.terminate()
                try:child.wait(timeout=4)
                except subprocess.TimeoutExpired:child.kill();child.wait()


if __name__=="__main__":
    raise SystemExit(main())
