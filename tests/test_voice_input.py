"""Whisper upload, transport and privacy tests; synthetic audio/keys, no live calls."""
import io
import json
import wave
from email.message import Message
from unittest import TestCase
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError
from werkzeug.datastructures import MultiDict
from groq_transcription import (GroqTranscription, TranscriptionError, MODELS, ENDPOINT,
                                MAX_AUDIO, MAX_RESPONSE, audio_format)
from groq_provider import NoRedirects
from voice_input import UploadGuard, MemoryAudioRequest
from support import load_test_app


def audio_wav(size=100):
    output=io.BytesIO()
    with wave.open(output,'wb') as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(24000);wav.writeframes(b'\0\0'*size)
    return output.getvalue()


def webm():return b'\x1aE\xdf\xa3'+b'webm'+b'\0'*20+b'A_OPUS'+b'\x1fC\xb6u'+b'\x81\x82audio'


def ogg():
    payload=b'OpusHead'+b'\0'*12
    return b'OggS'+b'\0'*22+b'\x01'+bytes([len(payload)])+payload


def mp4():
    def box(kind,data):return (8+len(data)).to_bytes(4,'big')+kind+data
    return box(b'ftyp',b'isom\0\0\0\0isom')+box(b'moov',b'synthetic')+box(b'mdat',b'audio')


def transport(result=None,raw=None,mime='application/json',status=200):
    response=Mock();response.status=status;response.headers=Message();response.headers['Content-Type']=mime
    response.read.return_value=raw if raw is not None else json.dumps(result if result is not None else {'text':'Hello voice'}).encode()
    response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
    opener=Mock();opener.open.return_value=response;return opener


class WhisperTransport(TestCase):
    def test_exact_two_models_single_request_multipart_and_no_translation(self):
        self.assertEqual(MODELS,{'auto':'whisper-large-v3-turbo','fast':'whisper-large-v3-turbo','accuracy':'whisper-large-v3'})
        for mode,model in MODELS.items():
            opener=transport({'text':'வணக்கம் <b>voice</b>'})
            with patch('groq_transcription.build_opener',return_value=opener) as factory:
                result=GroqTranscription('synthetic-whisper').transcribe(audio_wav(),'audio/wav',mode)
            self.assertEqual(result,dict(text='வணக்கம் <b>voice</b>',model_used=model))
            self.assertEqual(opener.open.call_count,1);self.assertIsInstance(factory.call_args.args[0],NoRedirects)
            request=opener.open.call_args.args[0]
            self.assertEqual(request.full_url,ENDPOINT);self.assertEqual(request.get_method(),'POST')
            self.assertEqual(request.get_header('Authorization'),'Bearer synthetic-whisper');self.assertEqual(request.get_header('User-agent'),'TARVX/1.0')
            self.assertTrue(request.get_header('Content-type').startswith('multipart/form-data; boundary=tarvx-'))
            body=request.data
            self.assertEqual(body.count(b'Content-Disposition:'),3)
            self.assertIn(('\r\n\r\n'+model+'\r\n').encode(),body);self.assertIn(b'name="response_format"\r\n\r\njson',body)
            self.assertIn(b'filename="recording.wav"',body);self.assertIn(b'Content-Type: audio/wav',body)
            self.assertIn(audio_wav(),body);self.assertNotIn(b'name="language"',body)
            self.assertEqual(opener.open.call_args.kwargs,{'timeout':60})
            self.assertEqual(opener.open.return_value.read.call_args.args,(MAX_RESPONSE+1,))

    def test_supported_container_signatures_and_truncated_or_forged_media(self):
        for data,mime,ext in [(audio_wav(),'audio/wav','wav'),(audio_wav(),'audio/x-wav','wav'),(webm(),'audio/webm','webm'),(ogg(),'audio/ogg','ogg'),(mp4(),'audio/mp4','mp4')]:
            self.assertEqual(audio_format(data,mime),ext)
            self.assertEqual(GroqTranscription('synthetic').configured,True)
        for data,mime in [(b'','audio/wav'),(b'PRIVATE','audio/webm'),(audio_wav()[:-1],'audio/wav'),(ogg()[:-1],'audio/ogg'),(mp4()[:-1],'audio/mp4'),(webm().replace(b'\x1fC\xb6u',b'xxxx'),'audio/webm'),(audio_wav(),'application/json')]:
            with patch('groq_transcription.build_opener') as outbound:
                with self.assertRaises(TranscriptionError):GroqTranscription('synthetic').transcribe(data,mime,'auto')
                outbound.assert_not_called()

    def test_bad_mode_missing_key_oversized_audio_never_send(self):
        with patch('groq_transcription.build_opener') as outbound:
            for mode in ('whisper-large-v3','other',None,[]):
                with self.assertRaises(TranscriptionError):GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav',mode)
            with self.assertRaises(TranscriptionError):GroqTranscription(None).transcribe(audio_wav(),'audio/wav','auto')
            with self.assertRaises(TranscriptionError):GroqTranscription('synthetic').transcribe(b'x'*(MAX_AUDIO+1),'audio/webm','auto')
            outbound.assert_not_called()

    def test_http_errors_are_differentiated_private_and_never_retried(self):
        for code in (400,401,403,404,413,415,422,429,500,502,503,504,302,307):
            opener=Mock();opener.open.side_effect=HTTPError(ENDPOINT,code,'PRIVATE SECRET',{},io.BytesIO(b'PRIVATE AUDIO'))
            with patch('groq_transcription.build_opener',return_value=opener):
                with self.assertRaises(TranscriptionError) as caught:GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','auto')
            self.assertEqual(opener.open.call_count,1);self.assertNotIn('PRIVATE',str(caught.exception))
            self.assertEqual(caught.exception.outcome,'unknown' if code in (504,302,307) else 'rejected')
            if code==429:self.assertEqual(caught.exception.status,429)

    def test_invalid_responses_silence_unicode_limits_and_transport_uncertainty(self):
        for result in ({},[],{'text':None},{'text':{}},{'text':'x'*32001},{'text':'x\0PRIVATE'},{'text':'\ud800'}, {'text':'🙂'*16001}):
            opener=transport(result)
            with patch('groq_transcription.build_opener',return_value=opener):
                with self.assertRaises(TranscriptionError) as caught:GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','accuracy')
            self.assertEqual(caught.exception.outcome,'unknown');self.assertNotIn('PRIVATE',str(caught.exception))
        for result in ({'text':''},{'text':'  \n '}):
            with patch('groq_transcription.build_opener',return_value=transport(result)):
                with self.assertRaises(TranscriptionError) as caught:GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','fast')
            self.assertEqual(caught.exception.status,422)
        for opener in [transport(raw=b'not JSON'),transport(raw=b'x'*(MAX_RESPONSE+1)),transport(mime='text/html')]:
            with patch('groq_transcription.build_opener',return_value=opener):
                with self.assertRaises(TranscriptionError):GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','auto')
            self.assertEqual(opener.open.call_count,1)
        for error in (TimeoutError('PRIVATE'),URLError('PRIVATE')):
            opener=Mock();opener.open.side_effect=error
            with patch('groq_transcription.build_opener',return_value=opener):
                with self.assertRaises(TranscriptionError) as caught:GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','auto')
            self.assertEqual(caught.exception.outcome,'unknown');self.assertEqual(opener.open.call_count,1)


class VoiceGuardTests(TestCase):
    def test_active_global_user_limit_expiry_and_independent_accounts(self):
        guard=UploadGuard()
        with patch('voice_input.monotonic',return_value=100) as clock:
            guard.claim(1)
            with self.assertRaises(TranscriptionError) as caught:guard.claim(1)
            self.assertEqual(caught.exception.status,409);guard.finish(1)
            for _ in range(5):guard.claim(1);guard.finish(1)
            with self.assertRaises(TranscriptionError) as caught:guard.claim(1)
            self.assertEqual(caught.exception.status,429)
            for uid in (2,3,4,5):guard.claim(uid)
            with self.assertRaises(TranscriptionError):guard.claim(6)
            for uid in (2,3,4,5):guard.finish(uid)
            clock.return_value=161;guard.claim(1);guard.finish(1)


class VoiceUploadRoutes(TestCase):
    @classmethod
    def setUpClass(cls):cls.module=load_test_app()

    def setUp(self):
        self.provider=self.module.transcription_client=Mock(configured=True)
        self.provider.transcribe.return_value={'text':'A transcript','model_used':'whisper-large-v3-turbo'}
        self.module.supabase=Mock();self.module.supabase.table.side_effect=AssertionError('Voice must not use DB')
        self.module.client.reset_mock();self.reset_guard()
        self.user=self.client(1)

    def reset_guard(self):self.module.app.extensions['voice_input_guard'].entries.clear()
    def client(self,uid):
        client=self.module.app.test_client()
        with client.session_transaction() as session:session.update(user_id=uid,username='Account '+str(uid),dashboard_csrf='test-token')
        return client
    def post(self,data=None,client=None,token='test-token'):
        return (client or self.user).post('/audio/transcribe',data=data if data is not None else {'mode':'auto','file':(io.BytesIO(audio_wav()),'browser.wav','audio/wav')},headers={'X-CSRF-Token':token})

    def test_authenticated_upload_returns_only_transcript_and_never_touches_db_or_chat(self):
        with patch('werkzeug.formparser.SpooledTemporaryFile',side_effect=AssertionError('No disk spool')):
            result=self.post()
        self.assertEqual(result.status_code,200,result.json);self.assertEqual(result.json,{'text':'A transcript','model_used':'whisper-large-v3-turbo'})
        self.assertIn('no-store',result.headers['Cache-Control']);self.assertEqual(result.headers['Cross-Origin-Resource-Policy'],'same-origin')
        self.assertEqual(self.provider.transcribe.call_args.args,(audio_wav(),'audio/wav','auto'))
        self.assertEqual(self.module.app.request_class,MemoryAudioRequest)
        self.module.supabase.table.assert_not_called();self.module.supabase.rpc.assert_not_called()
        self.module.client.chats.create.assert_not_called();self.module.client.models.generate_content.assert_not_called()

    def test_auth_and_header_csrf_reject_before_audio_parsing(self):
        with patch.object(MemoryAudioRequest,'_get_file_stream',side_effect=AssertionError('Must not parse')):
            self.assertEqual(self.post(client=self.module.app.test_client()).status_code,401)
            for token in ('','bad','☃'):
                self.assertEqual(self.post(token=token).status_code,403)
        self.provider.transcribe.assert_not_called();self.assertEqual(self.user.get('/audio/transcribe').status_code,405)

    def test_exact_single_file_mode_and_no_context_or_arbitrary_model(self):
        invalid=[{'mode':'other','file':(io.BytesIO(audio_wav()),'a.wav','audio/wav')},
                 {'mode':'auto','conversation_id':'2','file':(io.BytesIO(audio_wav()),'a.wav','audio/wav')},
                 {'mode':'auto'}, {'mode':'auto','file':(io.BytesIO(b'PRIVATE'),'x.webm','audio/webm')},
                 MultiDict([('mode','auto'),('mode','fast'),('file',(io.BytesIO(audio_wav()),'x.wav','audio/wav'))]),
                 MultiDict([('mode','auto'),('file',(io.BytesIO(audio_wav()),'a.wav','audio/wav')),('file',(io.BytesIO(audio_wav()),'b.wav','audio/wav'))])]
        for data in invalid:
            self.reset_guard();self.assertIn(self.post(data).status_code,(400,413,415))
        self.provider.transcribe.assert_not_called();self.module.supabase.table.assert_not_called()

    def test_8mib_file_boundary_uses_memory_and_does_not_raise_other_upload_limits(self):
        exact=audio_wav((MAX_AUDIO-44)//2);self.assertEqual(len(exact),MAX_AUDIO)
        with patch('werkzeug.formparser.SpooledTemporaryFile',side_effect=AssertionError('No disk spool')):
            self.assertEqual(self.post({'mode':'auto','file':(io.BytesIO(exact),'../ignored.wav','audio/wav')}).status_code,200)
        self.assertEqual(self.module.app.config['MAX_CONTENT_LENGTH'],2*1024*1024)
        self.provider.transcribe.reset_mock()
        self.assertEqual(self.post({'mode':'auto','file':(io.BytesIO(exact+b'x'),'x.wav','audio/wav')}).status_code,413)
        self.provider.transcribe.assert_not_called()

    def test_missing_key_throttle_and_errors_are_private_and_do_not_fallback(self):
        self.provider.configured=False;self.assertEqual(self.post().status_code,503);self.provider.configured=True
        self.provider.transcribe.side_effect=TranscriptionError('Quota reached',429)
        result=self.post();self.assertEqual(result.status_code,429);self.assertEqual(result.headers['Retry-After'],'60')
        self.provider.transcribe.side_effect=RuntimeError('PRIVATE AUDIO TRANSCRIPT KEY')
        with self.assertNoLogs(self.module.app.logger,level='WARNING'):
            result=self.post()
        self.assertEqual(result.status_code,503);self.assertNotIn('PRIVATE',str(result.json))
        self.reset_guard();self.provider.transcribe.side_effect=None
        for _ in range(6):self.assertEqual(self.post().status_code,200)
        count=self.provider.transcribe.call_count;self.assertEqual(self.post().status_code,429);self.assertEqual(self.provider.transcribe.call_count,count)
        self.assertEqual(self.post(client=self.client(2)).status_code,200)
