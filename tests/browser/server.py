"""Loopback-only disposable fake app for optional browser tests. No real services."""
import argparse
from copy import deepcopy
import json
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'tests')]
from support import load_test_app
from exchange_fixture import ExchangeDatabase
from regeneration_fixture import RegenerationDatabase
from test_authorization import IsolationDatabase, SearchQuery
from werkzeug.security import generate_password_hash
from werkzeug.serving import make_server, WSGIRequestHandler


class BrowserQuery(SearchQuery):
    def insert(self, values):
        if self.name == "users":
            values={"default_model_id":None,"default_fallback_mode":None,"default_fallback_models":None,"default_fallback_max_attempts":3,"model_routing_revision":1,**values}
        if self.name == "users" and getattr(self.db, "tour_migrated", False):
            values = {"tour_status": "pending", **values}
        if self.name == "conversations" and getattr(self.db, "tools_migrated", False):
            from backend.prompt_automation import default_tools
            values = {"prompt_tools": default_tools(), **values}
        if self.name == "conversations":
            values = {"is_pinned": False, "is_archived": False, **values}
        return super().insert(values)


class BrowserDatabase(IsolationDatabase):
    def table(self, name):
        return BrowserQuery(self, name)


class QuietHandler(WSGIRequestHandler):
    def log(self, *args, **kwargs):
        pass


def create_app(regeneration=False, exchanges=False, final_regressions=False, walkthrough=False, personalization=False, automation=False, support=False, groq=False, openrouter=False, mixed=False, workspaces=False, speech=False, voice=False, api_keys=False, legacy_regeneration=False, dashboard_loading=False, assistant=False):
    protected = (regeneration or exchanges or final_regressions) and (groq or openrouter) and not legacy_regeneration
    environment = {'TARVX_REGEN_LIFETIME_ENABLED':'1'} if protected else {}
    if voice or workspaces:
        environment['SUPABASE_PUBLISHABLE_KEY'] = 'offline-publishable-fixture'
    if assistant:environment['TARVX_ASSISTANT_ENABLED']='1'
    module = load_test_app(environment)
    sdk = module.supabase
    signed_stores = {}
    if exchanges or final_regressions:
        db = ExchangeDatabase()
    elif regeneration:
        db = RegenerationDatabase()
    else:
        db = BrowserDatabase()
    if protected:
        from test_regeneration_lifetime import ProtocolModel
        protocol = ProtocolModel(db)
        original_rpc = db.rpc
        def protected_rpc(name, params):
            if name == 'tarvx_regen_lifetime_status':
                return original_rpc('tarvx_regen_status', params)
            if name.startswith('tarvx_regen_lifetime_'):
                return SimpleNamespace(execute=lambda:SimpleNamespace(data=protocol.call(name.removeprefix('tarvx_regen_'), **params)))
            return original_rpc(name, params)
        db.rpc = protected_rpc
    for account in db.records['users']:
        account.setdefault('session_version', 1)
    db.records['users'][0]['password_hash'] = generate_password_hash('offline-browser-only')
    if voice or personalization:
        for account in db.records['users']:
            account['voice_transcription_mode'] = 'auto'
    if personalization:
        for account in db.records['users']:
            account.update(welcome_messages=[], response_tone="balanced",
                           password_hash=generate_password_hash('offline-browser-only'))
    db.records['conversations'] = [dict(id=1,user_id=1,title='Synthetic chat',created_at='2026-10-23T10:00:00Z',
        model_id='gemini-3.6-flash',fallback_mode='off',fallback_models=[],is_pinned=False,is_archived=False)]
    db.records['messages'] = [dict(id=1,conversation_id=1,role='user',content='Synthetic saved prompt',
        status='completed',created_at='2026-10-23T10:00:00Z'),dict(id=2,conversation_id=1,role='ai',
        content='Synthetic saved reply',status=None,created_at='2026-10-23T10:00:01Z')]
    if dashboard_loading:
        db.records['messages'][1].update(ai_model_id='gemini-3.6-flash',
                                         ai_preferred_model_id='gemini-3.6-flash')
    if exchanges or final_regressions:
        db.records["messages"][0].update(verified_prompt=True, managed_prompt=True)
        db.records["messages"][1]["reply_to_message_id"] = 1
    if automation:
        from backend.prompt_automation import default_tools
        db.tools_migrated = True
        db.records['tarvx_global_prompt_tools'] = []
        for row in db.records['conversations']:
            row['prompt_tools'] = default_tools()
    if support:
        from support_fixture import attach_support_store
        attach_support_store(db)
        @module.app.post('/__test__/support-reset')
        def support_reset():
            from flask import request, jsonify
            db.support_rows.clear()
            db.support_error = RuntimeError('synthetic private DB contents') if request.form.get('mode') == 'failure' else None
            db.support_migrated = request.form.get('mode') != 'missing'
            return jsonify(ok=True)
    if groq:
        from groq_fixture import FakeGroq
        provider = module.groq_client = FakeGroq()
        @module.app.post('/__test__/groq')
        def groq_control(provider=provider):
            from flask import request, jsonify
            mode=request.form.get('mode','reset')
            if mode=='reset':
                provider.configured=True;provider.failure=None;provider.calls.clear();provider.release.set();provider.started.clear()
            elif mode=='missing':provider.configured=False
            elif mode=='delay':provider.started.clear();provider.release.clear()
            elif mode=='release':provider.release.set()
            elif mode=='inspect':pass
            else:provider.failure=mode
            return jsonify(calls=len(provider.calls),waiting=provider.started.is_set() and not provider.release.is_set())
    if openrouter:
        from openrouter_fixture import FakeOpenRouter
        provider = module.openrouter_client = FakeOpenRouter()
        @module.app.post('/__test__/openrouter')
        def openrouter_control(provider=provider):
            from flask import request, jsonify
            mode=request.form.get('mode','reset')
            if mode=='reset':
                provider.configured=True;provider.failure=None;provider.calls.clear();provider.release.set();provider.started.clear()
            elif mode=='missing':provider.configured=False
            elif mode=='delay':provider.started.clear();provider.release.clear()
            elif mode=='release':provider.release.set()
            elif mode=='inspect':pass
            else:provider.failure=mode
            return jsonify(calls=len(provider.calls),waiting=provider.started.is_set() and not provider.release.is_set())
    module.supabase = db

    def restore_records(initial):
        db.records = deepcopy(initial)
        if isinstance(db, RegenerationDatabase):
            db.claims = db.records['tarvx_regenerations']
            db.clock = 0
            db.lose_finish_response = 0
            db.fail_finish = False
        if isinstance(db, ExchangeDatabase):
            db.fences.clear()
        if protected:
            protocol.rows.clear()
            protocol.calls.clear()
            protocol.fail = None
    if walkthrough:
        db.tour_migrated = True
        for account in db.records['users']:
            account['tour_status'] = None
        @module.app.post('/__test__/tour')
        def tour_control():
            from flask import request
            account = db.records['users'][int(request.form.get('account', '1')) - 1]
            if request.form.get('schema') == 'missing':
                account.pop('tour_status', None)
            else:
                account['tour_status'] = request.form.get('status') or None
            def fail_tour_writes(query):
                if query.updates and 'tour_status' in query.updates:
                    raise RuntimeError('synthetic tour write failure')
            db.before_execute = fail_tour_writes if request.form.get('fail') else None
            return '', 204
    if final_regressions:
        db.empty_delete_migrated = True

        @module.app.post('/__test__/final-reset')
        def final_reset():
            # Disposable synthetic fixtures only; never available in app.py.
            from flask import request
            db.records['conversations'][:] = [dict(id=1,user_id=1,title='Synthetic chat',
                model_id='gemini-3.6-flash',fallback_mode='off',fallback_models=[],
                is_pinned=True,is_archived=False,created_at='2026-11-13T00:00:00Z')]
            db.records['messages'][:] = [
                dict(id=1,conversation_id=1,role='user',content='Synthetic saved prompt',status='completed',
                     managed_prompt=True,verified_prompt=True,created_at='2026-11-13T00:00:00Z'),
                dict(id=2,conversation_id=1,role='ai',content='Synthetic saved reply',status=None,
                     reply_to_message_id=1,created_at='2026-11-13T00:00:01Z')]
            db.claims.clear()
            db.empty_delete_migrated = request.form.get('legacy') != '1'
            return '', 204

    @module.app.post('/__test__/long-sidebar')
    def long_sidebar():
        for start, pinned, archived in [(100, False, False), (200, False, True), (300, True, False)]:
            for offset in range(60):
                db.records['conversations'].append(dict(
                    id=start+offset, user_id=1, title=f'Scroll fixture {start+offset}',
                    created_at=f'2026-10-22T10:{offset:02d}:00Z',
                    is_pinned=pinned, is_archived=archived,
                ))
        db.records['conversations'].append(dict(
            id=500, user_id=1, title='Scroll fixture target', created_at='2026-10-20T10:00:00Z',
            is_pinned=False, is_archived=False,
        ))
        return '', 204

    if speech:
        from threading import Event
        from test_read_aloud import wav_bytes
        from backend.groq_speech import SpeechError
        speech_calls=[];speech_release=Event();speech_release.set();speech_waiting=Event()
        speech_mode='reset'
        initial_messages=deepcopy(db.records['messages'])
        fake_speech=module.speech_client=Mock(configured=True)
        def speak(text):
            speech_calls.append(text);speech_waiting.set()
            if not speech_release.wait(30):raise SpeechError('Synthetic interruption',503,'unknown')
            speech_waiting.clear()
            if speech_mode=='quota':raise SpeechError('Groq speech rate or quota limit reached. Please try later.',429)
            if speech_mode=='unknown':raise SpeechError('Speech outcome unknown. No automatic retry.',503,'unknown')
            return wav_bytes()
        fake_speech.generate.side_effect=speak
        @module.app.post('/__test__/speech')
        def speech_control():
            from flask import request,jsonify
            nonlocal speech_mode
            mode=request.form.get('mode','reset')
            if mode=='release':speech_release.set()
            elif mode=='inspect':pass
            else:
                speech_mode=mode
                if mode=='reset':
                    speech_calls.clear();db.records['messages']=deepcopy(initial_messages);db.claims.clear()
                    fake_speech.configured=True;speech_release.set()
                elif mode=='missing':fake_speech.configured=False
                elif mode=='delay':speech_release.clear();speech_waiting.clear()
                elif mode=='medium':db.records['messages'][1]['content']='A spoken sentence. '*22
                elif mode=='selection':
                    db.records['messages'][1]['content']='## Café 😀 notes\n\n- First **repeat phrase**.\n- Second [repeat phrase](https://example.test) with `a_b`.\n'
                elif mode=='long':db.records['messages'][1]['content']='x'*3001
                elif mode=='mixed':db.records['messages'][1]['content']='Hello வணக்கம்'
            return jsonify(calls=len(speech_calls),waiting=speech_waiting.is_set(),chunks=speech_calls)

    if voice:
        from threading import Event
        from backend.groq_transcription import TranscriptionError, MODELS
        from workspace_fixture import WorkspaceFixture
        voice_store = signed_stores['tarvx-voice-temp'] = WorkspaceFixture(db)
        sdk.storage = voice_store
        voice_calls=[];voice_release=Event();voice_release.set();voice_waiting=Event()
        voice_mode='reset'
        initial_voice_messages=deepcopy(db.records['messages'])
        initial_voice_conversations=deepcopy(db.records['conversations'])
        fake_voice=module.transcription_client=Mock(configured=True)
        def transcribe(data,mime,mode):
            voice_calls.append({'bytes':len(data),'mime':mime,'mode':mode});voice_waiting.set()
            if not voice_release.wait(30):raise TranscriptionError('Synthetic interrupted upload',503,'unknown')
            voice_waiting.clear()
            if voice_mode=='quota':raise TranscriptionError('Whisper rate or quota limit reached. Please try later.',429)
            if voice_mode=='silence':raise TranscriptionError('No speech was transcribed. Record another phrase.',422)
            if voice_mode=='unknown':raise TranscriptionError('Transcription outcome unknown. No automatic retry.',503,'unknown')
            if voice_mode=='malformed':return {'text':{},'model_used':MODELS[mode]}
            return {'text':'Voice <b>text</b> வணக்கம்' if voice_mode=='markup' else 'A synthetic transcript','model_used':MODELS[mode]}
        fake_voice.transcribe.side_effect=transcribe
        @module.app.post('/__test__/voice')
        def voice_control():
            from flask import request,jsonify,session
            nonlocal voice_mode
            mode=request.form.get('mode','reset')
            if mode in ('legacy-preference', 'restore-preference'):
                account = next(row for row in db.records['users'] if row['id'] == session['user_id'])
                if mode == 'legacy-preference':
                    account.pop('voice_transcription_mode', None)
                else:
                    account['voice_transcription_mode'] = 'auto'
            elif mode=='release':voice_release.set()
            elif mode=='inspect':pass
            else:
                voice_mode=mode
                if mode=='reset':
                    voice_calls.clear();fake_voice.configured=True;voice_release.set()
                    voice_store.objects.clear()
                    voice_store.upload_tokens.clear()
                    for account in db.records['users']:
                        account['voice_transcription_mode'] = 'auto'
                    db.records['messages']=deepcopy(initial_voice_messages);db.records['conversations']=deepcopy(initial_voice_conversations);db.claims.clear()
                    module.app.extensions['voice_input_guard'].entries.clear()
                elif mode=='delay':voice_release.clear();voice_waiting.clear()
                elif mode=='missing':fake_voice.configured=False
            return jsonify(calls=len(voice_calls),waiting=voice_waiting.is_set(),requests=voice_calls)

    chat = Mock()
    if regeneration or exchanges or final_regressions:
        from threading import Event
        db.timeout_next = False
        release = Event()
        provider_started = Event()
        delayed = False
        failed_next = False
        initial_regeneration_records = deepcopy(db.records)

        @module.app.post('/__test__/regeneration')
        def regeneration_control():
            from flask import request
            nonlocal delayed, failed_next
            if request.form.get('reset'):
                restore_records(initial_regeneration_records)
                delayed = failed_next = db.timeout_next = False
                provider_started.clear()
                release.set()
            elif request.form.get('delay'):
                release.clear()
                provider_started.clear()
                delayed = True
            elif request.form.get('release'):
                release.set()
            elif request.form.get('failed'):
                failed_next = True
            elif request.form.get('advance'):
                db.clock += 360
            else:
                db.timeout_next = True
            return '', 204

        @module.app.get('/__test__/regeneration-state')
        def regeneration_state():
            from flask import jsonify
            return jsonify(provider_waiting=provider_started.is_set() and not release.is_set())

        def send(prompt):
            nonlocal delayed, failed_next
            if failed_next:
                failed_next = False
                return SimpleNamespace(text="", usage_metadata=None)
            if delayed:
                delayed = False
                provider_started.set()
                if not release.wait(30):
                    raise TimeoutError("synthetic delayed provider")
            if db.timeout_next:
                db.timeout_next = False
                raise TimeoutError("synthetic transport failure")
            return SimpleNamespace(text='Synthetic **browser reply**', model_version='offline',
                                   usage_metadata=SimpleNamespace(total_token_count=10))
        chat.send_message.side_effect = send
    chat.send_message.return_value = SimpleNamespace(text='Synthetic **browser reply**',model_version='offline',usage_metadata=None)
    module.client.chats.create.return_value = chat
    def generate_content(**kwargs):
        from backend.prompt_assistance import REWRITE_INSTRUCTION
        if getattr(kwargs.get('config'), 'system_instruction', None) == REWRITE_INSTRUCTION:
            return SimpleNamespace(text='Explain clearly, preserving the original requirements: ' + kwargs['contents'])
        return SimpleNamespace(text='Synthetic Browser Chat Title')
    module.client.models.generate_content.side_effect = generate_content
    if mixed:
        from flask import request, jsonify
        from backend.model_fallback import MODEL_CATALOG
        from support import PermissiveUsageDatabase
        quota = PermissiveUsageDatabase()
        module.app.extensions['shared_usage'].database = lambda: quota
        calls, failures = [], {}
        initial_messages = deepcopy(db.records['messages'])
        class MixedFailure(Exception):
            def __init__(self,code):self.code=code
        def mixed_chat(model, history, instruction=None):
            def send(prompt):
                calls.append(dict(model=model,history=str(history),prompt=prompt))
                failure=failures.get(model)
                if failure == 'unknown':raise TimeoutError('synthetic unknown')
                if failure == 'empty':return SimpleNamespace(text='',model_version=model,usage_metadata=None)
                if failure:raise MixedFailure(int(failure))
                return SimpleNamespace(text='Synthetic mixed **reply**',model_version=model,usage_metadata=SimpleNamespace(total_token_count=8))
            return SimpleNamespace(send_message=send)
        module.client.chats.create.side_effect=lambda **kwargs:mixed_chat(kwargs['model'],kwargs['history'])
        module.groq_client.chat=lambda history,instruction=None,model_id=None:mixed_chat(model_id,history,instruction)
        module.openrouter_client.chat=lambda history,instruction=None,model_id=None:mixed_chat(model_id,history,instruction)
        @module.app.post('/__test__/mixed')
        def mixed_control():
            data=request.get_json(silent=True) or {}
            if data.get('reset'):
                calls.clear();failures.clear();quota.blocked.clear();db.records['messages']=deepcopy(initial_messages)
                if protected:
                    with protocol.atomic:
                        protocol.rows.clear()
                        db.claims.clear()
                        if hasattr(db, 'fences'):
                            db.fences.clear()
                db.records['conversations']=[dict(id=1,user_id=1,title='Synthetic chat',created_at='2026-10-23T10:00:00Z',model_id='gemini-3.6-flash',fallback_mode='off',fallback_models=[],is_pinned=False,is_archived=False)]
                from backend.prompt_automation import default_tools
                db.records['conversations'][0]['prompt_tools']=default_tools()
                db.records['users'][0].update(default_model_id='gemini-3.6-flash',default_fallback_mode='off',default_fallback_models=[],default_fallback_max_attempts=3,model_routing_revision=db.records['users'][0]['model_routing_revision']+1)
            if 'failures' in data:failures.update(data['failures'])
            if 'quota' in data:quota.blocked = data['quota']
            if data.get('clear_calls'):calls.clear()
            return jsonify(calls=calls,models=list(MODEL_CATALOG))
    if workspaces:
        from backend.workspace_service import WorkspaceService
        from workspace_fixture import WorkspaceFixture
        fixture=WorkspaceFixture(db)
        signed_stores['tarvx-workspaces'] = fixture
        module.workspace_service=WorkspaceService(True,fixture)
        initial=deepcopy(db.records)
        @module.app.post('/__test__/workspace')
        def workspace_control():
            from flask import request,jsonify
            data=request.get_json(silent=True) or {}
            if data.get('mode')=='reset':
                restore_records(initial);fixture.projects.clear();fixture.members.clear();fixture.memories.clear();fixture.files.clear();fixture.grants.clear();fixture.objects.clear();fixture.private=True;fixture.schema=True;fixture.role='service_role';module.workspace_service.enabled=True
                module.client.chats.create.reset_mock()
                fixture.upload_tokens.clear()
                fixture.signed_downloads.clear()
            if data.get('mode')=='sidebar_seed':
                db.records['users'][1]['password_hash']=generate_password_hash('offline-browser-only')
                from uuid import UUID
                ids=[str(UUID(int=i)) for i in (1,2,3)]
                fixture.projects.update({ids[0]:dict(id=ids[0],user_id=1,name='Alpha <img src=x onerror=alert(1)>',version=1),ids[1]:dict(id=ids[1],user_id=1,name='Beta',version=1),ids[2]:dict(id=ids[2],user_id=2,name='FOREIGN PROJECT',version=1)})
                row=deepcopy(db.records['conversations'][0]);row.update(id=3,title='Nested topic',is_pinned=False);db.records['conversations'].append(row)
                row=deepcopy(row);row.update(id=4,title='Pinned project topic',is_pinned=True);db.records['conversations'].append(row)
                row=deepcopy(row);row.update(id=5,title='Archived project topic',is_archived=True,is_pinned=False);db.records['conversations'].append(row)
                row=deepcopy(row);row.update(id=6,user_id=2,title='FOREIGN CHAT',is_archived=False);db.records['conversations'].append(row)
                fixture.members.update({3:ids[0],4:ids[0],5:ids[0],6:ids[2]})
                db.records['messages'].append(dict(id=30,conversation_id=3,role='ai',content='Nested needle response',status=None,created_at='2026-10-23T10:00:01Z'))
            if data.get('mode')=='off':module.workspace_service.enabled=False
            if data.get('mode')=='public':fixture.private=False
            if data.get('mode')=='missing':fixture.schema=False
            history=str(module.client.chats.create.call_args.kwargs.get('history',[])) if module.client.chats.create.call_args else ''
            return jsonify(files=list(fixture.files.values()),memories=list(fixture.memories.values()),projects=list(fixture.projects.values()),history=history,grants=list(fixture.grants.values()))
    if signed_stores:
        from io import BytesIO
        from flask import Flask
        from werkzeug.middleware.dispatcher import DispatcherMiddleware
        storage_fixture_app = Flask('synthetic-storage')
        prefix = '/__test__/storage'
        module.app.wsgi_app = DispatcherMiddleware(module.app.wsgi_app, {prefix: storage_fixture_app})

        @module.app.after_request
        def loopback_signed_transfers(response):
            from flask import request
            if request.endpoint in {'audio_upload_url', 'workspace_upload_url'} and response.status_code == 200:
                plan = response.get_json()
                plan['upload_url'] = request.host_url.rstrip('/') + prefix + plan['upload_url'].removeprefix('https://offline.invalid')
                response.set_data(module.app.json.dumps(plan))
            location = response.headers.get('Location', '')
            if request.endpoint == 'workspace_file' and location.startswith('https://storage.invalid/'):
                response.headers['Location'] = request.host_url.rstrip('/') + prefix + location.removeprefix('https://storage.invalid')
            return response

        @storage_fixture_app.put('/storage/v1/object/upload/sign/<bucket>/<path:key>')
        def fixture_signed_upload(bucket, key):
            from flask import request
            store = signed_stores.get(bucket)
            token = request.args.get('token')
            if (store is None or store.upload_tokens.get(token) != key
                    or request.headers.get('apikey') != 'offline-publishable-fixture'):
                return '', 403
            if key in store.objects:
                return '', 409
            store.accept_signed_upload(token, request.get_data())
            return '', 201

        @storage_fixture_app.get('/object/sign/tarvx-workspaces/<path:key>')
        def fixture_signed_download(key):
            from flask import request, send_file
            store = signed_stores.get('tarvx-workspaces')
            target = 'https://storage.invalid' + request.full_path
            if store is None or store.signed_downloads.get(target) != key:
                return '', 403
            filename = next((row['name'] for row in store.files.values() if row['object_key'] == key), 'fixture-file')
            return send_file(BytesIO(store.read_signed_download(target)), download_name=filename, as_attachment=True)
    if api_keys:
        import base64
        from key_fixture import KeyDatabase, authorization_client
        from backend.personal_key_authorization import PROMPT, AuthorizationLimiter
        from backend.groq_provider import GroqHTTPError
        from backend.user_api_keys import encrypt_key
        keys=KeyDatabase()
        module.key_service.database=lambda:keys
        module.key_service.environment={'TARVX_API_KEY_MASTER_KEY':base64.urlsafe_b64encode(b'test'*8).decode(),'TARVX_API_KEYS_ACTIVATED':'1'}
        module.key_service.app_available=lambda provider:True
        for name in ('groq_client','openrouter_client'):
            adapter=getattr(module,name)
            adapter.generate=lambda history,prompt,instruction=None,model_id=None,max_tokens=None,timeout=None,adapter=adapter:adapter.chat(history,instruction,model_id).send_message(prompt)
        verification={'mode':'success','calls':0}
        def personal_factory(provider,key):
            client=authorization_client(provider,key)
            delegate=module.key_service.app_clients()[provider]
            original=client.generate.side_effect
            original_gemini=client.models.generate_content.side_effect
            def check():
                verification['calls']+=1
                if verification['mode']=='slow':
                    import time
                    time.sleep(0.6)
                if key!='synthetic-browser-personal-key-only' or verification['mode']=='invalid':raise GroqHTTPError(401)
                if verification['mode']=='quota':raise GroqHTTPError(429)
            def generate(*a,**kw):
                if len(a)>1 and a[1]==PROMPT:check();return original(*a,**kw)
                return delegate.generate(*a,**kw)
            def gemini(**kw):
                if kw.get('contents')==PROMPT:check();return original_gemini(**kw)
                return delegate.models.generate_content(**kw)
            client.generate.side_effect=generate;client.models.generate_content.side_effect=gemini
            if hasattr(delegate,'chat'):client.chat=delegate.chat
            if hasattr(delegate,'chats'):client.chats=delegate.chats
            return client
        module.key_service.personal_client=personal_factory
        module.key_service.verification_client=personal_factory
        @module.app.post('/__test__/keys')
        def key_control():
            from flask import request,jsonify,session
            data=request.get_json(silent=True) or {}
            if data.get('reset'):
                keys.rows.clear();keys.installed=True;keys.failure=False;module.key_service.app_available=lambda p:True
                module.key_service.authorization_limiter=AuthorizationLimiter();verification.update(mode='success',calls=0)
            if 'verification' in data:verification['mode']=data['verification']
            if data.get('legacy'):
                provider=data['legacy'];keys.rows[1,provider]=dict(user_id=1,provider=provider,mode='personal',version=1,ciphertext=encrypt_key(module.key_service.cipher(),1,provider,'synthetic-browser-personal-key-only'))
            if 'missing_apps' in data:
                missing=set(data['missing_apps']);module.key_service.app_available=lambda p:p not in missing
            if data.get('missing'):keys.installed=False
            if data.get('failure'):keys.failure=True
            return jsonify(ok=True,calls=verification['calls'])
    if assistant:
        from assistant_fixture import AssistantFixture
        assistant_fixture=AssistantFixture()
        service=module.app.extensions['tarvx_assistant']
        service.rpc=assistant_fixture.rpc;service.review=assistant_fixture.review;service.memory=assistant_fixture.memory;service.knowledge=assistant_fixture.knowledge;service.memory_index=assistant_fixture.memory_index
        base_generate=module.client.models.generate_content.side_effect
        def assistant_native(**kwargs):
            from google.genai import types
            config=kwargs.get('config')
            if config and getattr(config,'tools',None):
                declaration=config.tools[0].function_declarations[0].name
                mode=str(config.tool_config.function_calling_config.mode).split('.')[-1]
                if mode=='NONE':return SimpleNamespace(text='Read complete',usage_metadata=None,model_version='offline-native')
                if declaration=='propose_task_action':
                    args={'action':'create','title':'Native proposal','evidence':'Add a task about Native proposal with high priority','priority':'high'}
                else:args={'status':'all'}
                content=types.Content(role='model',parts=[types.Part(function_call=types.FunctionCall(name=declaration,args=args))])
                return SimpleNamespace(candidates=[SimpleNamespace(finish_reason='STOP',content=content)],usage_metadata=None)
            return base_generate(**kwargs) if callable(base_generate) else SimpleNamespace(text='Synthetic reply',usage_metadata=None)
        module.client.models.generate_content.side_effect=assistant_native
        # One-shot synthetic failure at a real pre-admission read boundary.
        fail_context = {'next':False}
        real_context = module.workspace_service.context
        def controlled_context(*args, **kwargs):
            if fail_context.pop('next',False):
                raise RuntimeError('synthetic pre-admission context read')
            return real_context(*args, **kwargs)
        module.workspace_service.context = controlled_context

        @module.app.post('/__test__/assistant-fail-next-context')
        def assistant_fail_next_context():
            fail_context['next']=True
            return '',204

        @module.app.get('/__test__/assistant')
        def assistant_state():
            from flask import jsonify,session
            return jsonify(tasks=assistant_fixture.rpc(session['user_id'],'tasks')['tasks'],
                           memories=assistant_fixture.memory(session['user_id'],'list')['entries'],
                           reviews=assistant_fixture.review(session['user_id'],'list')['reviews'],
                           message_count=len(db.records['messages']),
                           generation_calls=chat.send_message.call_count+module.client.models.generate_content.call_count)
    if groq or openrouter:
        initial_provider_records = deepcopy(db.records)

        @module.app.post('/__test__/provider-scenario-reset')
        def provider_scenario_reset():
            # Each provider scenario uses a new browser context, but the loopback
            # server stays up. Clear persisted sends, routing and tools together.
            restore_records(initial_provider_records)
            if assistant:assistant_fixture.reset();fail_context.clear();chat.send_message.reset_mock();module.client.models.generate_content.reset_mock()
            return '', 204

    return module.app


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port',type=int,default=0)
    parser.add_argument('--regeneration', action='store_true')
    parser.add_argument('--exchanges', action='store_true')
    parser.add_argument('--final-regressions', action='store_true')
    parser.add_argument('--walkthrough', action='store_true')
    parser.add_argument('--personalization', action='store_true')
    parser.add_argument('--automation', action='store_true')
    parser.add_argument('--support', action='store_true')
    parser.add_argument('--groq', action='store_true')
    parser.add_argument('--openrouter', action='store_true')
    parser.add_argument('--mixed', action='store_true')
    parser.add_argument('--workspaces', action='store_true')
    parser.add_argument('--speech', action='store_true')
    parser.add_argument('--voice', action='store_true')
    parser.add_argument('--api-keys', action='store_true')
    parser.add_argument('--legacy-regeneration', action='store_true')
    parser.add_argument('--dashboard-loading', action='store_true')
    parser.add_argument('--assistant', action='store_true')
    args = parser.parse_args()
    server = make_server('127.0.0.1', args.port, create_app(
        regeneration=args.regeneration, exchanges=args.exchanges, final_regressions=args.final_regressions,
        walkthrough=args.walkthrough, personalization=args.personalization, automation=args.automation, support=args.support, groq=args.groq, openrouter=args.openrouter, mixed=args.mixed, workspaces=args.workspaces, speech=args.speech, voice=args.voice, api_keys=args.api_keys, legacy_regeneration=args.legacy_regeneration, dashboard_loading=args.dashboard_loading, assistant=args.assistant), threaded=True, request_handler=QuietHandler)
    print(json.dumps({'url':f'http://127.0.0.1:{server.server_port}'}),flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
