"""Offline authorization gate, immutable failures, legacy proof and retry boundaries."""
from copy import deepcopy
from types import SimpleNamespace as NS
from unittest import TestCase
from unittest.mock import Mock, patch
from google.genai.errors import APIError
from backend.groq_provider import GroqHTTPError
from backend.personal_key_authorization import authorize, AuthorizationError, AuthorizationLimiter, verified_response, PROMPT
from backend.user_api_keys import encrypt_key, encrypt_authorized_key, credential_envelope, KeySettingsError, master_cipher
from key_fixture import authorization_client
from test_user_api_keys import service, mutate, KEY, MASTER
from backend.model_fallback import AUTO_BACKUP_ORDER, model_provider, friendly_model_error

class AuthorizationTests(TestCase):
    def test_each_provider_uses_only_own_first_priority_model_and_synthetic_prompt(self):
        for provider in ('gemini','groq','openrouter'):
            with self.subTest(provider=provider):
                client=authorization_client(provider,KEY);factory=Mock(return_value=client)
                expected=next(m for m in AUTO_BACKUP_ORDER if model_provider(m)==provider)
                self.assertEqual(authorize(provider,KEY,factory),expected)
                factory.assert_called_once_with(provider,KEY)
                call=(client.models.generate_content if provider=='gemini' else client.generate)
                self.assertEqual(call.call_count,1)
                if provider=='gemini':
                    self.assertEqual(call.call_args.kwargs['contents'],PROMPT)
                    config=call.call_args.kwargs['config'];self.assertEqual(config.http_options.retry_options.attempts,1)
                    self.assertEqual(config.http_options.timeout,8000);client.close.assert_called_once()
                else:
                    self.assertEqual(call.call_args.args,([],PROMPT))
                    self.assertEqual(call.call_args.kwargs['timeout'],8)

    def test_only_definitive_unprocessed_model_denials_advance(self):
        for provider,error in [('groq',GroqHTTPError(403,model_rejected=True)),
                ('gemini',APIError(404,{'error':{'status':'NOT_FOUND'}}))]:
            client=authorization_client(provider,KEY)
            call=client.models.generate_content if provider=='gemini' else client.generate
            original=call.side_effect;count=[0]
            def result(*a,**kw):
                count[0]+=1
                if count[0]==1:raise error
                return original(*a,**kw)
            call.side_effect=result
            models=[m for m in AUTO_BACKUP_ORDER if model_provider(m)==provider]
            self.assertEqual(authorize(provider,KEY,lambda *_:client),models[1]);self.assertEqual(count[0],2)
        client=authorization_client('groq',KEY);client.generate.side_effect=GroqHTTPError(403,model_rejected=True)
        with self.assertRaises(AuthorizationError):authorize('groq',KEY,lambda *_:client)
        self.assertEqual(client.generate.call_count,3)

    def test_ambiguous_errors_stop_without_next_model_or_save(self):
        for error in [GroqHTTPError(n) for n in (401,403,404,429,500,503)]+[TimeoutError(),OSError(),ValueError('PRIVATE key'),RuntimeError('PRIVATE')]:
            with self.subTest(error=type(error).__name__,code=getattr(error,'code',None)):
                s,db,_=service();mutate(s,'groq','authorize',key=KEY);before=deepcopy(db.rows)
                client=authorization_client('groq',KEY);client.generate.side_effect=error;s.personal_client=lambda *_:client
                with self.assertRaises(AuthorizationError) as caught:mutate(s,'groq','authorize',key=KEY+'new')
                self.assertNotIn('PRIVATE',str(caught.exception));self.assertEqual(db.rows,before)
                self.assertEqual(client.generate.call_count,1)

    def test_malformed_refusal_reasoning_and_incomplete_never_verify(self):
        model=AUTO_BACKUP_ORDER[0]
        for field,value in [('text',''),('text','Reasoning only'),('model_version','other'),('finish_reason','length'),('authorization_final',False)]:
            client=authorization_client('groq',KEY);response=client.generate(model_id=model);setattr(response,field,value)
            client.generate.reset_mock();client.generate.side_effect=None;client.generate.return_value=response
            with self.assertRaises(AuthorizationError):authorize('groq',KEY,lambda *_:client)
            self.assertEqual(client.generate.call_count,1)
        model=next(m for m in AUTO_BACKUP_ORDER if model_provider(m)=='gemini')
        for field,value in [('finish_reason','SAFETY'),('finish_reason','MAX_TOKENS'),('content',NS(role='model',parts=[NS(text='TARVX_OK',thought=True)])),('content',NS(role='model',parts=[NS(text='TARVX_OK',function_call={})]))]:
            response=authorization_client('gemini',KEY).models.generate_content(model=model)
            setattr(response.candidates[0],field,value);self.assertFalse(verified_response(response,model))

    def test_legacy_stored_but_blocked_then_explicitly_reauthorized(self):
        s,db,_=service();db.rows[1,'groq']=dict(user_id=1,provider='groq',version=1,mode='personal',ciphertext=encrypt_key(master_cipher(MASTER),1,'groq',KEY))
        before=deepcopy(db.rows);state=s.read(1)
        self.assertTrue(state.public()['providers']['groq']['verification_needed']);self.assertFalse(state.usable('groq'))
        with self.assertRaises(KeySettingsError):state.personal_key('groq')
        with self.assertRaises(KeySettingsError):mutate(s,'groq','mode',mode='personal')
        self.assertEqual(before,db.rows)
        view=mutate(s,'groq','reauthorize');self.assertTrue(view['providers']['groq']['authorized'])
        self.assertEqual(s.read(1).personal_key('groq'),KEY)

    def test_authorization_proof_is_owner_provider_bound_and_fits_installed_schema(self):
        cipher=master_cipher(MASTER);model=AUTO_BACKUP_ORDER[0]
        value=encrypt_authorized_key(cipher,1,'groq','x'*4096,model)
        self.assertLess(len(value),6000);self.assertEqual(credential_envelope(cipher,1,'groq',value),('x'*4096,model))
        for uid,provider in [(2,'groq'),(1,'gemini')]:
            with self.assertRaises(KeySettingsError):credential_envelope(cipher,uid,provider,value)
        chosen='{"authorized":true,"key":"synthetic-key"}'
        self.assertEqual(credential_envelope(cipher,1,'groq',encrypt_key(cipher,1,'groq',chosen)),(chosen,None))

    def test_stale_revision_after_provider_and_old_save_bypass_are_blocked(self):
        s,db,_=service();client=authorization_client('groq',KEY);generate=client.generate.side_effect
        def response(*a,**kw):
            mutate(s,'gemini','mode',mode='disabled');return generate(*a,**kw)
        client.generate.side_effect=response;s.personal_client=lambda *_:client
        with self.assertRaises(KeySettingsError):mutate(s,'groq','authorize',key=KEY)
        self.assertNotIn((1,'groq'),db.rows)
        for fields in [dict(action='save',key=KEY),dict(action='authorize',key=KEY,verified=True),dict(action='authorize',key=KEY,model='paid')]:
            with self.assertRaises(KeySettingsError):s.change(1,dict(provider='groq',revision=s.read(1).revision,**fields))

    def test_missing_master_blocks_outbound_and_unknown_write_is_truthful(self):
        s,db,_=service();factory=Mock();s.personal_client=factory;s.environment['TARVX_API_KEY_MASTER_KEY']=''
        with self.assertRaises(KeySettingsError):mutate(s,'groq','authorize',key=KEY)
        factory.assert_not_called()
        s,db,_=service();original=db.rpc
        def rpc(*args):
            query=original(*args);execute=query.execute
            def ack_lost():execute();raise TimeoutError()
            query.execute=ack_lost;return query
        db.rpc=rpc
        with self.assertRaisesRegex(KeySettingsError,'outcome could not be confirmed'):mutate(s,'groq','authorize',key=KEY)
        self.assertEqual(s.read(1).personal_key('groq'),KEY)

    def test_account_inflight_and_rate_limit_release_without_retries(self):
        limiter=AuthorizationLimiter()
        with limiter.claim(1):
            with self.assertRaises(AuthorizationError):
                with limiter.claim(1):pass
        for _ in range(4):
            with limiter.claim(1):pass
        with self.assertRaises(AuthorizationError):
            with limiter.claim(1):pass
        with limiter.claim(2):pass

    def test_gemini_structured_invalid_key_targets_personal_chat_only(self):
        from backend.model_fallback import run_model_fallback, ModelAttemptsFailed
        error=APIError(400,{'error':{'details':[{'@type':'type.googleapis.com/google.rpc.ErrorInfo','reason':'API_KEY_INVALID'}]}})
        model=next(m for m in AUTO_BACKUP_ORDER if model_provider(m)=='gemini')
        invoke=Mock(side_effect=error)
        with self.assertRaises(ModelAttemptsFailed) as caught:run_model_fallback([model],invoke)
        message,status=friendly_model_error(caught.exception,personal_providers={'gemini'})
        self.assertEqual(status,403);self.assertIn('Your personal Gemini API key was rejected',message)
        self.assertIn('Review My API Keys',message)
        self.assertNotIn('personal',friendly_model_error(caught.exception)[0]);invoke.assert_called_once()
        for code in (403,429,500):
            invoke=Mock(side_effect=APIError(code,{}))
            with self.assertRaises(ModelAttemptsFailed) as caught:run_model_fallback([model],invoke)
            self.assertNotIn('personal',friendly_model_error(caught.exception,personal_providers={'gemini'})[0])

    def test_real_adapter_parsing_authorization_refusals_and_bounded_error_codes(self):
        from io import BytesIO
        import json
        from urllib.error import HTTPError
        from backend.provider_error_policy import http_error_flags
        from backend.groq_provider import GroqProvider
        from backend.openrouter_provider import OpenRouterProvider
        from backend.model_fallback import OPENROUTER_API_MODELS, GROQ_API_MODELS
        for provider,adapter,mapping in [('groq',GroqProvider,GROQ_API_MODELS),('openrouter',OpenRouterProvider,OPENROUTER_API_MODELS)]:
            first=next(m for m in AUTO_BACKUP_ORDER if model_provider(m)==provider)
            for change in ({},{'refusal':'Denied'},{'function_call':{'name':'tool'}},{'tool_calls':[{'id':'tool'}]}):
                message=dict(role='assistant',content='TARVX_OK',**change)
                response=Mock(status=200);response.read.return_value=json.dumps(dict(model=mapping[first],choices=[dict(finish_reason='stop',message=message)])).encode()
                response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
                opener=Mock();opener.open.return_value=response
                with patch(f'backend.{provider}_provider.build_opener',return_value=opener):
                    if change:
                        with self.assertRaises(AuthorizationError):authorize(provider,KEY,lambda *_:adapter(KEY))
                    else:self.assertEqual(authorize(provider,KEY,lambda *_:adapter(KEY)),first)
                self.assertEqual(opener.open.call_count,1)
                body=json.loads(opener.open.call_args.args[0].data)
                self.assertEqual(body['messages'],[dict(role='user',content=PROMPT)])
                self.assertEqual(opener.open.call_args.args[0].get_header('User-agent'),'TARVX/1.0')
        for code in (401,403,404,429,500):
            for payload in (b'not json',b'x'*8193,b'{"error":{"code":"model_permission_blocked_org"}}'):
                error=HTTPError('https://synthetic.invalid',code,'PRIVATE',{},BytesIO(payload))
                self.assertEqual(http_error_flags(error,'groq'),code==403 and payload.endswith(b'org"}}'))

    def test_gemini_sdk_transport_caps_body_rejects_redirects_and_uses_submitted_key(self):
        import httpx,json
        from backend.personal_key_authorization import AuthorizationTransport, MAX_GEMINI_RESPONSE_BYTES, gemini_authorization_client
        model=next(m for m in AUTO_BACKUP_ORDER if model_provider(m)=='gemini')
        valid=dict(modelVersion=model,candidates=[dict(finishReason='STOP',content=dict(role='model',parts=[dict(text='TARVX_OK')]))])
        for mode in ('valid','oversize','redirect','compressed','error'):
            calls=[]
            class Stream(httpx.SyncByteStream):
                def __iter__(self):
                    yield b'x'*MAX_GEMINI_RESPONSE_BYTES;yield b'oversize'
            def handler(request):
                calls.append(request)
                if mode=='oversize':return httpx.Response(200,stream=Stream())
                if mode=='redirect':return httpx.Response(307,headers={'location':'https://untrusted.invalid'})
                if mode=='compressed':return httpx.Response(200,headers={'content-encoding':'gzip'},content=b'not gzip')
                if mode=='error':return httpx.Response(401,json={'error':{'code':401,'message':'PRIVATE'}})
                return httpx.Response(200,json=valid)
            transport=AuthorizationTransport(httpx.MockTransport(handler))
            with patch('backend.personal_key_authorization.AuthorizationTransport',return_value=transport):
                if mode=='valid':self.assertEqual(authorize('gemini',KEY,lambda p,k:gemini_authorization_client(k)),model)
                else:
                    with self.assertRaises(AuthorizationError):authorize('gemini',KEY,lambda p,k:gemini_authorization_client(k))
            self.assertEqual(len(calls),1)
            request=calls[0];self.assertEqual(request.headers['x-goog-api-key'],KEY)
            self.assertEqual(request.headers['accept-encoding'],'identity')
            self.assertEqual(request.url.host,'generativelanguage.googleapis.com')
            self.assertEqual(json.loads(request.content)['contents'][0]['parts'],[dict(text=PROMPT)])
