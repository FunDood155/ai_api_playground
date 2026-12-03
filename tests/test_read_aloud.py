from support import routing_fields
"""Read Aloud offline privacy, selection, limits and transport regressions."""
import io
import json
import struct
import wave
from copy import deepcopy
from email.message import Message
from types import SimpleNamespace
from urllib.error import HTTPError, URLError
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from backend.groq_speech import GroqSpeech, SpeechError, ENDPOINT, MODEL, MAX_AUDIO_BYTES, valid_wav, normalize_wav
from backend.groq_provider import NoRedirects
from backend.read_aloud import speech_chunks, digest, PlaybackPlans
from support import load_test_app
from exchange_fixture import ExchangeDatabase


def wav_bytes():
    buffer = io.BytesIO()
    with wave.open(buffer, 'wb') as wav:
        wav.setnchannels(1); wav.setsampwidth(2); wav.setframerate(24000); wav.writeframes(b'\0\0'*240)
    return buffer.getvalue()


def pcm_format(channels=1, rate=24000, bits=16, tag=1):
    alignment = channels*(bits//8)
    return struct.pack('<HHIIHH', tag, channels, rate, rate*alignment, alignment, bits)


def riff_chunk(kind, payload, size=None):
    length = len(payload) if size is None else size
    return kind + length.to_bytes(4, 'little') + payload + (b'\0' if len(payload)%2 else b'')


def synthetic_wav(payload=b'\x01\x02'*240, fmt=None, unknown=False, before=b'', after=b''):
    chunks = before + riff_chunk(b'fmt ', pcm_format() if fmt is None else fmt)
    chunks += riff_chunk(b'data', payload, 0xFFFFFFFF if unknown else None) + after
    return b'RIFF' + (0xFFFFFFFF if unknown else len(chunks)+4).to_bytes(4, 'little') + b'WAVE' + chunks


def transport(data=None, mime='audio/wav', status=200):
    response=Mock();response.status=status;response.read.return_value=wav_bytes() if data is None else data
    response.headers=Message();response.headers['Content-Type']=mime
    response.__enter__=Mock(return_value=response);response.__exit__=Mock(return_value=False)
    opener=Mock();opener.open.return_value=response
    return opener


class SpeechTransportTests(TestCase):
    def test_one_fixed_request_headers_and_valid_pcm_wav(self):
        opener=transport()
        with patch('backend.groq_speech.build_opener',return_value=opener) as factory:
            self.assertEqual(GroqSpeech('synthetic-speech-only').generate('Hello.'),wav_bytes())
        self.assertIsInstance(factory.call_args.args[0],NoRedirects)
        self.assertEqual(opener.open.call_count,1);req=opener.open.call_args.args[0]
        self.assertEqual(req.full_url,ENDPOINT);self.assertEqual(req.get_method(),'POST')
        self.assertEqual(dict(req.header_items()),{'Authorization':'Bearer synthetic-speech-only','Content-type':'application/json','User-agent':'TARVX/1.0'})
        self.assertEqual(json.loads(req.data),dict(model=MODEL,input='Hello.',voice='autumn',response_format='wav'))
        self.assertEqual(opener.open.call_args.kwargs,{'timeout':45})
        self.assertEqual(opener.open.return_value.read.call_args.args,(MAX_AUDIO_BYTES+1,))

    def test_missing_key_and_bad_input_never_send(self):
        with patch('backend.groq_speech.build_opener') as outbound:
            with self.assertRaises(SpeechError):GroqSpeech(None).generate('Hello')
            for text in ('', ' '*20, 'a'*201, None):
                with self.assertRaises(SpeechError):GroqSpeech('synthetic').generate(text)
            outbound.assert_not_called()

    def test_provider_rejections_are_safe_single_attempts(self):
        for code in (400,401,403,404,422,429,500,502,503,504,302,307):
            opener=Mock();opener.open.side_effect=HTTPError(ENDPOINT,code,'PRIVATE KEY AND BODY',{},io.BytesIO(b'PRIVATE'))
            with patch('backend.groq_speech.build_opener',return_value=opener):
                with self.assertRaises(SpeechError) as caught:GroqSpeech('synthetic').generate('Hello')
            self.assertNotIn('PRIVATE',str(caught.exception));self.assertEqual(opener.open.call_count,1)
            self.assertEqual(caught.exception.outcome,'unknown' if code in (504,302,307) else 'rejected')

    def test_ambiguous_transports_and_invalid_audio_never_retry(self):
        for error in (TimeoutError('PRIVATE'),URLError('PRIVATE')):
            opener=Mock();opener.open.side_effect=error
            with patch('backend.groq_speech.build_opener',return_value=opener):
                with self.assertRaises(SpeechError) as caught:GroqSpeech('synthetic').generate('Hello')
            self.assertEqual(caught.exception.outcome,'unknown');self.assertNotIn('PRIVATE',str(caught.exception));self.assertEqual(opener.open.call_count,1)
        for data,mime,status in [(b'not audio','audio/wav',200),(wav_bytes(),'text/html',200),(b'x'*(MAX_AUDIO_BYTES+1),'audio/wav',200),(wav_bytes()[:-2],'audio/wav',200),(wav_bytes(),'audio/wav',201)]:
            opener=transport(data,mime,status)
            with patch('backend.groq_speech.build_opener',return_value=opener):
                with self.assertRaises(SpeechError) as caught:GroqSpeech('synthetic').generate('Hello')
            self.assertEqual(caught.exception.outcome,'unknown');self.assertEqual(opener.open.call_count,1)
        self.assertFalse(valid_wav(b'RIFF'+b'\0'*100))


class WavCompatibilityTests(TestCase):
    def test_ordinary_pcm_variants_metadata_and_padding_preserve_exact_bytes(self):
        extensible = pcm_format(channels=2,bits=32,tag=0xFFFE) + struct.pack('<HHI',22,24,3) + bytes.fromhex('0100000000001000800000aa00389b71')
        cases = [wav_bytes(), synthetic_wav(),
                 synthetic_wav(fmt=pcm_format()+b'\0\0',before=riff_chunk(b'JUNK',b'odd')),
                 synthetic_wav(payload=b'123456789',fmt=pcm_format(bits=24),after=riff_chunk(b'LIST',b'abc')),
                 synthetic_wav(payload=b'123',fmt=pcm_format(bits=8)),
                 synthetic_wav(payload=b'12345678'*10,fmt=extensible),
                 synthetic_wav(before=riff_chunk(b'fact',struct.pack('<I',240)))]
        for data in cases:
            with self.subTest(length=len(data)):
                self.assertTrue(valid_wav(data));self.assertIs(normalize_wav(data),data)

    def test_paired_placeholders_normalize_actual_frames_without_changing_pcm(self):
        payload=b'\x01\x02'*240
        for before in (b'',riff_chunk(b'JUNK',b'odd')+riff_chunk(b'LIST',b'INFOmeta')):
            unknown=synthetic_wav(payload=payload,unknown=True,before=before)
            expected=synthetic_wav(payload=payload,before=before)
            self.assertFalse(valid_wav(unknown))
            normalized=normalize_wav(unknown)
            self.assertEqual(normalized,expected);self.assertTrue(valid_wav(normalized))
            with wave.open(io.BytesIO(normalized),'rb') as audio:
                self.assertEqual((audio.getnchannels(),audio.getframerate(),audio.getsampwidth(),audio.getnframes()),(1,24000,2,240))
                self.assertEqual(audio.readframes(241),payload)
            self.assertEqual(int.from_bytes(normalized[4:8],'little')+8,len(normalized))

    def test_placeholder_odd_pcm_padding_is_inferred_only_when_unique(self):
        unknown=synthetic_wav(payload=b'123456789',fmt=pcm_format(bits=24),unknown=True,before=riff_chunk(b'JUNK',b'x'))
        expected=synthetic_wav(payload=b'123456789',fmt=pcm_format(bits=24),before=riff_chunk(b'JUNK',b'x'))
        self.assertEqual(normalize_wav(unknown),expected)
        # 8-bit mono with a final zero could mean a pad or another full sample.
        with self.assertRaises(ValueError):normalize_wav(synthetic_wav(payload=b'123',fmt=pcm_format(bits=8),unknown=True))
        with self.assertRaises(ValueError):normalize_wav(synthetic_wav(unknown=True)[:-1])

    def test_mocked_200_returns_normalized_wav_in_one_unchanged_request(self):
        opener=transport(synthetic_wav(unknown=True,before=riff_chunk(b'JUNK',b'abc')))
        with patch('backend.groq_speech.build_opener',return_value=opener) as factory:
            audio=GroqSpeech('synthetic-speech-only').generate('Hello.')
        self.assertEqual(audio,synthetic_wav(before=riff_chunk(b'JUNK',b'abc')))
        self.assertEqual(opener.open.call_count,1);self.assertIsInstance(factory.call_args.args[0],NoRedirects)
        req=opener.open.call_args.args[0]
        self.assertEqual(req.full_url,ENDPOINT);self.assertEqual(req.get_method(),'POST')
        self.assertEqual(dict(req.header_items()),{'Authorization':'Bearer synthetic-speech-only','Content-type':'application/json','User-agent':'TARVX/1.0'})
        self.assertEqual(json.loads(req.data),dict(model=MODEL,input='Hello.',voice='autumn',response_format='wav'))
        self.assertEqual(opener.open.call_args.kwargs,{'timeout':45})

    def test_partial_sentinels_malformed_layouts_and_incomplete_payload_fail_closed(self):
        ordinary=synthetic_wav();unknown=synthetic_wav(unknown=True)
        riff_only=bytearray(ordinary);riff_only[4:8]=b'\xff'*4
        data_only=bytearray(ordinary);data_only[40:44]=b'\xff'*4
        bad_fmt=bytearray(unknown);bad_fmt[16:20]=b'\xff'*4
        fmt_chunk=riff_chunk(b'fmt ',pcm_format());data_chunk=riff_chunk(b'data',b'1234')
        def raw(chunks):return b'RIFF'+(len(chunks)+4).to_bytes(4,'little')+b'WAVE'+chunks
        cases=[bytes(riff_only),bytes(data_only),bytes(bad_fmt), ordinary[:-2], unknown[:-1],
               synthetic_wav(payload=b'',unknown=True), b'RF64'+unknown[4:], unknown[:8]+b'NOPE'+unknown[12:],
               raw(data_chunk+fmt_chunk),raw(fmt_chunk),raw(fmt_chunk+fmt_chunk+data_chunk),
               raw(fmt_chunk+data_chunk+data_chunk),raw(fmt_chunk+data_chunk+b'JUNK'),
               raw(fmt_chunk+b'data'+(3).to_bytes(4,'little')+b'abc'),
               synthetic_wav(before=riff_chunk(b'\0BAD',b'ab')),
               synthetic_wav(before=riff_chunk(b'fact',b'12')),
               synthetic_wav(unknown=True,before=riff_chunk(b'JUNK',b'1234',size=0xFFFFFFFF)),
               synthetic_wav(unknown=True,before=riff_chunk(b'fact',b'\xff'*4)),
               synthetic_wav(before=riff_chunk(b'fact',struct.pack('<I',999))),
               raw(fmt_chunk+b'data'+(0xFFFFFFFE).to_bytes(4,'little')+b'12')]
        for data in cases:
            self.assertFalse(valid_wav(data))
            with self.assertRaises(ValueError):normalize_wav(data)
            opener=transport(data)
            with patch('backend.groq_speech.build_opener',return_value=opener):
                with self.assertRaises(SpeechError) as caught:GroqSpeech('synthetic').generate('Hello')
            self.assertEqual(caught.exception.outcome,'unknown');self.assertEqual(opener.open.call_count,1)

    def test_pcm_properties_duration_and_size_remain_bounded(self):
        formats=[pcm_format(tag=3),pcm_format(channels=0),pcm_format(channels=3),pcm_format(rate=1),
                 pcm_format(bits=12),pcm_format(bits=64),pcm_format()+b'\1\0']
        for offset,value in [(4,b'\xff'*4),(8,b'\xff'*4),(12,b'\xff'*2)]:
            bad=bytearray(pcm_format());bad[offset:offset+len(value)]=value;formats.append(bytes(bad))
        invalid_extensible=pcm_format(tag=0xFFFE)+struct.pack('<HHI',22,16,4)+b'\xff'*16
        formats.append(invalid_extensible)
        for fmt in formats:
            for unknown in (False,True):
                with self.assertRaises(ValueError):normalize_wav(synthetic_wav(fmt=fmt,unknown=unknown))
        for unknown in (False,True):
            boundary=synthetic_wav(payload=b'12'*(8000*120),fmt=pcm_format(rate=8000),unknown=unknown)
            self.assertTrue(valid_wav(normalize_wav(boundary)))
            for data in [synthetic_wav(payload=b'12'*(8000*120+1),fmt=pcm_format(rate=8000),unknown=unknown),
                         synthetic_wav(payload=b'12'*(MAX_AUDIO_BYTES//2),unknown=unknown)]:
                with self.assertRaises(ValueError):normalize_wav(data)


class SpeechTextTests(TestCase):
    def test_normalization_preserves_words_without_markdown_or_directions(self):
        text,chunks=speech_chunks('# Hello **world**\n\n[Visit](https://example.invalid) [cheerful]\n```python\nprint("Hello")\n```\n<script>PRIVATE</script>')
        self.assertEqual(text,'Hello world Visit cheerful print("Hello")')
        self.assertEqual(chunks,[text]);self.assertNotIn('PRIVATE',text)
        self.assertIn('alert',speech_chunks('```html\n<script>alert(1)</script>\n```')[0])

    def test_bounded_chunks_natural_boundaries_and_no_lost_content(self):
        for source in ['Word. '*190, 'x'*3000, 'Sentence, with some words. '*35, 'café résumé 123. '*40]:
            text,chunks=speech_chunks(source)
            self.assertLessEqual(len(chunks),20);self.assertTrue(all(0<len(c)<=200 for c in chunks))
            self.assertEqual(''.join(chunks).replace(' ',''),text.replace(' ',''))
        self.assertEqual(speech_chunks('x'*200)[1],['x'*200])

    def test_blank_non_english_mixed_and_over_limit_fail_before_speech(self):
        for source in ['', '** **', '🙂', 'a'*3001, 'Hello வணக்கம்', '你好', 'x'*100001]:
            with self.assertRaises(ValueError):speech_chunks(source)

    def test_plan_claims_are_ordered_bounded_and_duplicates_terminal(self):
        plans=PlaybackPlans();token=plans.prepare(1,1,'2','fingerprint',2)
        plans.claim(1,1,'2','fingerprint',token,0)
        for args in [(1,1,'2','fingerprint',token,0),(2,1,'2','fingerprint',token,1)]:
            with self.assertRaises(SpeechError):plans.claim(*args)
        with self.assertRaises(SpeechError):plans.prepare(1,1,'2','fingerprint',2)
        plans.finish(1,True)
        with self.assertRaises(SpeechError):plans.claim(1,1,'2','fingerprint',token,1)


class ReadAloudRoutes(TestCase):
    @classmethod
    def setUpClass(cls):cls.module=load_test_app()

    def setUp(self):
        self.module.client.reset_mock()
        self.db=self.module.supabase=ExchangeDatabase()
        self.db.records['conversations']=[dict(id=i,user_id=i,title='Chat',model_id='gemini-3.6-flash',created_at='2026-11-15T00:00:00Z',fallback_mode='off',fallback_models=[]) for i in (1,2)]
        self.db.records['messages']=[dict(id=1,conversation_id=1,role='user',status='completed',content='Question',verified_prompt=True,managed_prompt=True),dict(id=2,conversation_id=1,role='ai',status=None,content='Hello **world**.',reply_to_message_id=1),dict(id=3,conversation_id=2,role='user',status='completed',content='Foreign'),dict(id=4,conversation_id=2,role='ai',status=None,content='PRIVATE',reply_to_message_id=3)]
        self.provider=self.module.speech_client=Mock(configured=True)
        self.provider.generate.return_value=wav_bytes()
        self.user=self.module.app.test_client()
        with self.user.session_transaction() as session:session.update(user_id=1,username='Account 1',dashboard_csrf='test-token')

    def post(self,body=None,cid=1,client=None,csrf='test-token'):
        return (client or self.user).post('/conversation/'+str(cid)+'/read-aloud',json=body or self.body(),headers={'X-CSRF-Token':csrf})

    def body(self):return dict(message_id='2',content_digest=digest(self.db.records['messages'][1]['content']))
    def prepare(self):
        result=self.post();self.assertEqual(result.status_code,200,result.json);return {**self.body(),'playback_id':result.json['playback_id'],'chunk_index':0}

    def selection_body(self, canonical, span, start=None):
        start = canonical.index(span) if start is None else start
        return {**self.body(), 'selection':dict(start=start, end=start+len(span), digest=digest(canonical),
                                               span_digest=digest(span))}

    def test_selected_text_uses_saved_canonical_span_and_binds_each_chunk(self):
        self.db.records['messages'][1]['content'] = (
            '## Café 😀 notes\n\n- Select **the first phrase**.\n- Read [the first phrase](https://example.test) '
            'and `a_b`.\n\n```py\nprint("<tag>")\n```'
        )
        canonical = 'Café 😀 notes Select the first phrase. Read the first phrase and a_b. print("<tag>")'
        span = 'first phrase and a_'
        body = self.selection_body(canonical, span, canonical.rindex(span))
        before = deepcopy([self.db.records[key] for key in ('conversations', 'messages')])
        plan = self.post(body)
        self.assertEqual(plan.status_code, 200, plan.json)
        chunk = dict(body, playback_id=plan.json['playback_id'], chunk_index=0)
        other = self.selection_body(canonical, 'the first phrase')
        self.assertEqual(self.post(dict(chunk, selection=other['selection'])).status_code, 409)
        no_selection = dict(chunk)
        del no_selection['selection']
        self.assertEqual(self.post(no_selection).status_code, 409)
        self.provider.generate.assert_not_called()
        self.assertEqual(self.post(chunk).status_code, 200)
        self.provider.generate.assert_called_once_with(span)
        self.assertEqual(self.post(chunk).status_code, 409)
        self.assertEqual([self.db.records[key] for key in ('conversations', 'messages')], before)

    def test_selected_speech_rejects_tampering_foreign_stale_and_oversized(self):
        canonical = 'Hello world.'
        body = self.selection_body(canonical, 'world')
        for changed in (
            {'start':0}, {'end':99}, {'start':True}, {'digest':'0'*64}, {'span_digest':'0'*64},
            {'text':'unsaved text'},
        ):
            self.assertEqual(self.post(dict(body, selection=dict(body['selection'], **changed))).status_code, 400)
        self.assertEqual(self.post(dict(body, message_id='4'), cid=2).status_code, 404)
        self.assertEqual(self.post(body, csrf='bad').status_code, 403)
        self.assertEqual(self.post(body, client=self.module.app.test_client()).status_code, 401)
        self.db.records['messages'][1]['content'] = 'Changed content'
        self.assertEqual(self.post(body).status_code, 409)
        long = 'Long selection. '*220
        self.db.records['messages'][1]['content'] = long
        self.assertEqual(self.post(self.selection_body(long.strip(), long.strip())).status_code, 400)
        self.provider.generate.assert_not_called()
        small = self.selection_body(long.strip(), 'selection')
        plan = self.post(small)
        self.assertEqual(plan.status_code, 200, plan.json)
        self.provider.generate.side_effect = SpeechError('Synthetic speech quota', 429)
        self.assertEqual(self.post(dict(small, playback_id=plan.json['playback_id'], chunk_index=0)).status_code, 429)
        self.provider.generate.assert_called_once_with('selection')

    def test_owned_plan_and_wav_are_private_read_only_and_provider_independent(self):
        for model in ('gemini-3.6-flash','groq:openai/gpt-oss-20b','groq:openai/gpt-oss-120b','groq:qwen/qwen3.8-27b'):
            self.db.records['messages'][1]['ai_model_id']=model
            before=deepcopy(self.db.records['messages']);body=self.prepare();result=self.post(body)
            self.assertEqual(result.status_code,200);self.assertEqual(result.data,wav_bytes());self.assertEqual(result.mimetype,'audio/wav')
            self.assertIn('no-store',result.headers['Cache-Control']);self.assertEqual(result.headers['Cross-Origin-Resource-Policy'],'same-origin')
            self.assertEqual(self.db.records['messages'],before);self.assertEqual(self.db.rpc_calls,[])
            self.assertEqual(self.provider.generate.call_args.args,('Hello world.',))
        self.module.client.chats.create.assert_not_called()

    def test_auth_csrf_foreign_roles_status_and_untrusted_text_block_outbound(self):
        self.assertEqual(self.post(client=self.module.app.test_client()).status_code,401)
        self.assertEqual(self.post(csrf='bad').status_code,403)
        for body,cid in [({**self.body(),'message_id':'4'},1),({**self.body(),'message_id':'4'},2),({**self.body(),'text':'PRIVATE'},1),({**self.body(),'version_id':str(uuid4())},1),({**self.body(),'message_id':'1'},1)]:
            self.assertIn(self.post(body,cid).status_code,(400,404))
        for status in ('failed','pending','canceled','superseded'):
            self.db.records['messages'][0]['status']=status
            self.assertEqual(self.post().status_code,404)
        self.db.records['messages'][0]['status']='completed'
        for status in ('failed','pending','canceled','superseded'):
            self.db.records['messages'][1]['status']=status
            self.assertEqual(self.post().status_code,404)
        self.provider.generate.assert_not_called()

    def test_missing_key_long_blank_mixed_and_stale_reject_before_provider(self):
        self.provider.configured=False;self.assertEqual(self.post().status_code,503);self.provider.configured=True
        self.assertEqual(self.post(dict(message_id='2',content_digest='0'*64)).status_code,409)
        for text in ('x'*3001,'** **','Hello வணக்கம்'):
            self.db.records['messages'][1]['content']=text;self.assertEqual(self.post().status_code,400)
        self.provider.generate.assert_not_called()

    def test_sequential_chunks_duplicate_out_of_order_failure_no_replay(self):
        self.db.records['messages'][1]['content']='Hello world. '*25
        body=self.prepare();self.assertEqual(self.provider.generate.call_count,0)
        self.assertEqual(self.post(dict(body,chunk_index=1)).status_code,409)
        self.assertEqual(self.post(body).status_code,200)
        self.assertEqual(self.post(body).status_code,409)
        self.provider.generate.side_effect=SpeechError('Quota reached',429)
        self.assertEqual(self.post(dict(body,chunk_index=1)).status_code,429)
        self.assertEqual(self.post(dict(body,chunk_index=1)).status_code,409)
        self.assertEqual(self.provider.generate.call_count,2)

    def test_selection_changed_or_deleted_during_transport_never_returns_audio(self):
        body=self.prepare()
        def change(text):self.db.records['messages'][1]['content']='Changed';return wav_bytes()
        self.provider.generate.side_effect=change
        self.assertEqual(self.post(body).status_code,409)
        self.assertEqual(self.post(body).status_code,409)
        self.assertEqual(self.provider.generate.call_count,1)

    def test_prompt_reference_for_new_and_legacy_responses(self):
        for linked in (True,False):
            if not linked:self.db.records['messages'][1].pop('reply_to_message_id',None)
            result=self.post(dict(prompt_id='1',content_digest=digest('Hello **world**.')))
            self.assertEqual(result.status_code,200,result.json);self.assertEqual(result.json['message_id'],'2')
        self.provider.generate.assert_not_called()

    def test_effective_edited_regenerated_and_canceled_history_is_authoritative(self):
        # Use actual edit/version route fixtures to select completed variants.
        self.module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Edited reply',model_version='synthetic',usage_metadata=None)
        response=self.user.post('/conversation/1/regeneration/edit',json={**routing_fields(self.module),'prompt_id':1,'prompt':'Edited question','request_id':str(uuid4())},headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(response.status_code,200,response.json)
        self.assertEqual(self.post(self.body()).status_code,409)
        selected=dict(message_id='2',content_digest=digest('Edited reply'))
        plan=self.post(selected);self.assertEqual(plan.status_code,200,plan.json)
        audio=self.post({**selected,'playback_id':plan.json['playback_id'],'chunk_index':0})
        self.assertEqual(audio.status_code,200);self.assertEqual(self.provider.generate.call_args.args,('Edited reply',))

    def test_canceled_edit_and_unselected_regeneration_cannot_be_spoken(self):
        self.module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='Edited reply',model_version='synthetic',usage_metadata=None)
        rid=str(uuid4())
        edit=self.user.post('/conversation/1/regeneration/edit',json={**routing_fields(self.module),'prompt_id':1,'prompt':'Edited question','request_id':rid},headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(edit.status_code,200,edit.json)
        cancel=self.user.post('/conversation/1/regeneration/edit/cancel',json={**routing_fields(self.module),'answer_id':2,'request_id':rid},headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(cancel.json['state'],'restored')
        self.assertEqual(self.post(dict(message_id='2',content_digest=digest('Edited reply'))).status_code,409)
        self.assertEqual(self.post(self.body()).status_code,200)
        self.module.client.chats.create.return_value.send_message.return_value=SimpleNamespace(text='New selected reply',model_version='synthetic',usage_metadata=None)
        regen=self.user.post('/conversation/1/regeneration',json={**routing_fields(self.module),'answer_id':2,'request_id':str(uuid4())},headers={'X-CSRF-Token':'test-token'})
        self.assertEqual(regen.status_code,200,regen.json)
        self.assertEqual(self.post(self.body()).status_code,409)
        self.assertEqual(self.post(dict(message_id='2',content_digest=digest('New selected reply'))).status_code,200)
        self.provider.generate.assert_not_called()

    def test_database_errors_are_not_reflected_and_invalid_bodies_do_not_generate(self):
        for bad in ({'message_id':True,'content_digest':'0'*64},{'message_id':'9'*20,'content_digest':'0'*64},{'prompt_id':'3','content_digest':'0'*64}):
            self.assertIn(self.post(bad).status_code,(400,404))
        self.module.supabase=Mock();self.module.supabase.table.side_effect=ValueError('PRIVATE DB BODY AND KEY')
        result=self.post();self.assertEqual(result.status_code,503);self.assertNotIn('PRIVATE',str(result.json))
        self.provider.generate.assert_not_called()
