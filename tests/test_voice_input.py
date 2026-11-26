"""Whisper upload, transport and privacy tests; synthetic audio/keys, no live calls."""
import io
import json
import wave
from email.message import Message
from unittest import TestCase
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError
from werkzeug.datastructures import MultiDict
from backend.groq_transcription import (GroqTranscription, TranscriptionError, MODELS, ENDPOINT,
                                MAX_AUDIO, MAX_RESPONSE, audio_format)
from backend.groq_provider import NoRedirects
from backend.voice_input import UploadGuard, MemoryAudioRequest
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


def mp4(handler=b'soun'):
    def box(kind,data):return (8+len(data)).to_bytes(4,'big')+kind+data
    track=box(b'trak',box(b'mdia',box(b'hdlr',bytes(8)+handler+bytes(12))))
    return box(b'ftyp',b'isom\0\0\0\0isom')+box(b'moov',track)+box(b'mdat',b'audio')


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
            with patch('backend.groq_transcription.build_opener',return_value=opener) as factory:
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
        for data,mime in [(b'','audio/wav'),(b'PRIVATE','audio/webm'),(audio_wav()[:-1],'audio/wav'),(ogg()[:-1],'audio/ogg'),(mp4()[:-1],'audio/mp4'),(mp4(b'vide'),'audio/mp4'),(webm().replace(b'\x1fC\xb6u',b'xxxx'),'audio/webm'),(audio_wav(),'application/json')]:
            with patch('backend.groq_transcription.build_opener') as outbound:
                with self.assertRaises(TranscriptionError):GroqTranscription('synthetic').transcribe(data,mime,'auto')
                outbound.assert_not_called()

    def test_bad_mode_missing_key_oversized_audio_never_send(self):
        with patch('backend.groq_transcription.build_opener') as outbound:
            for mode in ('whisper-large-v3','other',None,[]):
                with self.assertRaises(TranscriptionError):GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav',mode)
            with self.assertRaises(TranscriptionError):GroqTranscription(None).transcribe(audio_wav(),'audio/wav','auto')
            with self.assertRaises(TranscriptionError):GroqTranscription('synthetic').transcribe(b'x'*(MAX_AUDIO+1),'audio/webm','auto')
            outbound.assert_not_called()

    def test_http_errors_are_differentiated_private_and_never_retried(self):
        for code in (400,401,403,404,413,415,422,429,500,502,503,504,302,307):
            opener=Mock();opener.open.side_effect=HTTPError(ENDPOINT,code,'PRIVATE SECRET',{},io.BytesIO(b'PRIVATE AUDIO'))
            with patch('backend.groq_transcription.build_opener',return_value=opener):
                with self.assertRaises(TranscriptionError) as caught:GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','auto')
            self.assertEqual(opener.open.call_count,1);self.assertNotIn('PRIVATE',str(caught.exception))
            self.assertEqual(caught.exception.outcome,'unknown' if code in (504,302,307) else 'rejected')
            if code==429:self.assertEqual(caught.exception.status,429)

    def test_invalid_responses_silence_unicode_limits_and_transport_uncertainty(self):
        for result in ({},[],{'text':None},{'text':{}},{'text':'x'*32001},{'text':'x\0PRIVATE'},{'text':'\ud800'}, {'text':'🙂'*16001}):
            opener=transport(result)
            with patch('backend.groq_transcription.build_opener',return_value=opener):
                with self.assertRaises(TranscriptionError) as caught:GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','accuracy')
            self.assertEqual(caught.exception.outcome,'unknown');self.assertNotIn('PRIVATE',str(caught.exception))
        for result in ({'text':''},{'text':'  \n '}):
            with patch('backend.groq_transcription.build_opener',return_value=transport(result)):
                with self.assertRaises(TranscriptionError) as caught:GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','fast')
            self.assertEqual(caught.exception.status,422)
        for opener in [transport(raw=b'not JSON'),transport(raw=b'x'*(MAX_RESPONSE+1)),transport(mime='text/html')]:
            with patch('backend.groq_transcription.build_opener',return_value=opener):
                with self.assertRaises(TranscriptionError):GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','auto')
            self.assertEqual(opener.open.call_count,1)
        for error in (TimeoutError('PRIVATE'),URLError('PRIVATE')):
            opener=Mock();opener.open.side_effect=error
            with patch('backend.groq_transcription.build_opener',return_value=opener):
                with self.assertRaises(TranscriptionError) as caught:GroqTranscription('synthetic').transcribe(audio_wav(),'audio/wav','auto')
            self.assertEqual(caught.exception.outcome,'unknown');self.assertEqual(opener.open.call_count,1)


class VoiceGuardTests(TestCase):
    def test_active_global_user_limit_expiry_and_independent_accounts(self):
        guard=UploadGuard()
        with patch('backend.voice_input.monotonic',return_value=100) as clock:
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
    def setUpClass(cls):cls.module=load_test_app({'SUPABASE_PUBLISHABLE_KEY':'sb_publishable_test'})

    def setUp(self):
        self.provider=Mock(configured=True)
        self.provider.transcribe.return_value={'text':'A transcript','model_used':'whisper-large-v3-turbo'}
        self.module.transcription_client=self.provider
        bucket=self.module.supabase.storage.from_.return_value
        # The app module is shared by this class; reset per-test call history so
        # prior signed uploads/discards cannot contaminate exact-call assertions.
        bucket.reset_mock()
        bucket.create_signed_upload_url.return_value={'token':'signed-token'}
        bucket.download.return_value=audio_wav()
        bucket.remove.side_effect=None
        bucket.remove.return_value={}
        self.module.app.extensions['voice_input_guard'].entries.clear()
        self.user=self.client(1)

    def client(self,uid):
        client=self.module.app.test_client()
        with client.session_transaction() as session:session.update(user_id=uid,username='Account '+str(uid),dashboard_csrf='test-token')
        return client

    def prepare(self,client=None,token='test-token'):
        return (client or self.user).post('/audio/upload-url',json={'mode':'auto'},headers={'X-CSRF-Token':token})

    def transcribe(self,plan,client=None,token='test-token',mime='audio/wav',extra=None):
        data={'id':plan.json['id'],'mode':'auto',**(extra or {})}
        return (client or self.user).post('/audio/transcribe',json=data,headers={'X-CSRF-Token':token,'X-Recording-Mime':mime})

    def test_signed_upload_then_transcription_uses_private_storage_and_no_database(self):
        plan=self.prepare()
        self.assertEqual(plan.status_code,200,plan.json)
        self.assertIn('/tarvx-voice-temp/',plan.json['upload_url'])
        self.assertEqual(plan.json['publishable_key'], 'sb_publishable_test')
        result=self.transcribe(plan)
        self.assertEqual(result.status_code,200,result.json)
        self.assertEqual(result.json,{'text':'A transcript','model_used':'whisper-large-v3-turbo'})
        self.module.supabase.storage.from_.return_value.create_signed_upload_url.assert_called_once()
        self.module.supabase.storage.from_.return_value.download.assert_called_once()
        self.module.supabase.storage.from_.return_value.remove.assert_called_once()
        self.module.supabase.table.assert_not_called()
        self.module.supabase.rpc.assert_not_called()
        self.assertEqual(self.provider.transcribe.call_args.args,(audio_wav(),'audio/wav','auto'))
        self.assertEqual(self.module.app.request_class,MemoryAudioRequest)

    def test_auth_csrf_and_invalid_upload_plans_reject(self):
        anonymous=self.module.app.test_client()
        self.assertEqual(self.prepare(client=anonymous).status_code,401)
        self.assertEqual(self.prepare(token='bad').status_code,403)
        for mode in ('other',None,[]):
            result=self.user.post('/audio/upload-url',json={'mode':mode},headers={'X-CSRF-Token':'test-token'})
            self.assertEqual(result.status_code,400)
        self.provider.configured=False
        self.assertEqual(self.prepare().status_code,503)
        self.provider.configured=True

    def test_local_audio_key_binding_rejects_changed_source_and_revision(self):
        headers={'X-CSRF-Token':'test-token'}
        rejected=self.user.post('/audio/upload-url',json={'mode':'auto','expected_source':'personal'},headers=headers)
        self.assertEqual(rejected.status_code,409)
        plan=self.user.post('/audio/upload-url',json={'mode':'auto','expected_source':'app'},headers=headers)
        self.assertEqual(plan.status_code,200,plan.json)
        self.assertTrue(plan.json['audio_revision'])
        response=self.transcribe(plan,extra={'audio_revision':'stale'})
        self.assertEqual(response.status_code,409)
        self.provider.transcribe.assert_not_called()
        self.module.supabase.storage.from_.return_value.remove.assert_called_once()

    def test_transcription_auth_csrf_and_mime_validation(self):
        plan=self.prepare()
        self.assertEqual(self.transcribe(plan,client=self.module.app.test_client()).status_code,401)
        self.assertEqual(self.transcribe(plan,token='bad').status_code,403)
        result=self.transcribe(plan,mime='application/json')
        self.assertEqual(result.status_code,415)
        self.module.supabase.storage.from_.return_value.remove.assert_called()

    def test_storage_payload_size_and_unknown_recording_are_rejected_and_cleaned(self):
        plan=self.prepare()
        self.module.supabase.storage.from_.return_value.download.return_value=b'x'*(MAX_AUDIO+1)
        result=self.transcribe(plan)
        self.assertEqual(result.status_code,413)
        self.module.supabase.storage.from_.return_value.remove.assert_called()
        self.provider.transcribe.assert_not_called()

    def test_cancel_endpoint_removes_only_current_users_recording(self):
        plan=self.prepare()
        result=self.user.post('/audio/discard',json={'id':plan.json['id']},headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(result.status_code,200,result.json)
        self.module.supabase.storage.from_.return_value.remove.assert_called_once()
        self.assertEqual(self.module.supabase.table.call_count,0)

    def test_busy_transcription_and_cancel_do_not_remove_active_object(self):
        plan=self.prepare()
        bucket=self.module.supabase.storage.from_.return_value
        guard=self.module.app.extensions['voice_input_guard']
        guard.claim(1)
        try:
            self.assertEqual(self.transcribe(plan).status_code,409)
            self.assertEqual(self.user.post('/audio/discard',json={'id':plan.json['id']},
                                           headers={'X-CSRF-Token':'test-token'}).status_code,409)
            bucket.remove.assert_not_called()
        finally:
            guard.finish(1)
        self.assertEqual(self.transcribe(plan).status_code,200)
        bucket.remove.assert_called_once()

    def test_discard_reports_uncertainty_without_storage_details(self):
        plan=self.prepare()
        bucket=self.module.supabase.storage.from_.return_value
        bucket.remove.side_effect=RuntimeError('private-signed-url')
        with self.assertLogs(self.module.app.logger, level='WARNING') as captured:
            reply=self.user.post('/audio/discard',json={'id':plan.json['id']},
                                 headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(reply.status_code,503)
        self.assertNotIn('private-signed-url',reply.get_data(as_text=True))
        self.assertNotIn('private-signed-url',' '.join(captured.output))
        bucket.remove.side_effect=None
        self.assertEqual(self.user.post('/audio/discard',json={'id':plan.json['id']},
                                       headers={'X-CSRF-Token':'test-token'}).status_code,200)
