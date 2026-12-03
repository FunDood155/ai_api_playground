"""Offline credential isolation, routing, atomic transitions and audio exception."""
import base64
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from contextlib import nullcontext
from io import BytesIO
import json
from threading import Barrier
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from key_fixture import KeyDatabase, authorization_client
from backend.model_fallback import AUTO_BACKUP_ORDER, MODEL_CATALOG, model_provider, resolve_model_attempts
from backend.user_api_keys import (UserKeyService, KeySettingsError, master_cipher, encrypt_key,
    decrypt_key, consent_prompt)
from backend.groq_audio_access import AudioAction, AudioAccessDenied, AudioFallbackAvailable, permission_denied
from support import load_test_app

MASTER=base64.urlsafe_b64encode(b'test'*8).decode()
KEY='synthetic-personal-provider-key-only'


def service(db=None, available=None):
    db=db or KeyDatabase()
    clients={p:Mock(configured=True) for p in ('gemini','groq','openrouter')}
    s=UserKeyService(lambda:db,lambda:clients,lambda p:p in (available if available is not None else clients),
        {'TARVX_API_KEY_MASTER_KEY':MASTER,'TARVX_API_KEYS_ACTIVATED':'1'})
    s.personal_client=authorization_client
    s.verification_client=lambda p,k:s.personal_client(p,k)
    return s,db,clients


def mutate(s,provider,action,**kwargs):
    return s.change(1,dict(provider=provider,action=action,revision=s.read(1).revision,**kwargs))


class EncryptionTests(TestCase):
    def test_unique_authenticated_ciphertext_and_owner_provider_binding(self):
        cipher=master_cipher(MASTER)
        values=[encrypt_key(cipher,1,'groq',KEY) for _ in range(20)]
        self.assertEqual(len(set(values)),20)
        for value in values:
            self.assertNotIn(KEY,value)
            self.assertEqual(decrypt_key(cipher,1,'groq',value),KEY)
        for uid,p,value in [(2,'groq',values[0]),(1,'gemini',values[0]),(1,'groq','v2.'+values[0][3:]),
                            (1,'groq',values[0][:-5]+'AAAA='),(1,'groq','plaintext')]:
            with self.subTest(uid=uid,p=p):
                with self.assertRaises(KeySettingsError):decrypt_key(cipher,uid,p,value)
        with self.assertRaises(KeySettingsError):decrypt_key(master_cipher(base64.urlsafe_b64encode(b'X'*32).decode()),1,'groq',values[0])

    def test_missing_invalid_master_and_key_bounds_never_reflect_values(self):
        for master in ['', 'PRIVATE master', base64.urlsafe_b64encode(b'X'*31).decode()]:
            with self.assertRaises(KeySettingsError) as caught:master_cipher(master)
            self.assertNotIn('PRIVATE',str(caught.exception))
        for key in ['', 'short', KEY+'\n', KEY+' ', 'x'*4097, 'é'*32, None, {}]:
            with self.assertRaises(KeySettingsError):encrypt_key(master_cipher(MASTER),1,'groq',key)


class SettingsTests(TestCase):
    def setUp(self):self.s,self.db,self.clients=service()

    def test_default_and_absent_migration_leave_app_chat_and_hide_management(self):
        state=self.s.read(1);self.assertEqual(state.eligible,list(AUTO_BACKUP_ORDER))
        legacy,legacy_db,_=service();legacy.environment.pop('TARVX_API_KEYS_ACTIVATED');legacy_db.installed=False;state=legacy.read(1)
        self.assertFalse(state.public()['management_ready']);self.assertEqual(state.eligible,list(AUTO_BACKUP_ORDER))
        with self.assertRaises(KeySettingsError):mutate(legacy,'groq','mode',mode='disabled')
        self.db.installed=True;self.db.failure=True
        with self.assertRaises(KeySettingsError):self.s.read(1)

    def test_activated_or_previously_seen_schema_loss_never_substitutes_app_sources(self):
        mutate(self.s,'groq','authorize',key=KEY);mutate(self.s,'groq','mode',mode='personal')
        self.db.installed=False
        with self.assertRaises(KeySettingsError):self.s.read(1)
        restarted,_,_=service(self.db)
        with self.assertRaises(KeySettingsError):restarted.read(1)
        self.s.environment.pop('TARVX_API_KEYS_ACTIVATED')
        with self.assertRaises(KeySettingsError):self.s.read(1)
        fresh,db,_=service();fresh.environment.pop('TARVX_API_KEYS_ACTIVATED')
        self.assertFalse(fresh.read(1).public()['management_ready'])
        with self.assertRaises(KeySettingsError):mutate(fresh,'groq','authorize',key=KEY)

    def test_authorize_selects_personal_and_get_never_returns_secret_or_ciphertext(self):
        view=mutate(self.s,'groq','authorize',key=KEY)
        self.assertEqual(view['providers']['groq']['mode'],'personal');self.assertTrue(view['providers']['groq']['saved'])
        ciphertext=self.db.rows[1,'groq']['ciphertext']
        self.assertNotIn(KEY,json.dumps(view));self.assertNotIn(ciphertext,json.dumps(view))
        self.assertNotIn('ciphertext',json.dumps(view));self.assertNotIn('version',json.dumps(view))
        self.assertFalse(self.s.read(2).public()['providers']['groq']['saved'])

    def test_personal_never_uses_app_client_and_wrong_master_does_not_substitute(self):
        mutate(self.s,'groq','authorize',key=KEY);mutate(self.s,'groq','mode',mode='personal')
        personal=Mock()
        with patch.object(self.s,'personal_client',return_value=personal) as factory:
            self.assertIs(self.s.read(1).client('groq'),personal);factory.assert_called_once_with('groq',KEY)
        self.s.environment={}
        state=self.s.read(1);self.assertFalse(state.usable('groq'));self.assertTrue(state.usable('gemini'))
        with self.assertRaises(KeySettingsError):state.client('groq')
        self.assertFalse(any(m.startswith('groq:') for m in state.eligible))
        self.assertEqual(state.rows['groq']['mode'],'personal')

    def test_save_replace_remove_versions_sources_and_old_snapshot(self):
        mutate(self.s,'groq','authorize',key=KEY);mutate(self.s,'groq','mode',mode='personal')
        before=self.s.read(1);revision=before.revision
        mutate(self.s,'groq','authorize',key=KEY+'-replacement')
        after=self.s.read(1);self.assertNotEqual(revision,after.revision)
        self.assertEqual(before.personal_key('groq'),KEY);self.assertEqual(after.personal_key('groq'),KEY+'-replacement')
        with self.assertRaises(KeySettingsError):mutate(self.s,'groq','remove',confirm_app=False)
        mutate(self.s,'groq','remove',confirm_app=True)
        self.assertEqual(self.s.read(1).rows['groq']['mode'],'app');self.assertFalse(self.s.read(1).rows['groq']['ciphertext'])
        self.assertNotEqual(consent_prompt('Draft',revision),consent_prompt('Draft',after.revision))

    def test_disable_retains_key_and_missing_app_source_cannot_become_last(self):
        mutate(self.s,'groq','authorize',key=KEY);mutate(self.s,'groq','mode',mode='disabled')
        self.assertEqual(self.s.read(1).personal_key('groq'),KEY)
        mutate(self.s,'openrouter','mode',mode='disabled')
        with self.assertRaises(KeySettingsError):mutate(self.s,'gemini','mode',mode='disabled')
        limited,_,_=service(available=['groq']);mutate(limited,'groq','authorize',key=KEY)
        with self.assertRaises(KeySettingsError):mutate(limited,'groq','mode',mode='disabled')
        no_app,_,_=service(available=['gemini']);mutate(no_app,'groq','authorize',key=KEY);mutate(no_app,'groq','mode',mode='personal')
        with self.assertRaises(KeySettingsError):mutate(no_app,'groq','remove',confirm_app=True)

    def test_explicit_atomic_save_and_select_bootstraps_without_any_app_key(self):
        s,db,_=service(available=[])
        mutate(s,'groq','authorize',key=KEY)
        self.assertEqual(s.read(1).rows['groq']['mode'],'personal')
        self.assertEqual(len(s.read(1).eligible),3)
        with self.assertRaises(KeySettingsError):mutate(s,'groq','remove',confirm_app=True)

    def test_personal_mode_requires_saved_and_mutations_reject_spoofed_fields(self):
        with self.assertRaises(KeySettingsError):mutate(self.s,'groq','mode',mode='personal')
        for change in [dict(provider='paid',action='mode',mode='app'),dict(provider='groq',action='mode',mode='bad'),
                       dict(provider='groq',action='authorize',key=KEY,user_id=2),dict(provider='groq',action='mode',mode='app',key=KEY)]:
            with self.assertRaises(KeySettingsError):self.s.change(1,dict(change,revision=self.s.read(1).revision))
        for uid in [True,0,'1',None,-1]:
            with self.assertRaises(KeySettingsError):self.s.read(uid)

    def test_concurrent_two_disables_keep_final_provider_and_stale_remove_cannot_win(self):
        mutate(self.s,'openrouter','mode',mode='disabled')
        revision=self.s.read(1).revision;barrier=Barrier(2);self.db.before_write=barrier.wait
        def disable(p):
            try:self.s.change(1,dict(provider=p,action='mode',mode='disabled',revision=revision));return True
            except KeySettingsError:return False
        with ThreadPoolExecutor(2) as pool:results=list(pool.map(disable,['groq','gemini']))
        self.assertEqual(sorted(results),[False,True]);self.assertTrue(self.s.read(1).eligible)
        self.db.before_write=None
        old=self.s.read(1).revision;mutate(self.s,'groq','authorize',key=KEY)
        with self.assertRaises(KeySettingsError):self.s.change(1,dict(provider='groq',action='remove',confirm_app=False,revision=old))
        self.assertEqual(self.s.read(1).personal_key('groq'),KEY)

    def test_exact_priority_filter_and_all_primary_positions_with_three_attempt_cap(self):
        expected=('groq:openai/gpt-oss-20b','openrouter:nvidia/nemotron-3.5-lightning:free',
            'groq:openai/gpt-oss-120b','groq:qwen/qwen3.8-27b','openrouter:baidu/ernie-5.5-flash-preview:free',
            'openrouter:particle-ai/particle-1:free','gemini-3.5-flash-lite','gemini-3.6-flash','gemini-3.8-flash')
        self.assertEqual(AUTO_BACKUP_ORDER,expected)
        for mask in range(1,8):
            active={p for i,p in enumerate(('gemini','groq','openrouter')) if mask & (1<<i)}
            eligible=[m for m in expected if model_provider(m) in active]
            for primary in eligible:
                backups=[m for m in eligible if m!=primary and model_provider(m)!='gemini']
                self.assertEqual(resolve_model_attempts(primary,'auto',eligible=eligible),[primary,*backups[:2]])
                all_backups=[m for m in expected[:6] if m!=primary]
                self.assertEqual(self.s.read(1).order(primary,'auto'),[primary,*all_backups[:2]])
                self.assertEqual(resolve_model_attempts(primary,'off',eligible=eligible),[primary])
        mutate(self.s,'groq','mode',mode='disabled')
        with self.assertRaises(KeySettingsError):self.s.read(1).client('groq')
        self.assertEqual(self.s.read(1).order('gemini-3.6-flash','custom',[expected[0]]),['gemini-3.6-flash'])

    def test_auxiliary_uses_one_highest_eligible_owner_source_without_history(self):
        mutate(self.s,'gemini','mode',mode='disabled')
        mutate(self.s,'groq','authorize',key=KEY);mutate(self.s,'groq','mode',mode='personal')
        personal=Mock();personal.generate.return_value=SimpleNamespace(text='Improved draft')
        from flask import Flask,session
        app=Flask(__name__);app.secret_key='synthetic'
        with app.test_request_context('/'):
            session['user_id']=1
            with patch.object(self.s,'personal_client',return_value=personal):
                self.s.auxiliary('Draft','Rewrite only',128,12000)
            personal.generate.assert_called_once_with([], 'Draft','Rewrite only',model_id=AUTO_BACKUP_ORDER[0],max_tokens=128,timeout=12.0)
            personal.generate.side_effect=TimeoutError()
            with self.assertRaises(TimeoutError):self.s.auxiliary('Draft')
        self.clients['groq'].generate.assert_not_called();self.clients['gemini'].models.generate_content.assert_not_called()


class TitleRoutingTests(TestCase):
    def setUp(self):
        from flask import Flask
        self.app = Flask(__name__)
        self.app.secret_key = 'synthetic'
        self.keys, self.db, self.clients = service()
        self.usage = Mock()
        self.usage.dispatch.return_value = nullcontext()
        self.keys.admit_usage = Mock(return_value=self.usage)

    def request_title(self, model=None):
        from flask import session
        from backend.conversation_titles import generate_title
        with self.app.test_request_context('/'):
            session['user_id'] = 1
            client = self.keys.title_client('title:synthetic')
            if model is not None:
                from google.genai import types
                return client.models.generate_content(model=model, contents='Synthetic prompt',
                                                      config=types.GenerateContentConfig())
            return generate_title(client, 'Synthetic prompt')

    def test_title_prefers_eligible_gemini_and_does_not_change_generic_auxiliary_order(self):
        from google.genai import types
        from backend.conversation_titles import TITLE_MODEL
        from flask import session
        gemini = self.clients['gemini'].models.generate_content
        gemini.return_value = types.GenerateContentResponse(candidates=[
            types.Candidate(finish_reason=types.FinishReason.STOP, content=types.Content(
                role='model', parts=[types.Part(text='\n“Project Planning”\n')],
            )),
        ])
        self.assertEqual(self.request_title(), 'Project Planning')
        gemini.assert_called_once()
        request = gemini.call_args.kwargs
        self.assertEqual(request['model'], TITLE_MODEL)
        self.assertEqual(request['config'].max_output_tokens, 128)
        self.assertEqual(request['config'].http_options.timeout, 12000)
        self.assertEqual(request['config'].http_options.retry_options.attempts, 1)
        self.assertIsNone(request['config'].safety_settings)
        self.usage.dispatch.assert_called_once_with('app', 'gemini', TITLE_MODEL, logical=False, phase='')
        self.keys.admit_usage.assert_called_once_with(1, 'title:synthetic')
        self.clients['groq'].generate.assert_not_called()
        with self.app.test_request_context('/'):
            session['user_id'] = 1
            self.keys.auxiliary('Synthetic draft')
        self.clients['groq'].generate.assert_called_once()
        self.assertEqual(self.clients['groq'].generate.call_args.kwargs['model_id'], AUTO_BACKUP_ORDER[0])

    def test_personal_gemini_key_has_precedence_for_title_model(self):
        from backend.conversation_titles import TITLE_MODEL
        mutate(self.keys, 'gemini', 'authorize', key=KEY)
        personal = Mock()
        personal.models.generate_content.return_value = SimpleNamespace(text='Project Planning')
        with patch.object(self.keys, 'personal_client', return_value=personal) as factory:
            self.assertEqual(self.request_title(), 'Project Planning')
        factory.assert_called_once_with('gemini', KEY)
        self.assertEqual(personal.models.generate_content.call_args.kwargs['model'], TITLE_MODEL)
        self.usage.dispatch.assert_called_once_with('personal', 'gemini', TITLE_MODEL, logical=False, phase='')
        self.clients['gemini'].models.generate_content.assert_not_called()

    def test_disabled_preference_uses_authorized_order_and_http_response_adapter(self):
        from backend.groq_provider import GroqProvider
        from backend.openrouter_provider import OpenRouterProvider
        from backend.model_fallback import GROQ_API_MODELS, OPENROUTER_API_MODELS
        mutate(self.keys, 'gemini', 'mode', mode='disabled')
        self.clients['groq'] = GroqProvider('synthetic')
        self.clients['openrouter'] = OpenRouterProvider('synthetic')
        for provider, model, adapter in (
            ('groq', AUTO_BACKUP_ORDER[0], GROQ_API_MODELS),
            ('openrouter', AUTO_BACKUP_ORDER[1], OPENROUTER_API_MODELS),
        ):
            wire_model = adapter[model]
            with self.subTest(provider=provider), patch('backend.' + provider + '_provider.build_opener') as opener:
                http = opener.return_value.open.return_value.__enter__.return_value
                http.status = 200
                for finish, refusal, expected in (('stop', None, 'Project Planning'), ('length', None, None),
                                                  ('stop', 'synthetic refusal', None)):
                    http.read.return_value = json.dumps({'model': wire_model, 'choices': [{
                        'finish_reason': finish, 'message': {
                            'role': 'assistant', 'content': '\n"Project Planning"\n', 'refusal': refusal,
                        },
                    }]}).encode()
                    with self.assertLogs('ai_playground.chat_titles', level='INFO') as logs:
                        self.assertEqual(self.request_title(), expected)
                    self.assertTrue(any(f'Selected provider {provider}, model {model}' in line for line in logs.output))
                    self.assertTrue(any('Provider finish reason: ' + finish.upper() in line for line in logs.output))
                    if refusal:
                        self.assertIn('Provider response was not final text', logs.output[-1])
                        self.assertNotIn(refusal, logs.output[-1])
                    opener.return_value.open.assert_called_once()
                    request = opener.return_value.open.call_args.args[0]
                    self.assertEqual(json.loads(request.data)['model'], wire_model)
                    self.assertEqual(opener.return_value.open.call_args.kwargs['timeout'], 12)
                    opener.return_value.open.reset_mock()
                if provider == 'groq':
                    opener.return_value.open.side_effect = HTTPError(
                        'https://synthetic.invalid', 503, 'private failure', {}, BytesIO(b'private body'),
                    )
                    with self.assertLogs('ai_playground.chat_titles', level='WARNING') as logs:
                        self.assertIsNone(self.request_title())
                    self.assertIn('GroqHTTPError, HTTP 503', logs.output[-1])
                    self.assertNotIn('private', logs.output[-1])
                    opener.return_value.open.assert_called_once()
            if provider == 'groq':
                self.db.rows[1, 'groq'] = dict(user_id=1, provider='groq', mode='disabled', version=1, ciphertext=None)
        self.clients['gemini'].models.generate_content.assert_not_called()

    def test_quota_block_never_calls_provider_or_selects_another_title_model(self):
        from backend.abuse_protection import QuotaBlocked
        self.usage.dispatch.side_effect = QuotaBlocked('provider_budget')
        with self.assertLogs('ai_playground.chat_titles', level='INFO') as logs:
            self.assertIsNone(self.request_title())
        self.assertIn('Admission blocked: provider_budget', logs.output[-1])
        self.usage.dispatch.assert_called_once()
        self.clients['gemini'].models.generate_content.assert_not_called()
        self.clients['groq'].generate.assert_not_called()
        self.clients['openrouter'].generate.assert_not_called()

    def test_missing_eligibility_and_unknown_model_are_handled_without_forcing_a_provider(self):
        self.keys.app_available = lambda provider: False
        with self.assertLogs('ai_playground.chat_titles', level='WARNING') as logs:
            self.assertIsNone(self.request_title())
        self.assertIn('no eligible title model', logs.output[-1])
        self.usage.dispatch.assert_not_called()
        self.keys.app_available = lambda provider: provider == 'groq'
        self.request_title('unlisted-model')
        self.assertEqual(self.clients['groq'].generate.call_args.kwargs['model_id'], AUTO_BACKUP_ORDER[0])
        self.clients['gemini'].models.generate_content.assert_not_called()


class AudioExceptionTests(TestCase):
    def test_classifier_accepts_only_documented_definitive_permission_denials(self):
        for code in ['model_permission_blocked_org','model_permission_blocked_project','invalid_api_key','rate_limit_exceeded',None]:
            for status in [400,401,403,404,429,500,502,503]:
                error=HTTPError('https://synthetic.invalid',status,'rejected',{},BytesIO(json.dumps({'error':{'code':code}}).encode()))
                self.assertEqual(permission_denied(error),status==403 and code in ['model_permission_blocked_org','model_permission_blocked_project'])
        for raw in [b'not json',b'x'*4097,b'{}',b'{"error":[]}']:
            self.assertFalse(permission_denied(HTTPError('https://synthetic.invalid',403,'rejected',{},BytesIO(raw))))

    def test_audio_fallback_needs_active_client_ack_and_has_one_action_budget(self):
        for operation,args in [('generate',('Speech',)),('transcribe',(b'Audio','audio/wav','auto'))]:
            primary=Mock(configured=True);app=Mock(configured=True)
            getattr(primary,operation).side_effect=AudioAccessDenied()
            action=AudioAction(primary,app,True,'revision')
            with self.assertRaises(AudioFallbackAvailable):getattr(action,operation)(*args)
            getattr(app,operation).assert_not_called()  # Stop/cancel never acknowledges.
            action.acknowledge_fallback();getattr(action,operation)(*args)
            getattr(app,operation).assert_called_once_with(*args)
            getattr(app,operation).side_effect=AudioAccessDenied()
            with self.assertRaises(AudioAccessDenied):getattr(action,operation)(*args)
            with self.assertRaises(AudioAccessDenied):action.acknowledge_fallback()

    def test_ambiguous_errors_never_offer_fallback_and_disabled_chat_uses_app_audio(self):
        for failure in [TimeoutError(),ValueError(),RuntimeError(),OSError()]:
            primary=Mock(configured=True);primary.generate.side_effect=failure;app=Mock(configured=True)
            with self.assertRaises(type(failure)):AudioAction(primary,app,True,'r').generate('Hello')
            app.generate.assert_not_called()
        s,db,clients=service();mutate(s,'groq','authorize',key=KEY);mutate(s,'groq','mode',mode='disabled')
        from flask import Flask,session
        app=Flask(__name__);app.secret_key='synthetic'
        with app.test_request_context('/'):
            session['user_id']=1
            with patch.object(s,'personal_client') as personal:
                action=s.audio('speech',clients['groq']);action.generate('Hello')
                personal.assert_not_called()
        clients['groq'].generate.assert_called_once_with('Hello')


class KeyRouteTests(TestCase):
    @classmethod
    def setUpClass(cls):cls.module=load_test_app()
    def setUp(self):
        self.s,self.db,self.clients=service()
        self.module.key_service.database=self.s.database
        self.module.key_service.environment=self.s.environment
        self.module.key_service.app_available=self.s.app_available
        self.module.key_service.personal_client=authorization_client
        self.module.key_service.verification_client=lambda p,k:self.module.key_service.personal_client(p,k)
        self.user=self.module.app.test_client()
        with self.user.session_transaction() as session:session.update(user_id=1,dashboard_csrf='synthetic-token')
    def post(self,**data):return self.user.post('/account/api-keys',json=data,headers={'X-CSRF-Token':'synthetic-token'})
    def test_auth_csrf_owner_scope_write_only_and_private_headers(self):
        self.assertEqual(self.module.app.test_client().get('/account/api-keys').status_code,401)
        self.assertEqual(self.user.post('/account/api-keys',json={}).status_code,403)
        view=self.user.get('/account/api-keys?user_id=2');self.assertEqual(view.status_code,200)
        self.assertIn('no-store',view.headers['Cache-Control'])
        r=self.post(provider='groq',action='authorize',key=KEY,revision=view.json['revision'])
        self.assertEqual(r.status_code,200,r.json)
        for response in [r,self.user.get('/account/api-keys')]:
            self.assertNotIn(KEY,response.get_data(as_text=True));self.assertNotIn('ciphertext',response.get_data(as_text=True))
        with self.user.session_transaction() as session:session['user_id']=2
        self.assertFalse(self.user.get('/account/api-keys').json['providers']['groq']['saved'])
    def test_stale_revision_spoofing_tls_and_oversize_reject_without_writes(self):
        self.assertEqual(self.post(provider='groq',action='mode',mode='disabled',revision='bad').status_code,409)
        self.assertEqual(self.post(user_id=2,provider='groq',action='authorize',key=KEY,revision=self.s.read(1).revision).status_code,409)
        old=self.module.app.config['APP_ENV'];self.module.app.config['APP_ENV']='production'
        try:self.assertEqual(self.post(provider='groq',action='authorize',key=KEY,revision=self.s.read(1).revision).status_code,403)
        finally:self.module.app.config['APP_ENV']=old
        self.assertEqual(self.user.post('/account/api-keys',data='X'*12289,headers={'X-CSRF-Token':'synthetic-token'},content_type='application/json').status_code,413)
        self.assertEqual(self.db.rows,{})

class AudioAcknowledgementRoutes(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module=load_test_app({'SUPABASE_PUBLISHABLE_KEY':'sb_publishable_test'})
        # The voice route retains this synthetic Storage client when the test
        # swaps the database object for its isolated ExchangeDatabase fixture.
        cls.voice_storage=cls.module.supabase
    def setUp(self):
        from exchange_fixture import ExchangeDatabase
        from backend.read_aloud import digest
        self.s,self.keys,_=service()
        mutate(self.s,'groq','authorize',key=KEY);mutate(self.s,'groq','mode',mode='personal')
        self.module.key_service.database=self.s.database;self.module.key_service.environment=self.s.environment
        self.db=self.module.supabase=ExchangeDatabase()
        self.db.records['conversations']=[dict(id=i,user_id=i,title='Chat',model_id='gemini-3.6-flash',fallback_mode='off',fallback_models=[]) for i in [1,2]]
        self.db.records['messages']=[dict(id=1,conversation_id=1,role='user',status='completed',content='Question',verified_prompt=True,managed_prompt=True),dict(id=2,conversation_id=1,role='ai',content='Hello world.',status=None,reply_to_message_id=1)]
        self.base=dict(message_id='2',content_digest=digest('Hello world.'))
        self.user=self.module.app.test_client()
        with self.user.session_transaction() as session:session.update(user_id=1,dashboard_csrf='test-token')
        self.personal=Mock(configured=True);self.personal.generate.side_effect=AudioAccessDenied();self.personal.transcribe.side_effect=AudioAccessDenied()
        self.app_speech=self.module.speech_client=Mock(configured=True)
        from test_read_aloud import wav_bytes
        self.app_speech.generate.return_value=wav_bytes()
        self.app_voice=self.module.transcription_client=Mock(configured=True)
        self.app_voice.transcribe.return_value=dict(text='Transcript',model_used='whisper-large-v3-turbo')
        bucket=self.voice_storage.storage.from_.return_value
        bucket.reset_mock()
        bucket.create_signed_upload_url.return_value={'token':'signed-token'}
        from test_voice_input import audio_wav
        bucket.download.return_value=audio_wav()
        bucket.remove.return_value={}
        self.module.app.extensions['voice_input_guard'].entries.clear()
    def speech(self,body):
        return self.user.post('/conversation/1/read-aloud',json=body,headers={'X-CSRF-Token':'test-token'})
    def voice(self,token=None,audio=None):
        from test_voice_input import audio_wav
        raw=audio or audio_wav()
        plan=self.user.post('/audio/upload-url',json={'mode':'auto'},headers={'X-CSRF-Token':'test-token'})
        if plan.status_code!=200:return plan
        bucket=self.voice_storage.storage.from_.return_value
        bucket.download.return_value=raw
        data={'id':plan.json['id'],'mode':'auto'}
        if token is not None:data['fallback_token']=token
        return self.user.post('/audio/transcribe',json=data,headers={'X-CSRF-Token':'test-token','X-Recording-Mime':'audio/wav'})
    def test_tts_denial_has_no_app_call_until_ack_and_chunk_is_single_use(self):
        with patch('backend.user_api_keys.GroqSpeech',return_value=self.personal):
            plan=self.speech(self.base);self.assertEqual(plan.status_code,200)
            chunk=dict(self.base,playback_id=plan.json['playback_id'],chunk_index=0)
            denied=self.speech(chunk);self.assertEqual(denied.status_code,403);self.assertIs(denied.json['audio_fallback'],True)
            self.app_speech.generate.assert_not_called()
            acknowledged=self.speech(dict(chunk,app_fallback=True));self.assertEqual(acknowledged.status_code,200)
            self.assertEqual(self.speech(dict(chunk,app_fallback=True)).status_code,409)
        self.personal.generate.assert_called_once();self.app_speech.generate.assert_called_once()
    def test_tts_key_change_rejects_ack_and_denial_cannot_resume_with_regular_chunk(self):
        with patch('backend.user_api_keys.GroqSpeech',return_value=self.personal):
            plan=self.speech(self.base);chunk=dict(self.base,playback_id=plan.json['playback_id'],chunk_index=0)
            self.assertEqual(self.speech(chunk).status_code,403)
            mutate(self.s,'groq','authorize',key=KEY+'-changed')
            self.assertEqual(self.speech(dict(chunk,app_fallback=True)).status_code,409)
        self.app_speech.generate.assert_not_called()
    def test_stt_fallback_token_binds_upload_revision_owner_and_consumes_once(self):
        with patch('backend.user_api_keys.GroqTranscription',return_value=self.personal):
            denied=self.voice();self.assertEqual(denied.status_code,403);token=denied.json['audio_fallback']
            self.app_voice.transcribe.assert_not_called()
            self.assertEqual(self.voice(token).status_code,200)
            self.assertEqual(self.voice(token).status_code,409)
        self.personal.transcribe.assert_called_once();self.app_voice.transcribe.assert_called_once()
    def test_stt_changed_audio_or_settings_cannot_use_fallback(self):
        from test_voice_input import audio_wav
        with patch('backend.user_api_keys.GroqTranscription',return_value=self.personal):
            denied=self.voice();self.assertEqual(self.voice(denied.json['audio_fallback'],audio_wav(200)).status_code,409)
            denied=self.voice();mutate(self.s,'groq','authorize',key=KEY+'-changed')
            self.assertEqual(self.voice(denied.json['audio_fallback']).status_code,409)
        self.app_voice.transcribe.assert_not_called()


class OwnerRoutingIntegration(TestCase):
    def setUp(self):
        from exchange_fixture import ExchangeDatabase
        self.module=load_test_app();self.keys=KeyDatabase();self.module.key_service.database=lambda:self.keys
        self.module.key_service.environment={'TARVX_API_KEY_MASTER_KEY':MASTER,'TARVX_API_KEYS_ACTIVATED':'1'}
        self.module.key_service.app_available=lambda provider:True
        self.db=self.module.supabase=ExchangeDatabase()
        self.db.records['conversations']=[dict(id=i,user_id=i,title='Chat',model_id='gemini-3.6-flash',fallback_mode='off',fallback_models=[]) for i in [1,2]]
        self.db.records['messages']=[]
        self.created=[]
        def factory(provider,key):
            self.created.append((provider,key));client=authorization_client(provider,key)
            client.chat.return_value.send_message.return_value=SimpleNamespace(text='Safe response')
            client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Safe response')
            return client
        self.module.key_service.personal_client=factory
        self.module.key_service.verification_client=factory
        for uid in [1,2]:
            for p in ['gemini','groq','openrouter']:
                self.module.key_service.change(uid,dict(provider=p,action='authorize',key=KEY+str(uid),revision=self.module.key_service.read(uid).revision))
                self.module.key_service.change(uid,dict(provider=p,action='mode',mode='personal',revision=self.module.key_service.read(uid).revision))
        self.created.clear()
    def test_all_nine_model_dispatches_use_only_current_owners_personal_credentials(self):
        from flask import session
        for uid in [1,2]:
            for model in MODEL_CATALOG:
                with self.subTest(uid=uid,model=model),self.module.app.test_request_context('/'):
                    session['user_id']=uid
                    self.module.create_conversation_chat(uid,uid,model).send_message('Owned prompt')
                    self.assertEqual(self.created[-1],(model_provider(model),KEY+str(uid)))
        with self.assertRaises(PermissionError):self.module.create_conversation_chat(2,1,'gemini-3.6-flash')
    def test_disabled_and_stale_requests_reject_before_provider_and_keep_records(self):
        from flask import session
        state=self.module.key_service
        user=self.module.app.test_client()
        with user.session_transaction() as session:session.update(user_id=1,dashboard_csrf='test-token')
        old=state.read(1).revision
        state.change(1,dict(provider='groq',action='mode',mode='disabled',revision=old))
        before=deepcopy(self.db.records)
        response=user.post('/',data=dict(conversation_id='1',prompt='Keep',model_id='gemini-3.6-flash',credential_revision=old,csrf_token='test-token'))
        self.assertEqual(response.status_code,409);self.assertEqual(self.db.records,before)
        with self.module.app.test_request_context('/'):
            session['user_id']=1
            with self.assertRaises(Exception):self.module.create_conversation_chat(1,1,AUTO_BACKUP_ORDER[0])
        self.assertEqual(self.created,[])

    def test_file_consent_cannot_survive_credential_change_even_when_model_order_matches(self):
        from uuid import uuid4
        from backend.workspace_service import WorkspaceService
        from workspace_fixture import WorkspaceFixture
        fixture=WorkspaceFixture(self.db)
        self.module.workspace_service=WorkspaceService(True,fixture)
        fid=self.module.workspace_service.save_file(1,b'PRIVATE FILE','notes.md',None,str(uuid4()))['id']
        user=self.module.app.test_client()
        with user.session_transaction() as session:session.update(user_id=1,dashboard_csrf='test-token')
        service=self.module.key_service;old=service.read(1).revision
        body=dict(routing_revision=1,cid=1,file_id=fid,expected_project_id=None,prompt='Question',order=['gemini-3.6-flash'],consent=True,credential_revision=old)
        headers={'X-CSRF-Token':'test-token'}
        granted=user.post('/workspace/grant',json=body,headers=headers)
        self.assertEqual(granted.status_code,200,granted.json)
        service.change(1,dict(provider='groq',action='authorize',key=KEY+'-replacement',revision=old))
        self.assertEqual(user.post('/workspace/grant',json=body,headers=headers).status_code,409)
        with patch.object(self.module,'create_conversation_chat') as outbound:
            result=user.post('/',data=dict(conversation_id='1',model_id='gemini-3.6-flash',prompt='Question',
                workspace_grant=granted.json['grant'],routing_revision='1',confirmed_models=['gemini-3.6-flash'],credential_revision=service.read(1).revision),headers=headers)
            self.assertEqual(result.status_code,409,result.json);outbound.assert_not_called()
        self.assertTrue(fixture.grants[granted.json['grant']]['used'])
        self.assertEqual(self.db.records['messages'],[])
