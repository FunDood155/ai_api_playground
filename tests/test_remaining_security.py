"""Security stages 4–8; fake services only."""
import unittest
from copy import deepcopy
from unittest.mock import patch, Mock
import test_security as fixture

class RemainingSecurityTests(unittest.TestCase):
    setUpClass = classmethod(fixture.SecurityRouteTests.setUpClass.__func__)
    setUp = fixture.SecurityRouteTests.setUp
    post = fixture.SecurityRouteTests.post

    def test_csrf_cross_account_all_mutations(self):
        other = self.app.test_client()
        with other.session_transaction() as state:
            state.update(user_id=2, username='Account 2', dashboard_csrf='other-token')
        urls = ['/', '/register', '/login', '/logout', '/dashboard/profile', '/rename-conversation/1', '/delete-conversation/1', '/conversation/1/model', '/conversation/1/fallback', '/conversation/1/title', '/export-conversation/1']
        before = deepcopy(self.db.records)
        for url in urls:
            self.assertEqual(other.post(url, data={'csrf_token':self.token}).status_code,403)
        self.assertEqual(self.db.records,before); self.assertEqual(self.db.queries,[])

    def test_expired_anonymous_session_returns_recoverable_token(self):
        client=self.app.test_client()
        response=client.post('/login',data={'csrf_token':'expired','username':'Account 1','password':'old'})
        self.assertEqual(response.status_code,403)
        parser=fixture.FormParser(); parser.feed(response.get_data(as_text=True))
        token=next(i['value'] for i in parser.forms[0]['inputs'] if i.get('name')=='csrf_token')
        self.assertNotEqual(token,'expired')
        self.assertEqual(client.post('/login',data={'csrf_token':token,'username':'Account 1','password':'old'}).status_code,302)

    def test_methods_and_forged_cookie(self):
        for path in ['/logout','/dashboard/profile','/rename-conversation/1','/delete-conversation/1','/conversation/1/model','/conversation/1/fallback','/conversation/1/title']:
            self.assertEqual(self.client.get(path).status_code,405)
        client=self.app.test_client(); client.set_cookie('session','forged-cookie')
        self.assertEqual(client.post('/',data={'prompt':'no'}).status_code,401)
        self.assertEqual(client.get('/').status_code,302); self.assertEqual(self.db.queries,[])

    def test_prompt_and_title_bounds_before_mutations(self):
        before=deepcopy(self.db.records)
        self.assertEqual(self.post('/',{'conversation_id':1,'prompt':'x'*32001}).status_code,400)
        for title in ['x'*121,'bad\ntitle','bad\0title']:
            self.assertEqual(self.post('/rename-conversation/1',{'title':title}).status_code,400)
        self.assertEqual(self.db.records,before)
        self.assertFalse(any(q.updates or q.inserts for q in self.db.queries))
        self.assertEqual(self.post('/rename-conversation/1',{'title':'雪'*120}).status_code,302)
        self.assertEqual(self.db.records['conversations'][0]['title'],'雪'*120)
        self.assertEqual(self.post('/rename-conversation/1').status_code,302)

    def test_bigint_and_return_id_validation(self):
        huge=str(2**63)
        for path in ['/conversation/'+huge,'/export-conversation/'+huge]:
            self.assertEqual(self.client.get(path).status_code,404)
        self.assertEqual(self.post('/conversation/'+huge+'/model').status_code,404)
        self.assertEqual(self.post('/',{'conversation_id':huge,'prompt':'no'}).status_code,400)
        self.assertEqual(self.db.queries,[])
        response=self.post('/delete-conversation/999',{'return_conversation_id':'9'*5000})
        self.assertEqual(response.status_code,302); self.assertEqual(response.location,'/')

    def test_global_request_size_rejected(self):
        response=self.client.post('/login',data=b'x'*(2*1024*1024+1),content_type='application/x-www-form-urlencoded')
        self.assertEqual(response.status_code,413); self.assertEqual(self.db.queries,[])

    def test_upload_type_size_and_image_reencoding(self):
        from backend.dashboard_profile import process_avatar
        from werkzeug.datastructures import FileStorage
        from io import BytesIO
        from PIL import Image
        import base64
        for raw in [b'<svg onload="alert(1)"></svg>',b'not an image',b'x'*(1024*1024+1)]:
            with self.assertRaises(ValueError): process_avatar(FileStorage(stream=BytesIO(raw),filename='image.png'))
        stream=BytesIO(); Image.new('RGB',(300,300),'blue').save(stream,format='PNG'); stream.seek(0)
        with patch('PIL.Image.open', wraps=Image.open) as opened:
            result=process_avatar(FileStorage(stream=stream,filename='image.png'))
            self.assertEqual(opened.call_args.kwargs['formats'], ('JPEG','PNG','WEBP'))
        self.assertTrue(result.startswith('data:image/jpeg;base64,'))
        with Image.open(BytesIO(base64.b64decode(result.split(',')[1]))) as image:
            self.assertEqual(image.format,'JPEG'); self.assertLessEqual(max(image.size),256)

    def test_html_history_and_profile_are_escaped(self):
        payload='<img src=x onerror=alert(1)><script>bad()</script>'
        self.db.records['conversations'][0]['title']=payload
        self.db.records['users'][0]['display_name']=payload
        self.db.records['messages']=[dict(id=1,conversation_id=1,role='user',content=payload,status='completed',created_at='2026-10-24T10:00:00Z')]
        for path in ['/?conversation_id=1','/dashboard?tab=profile']:
            response=self.client.get(path); self.assertEqual(response.status_code,200)
            self.assertNotIn(payload.encode(),response.data); self.assertIn(b'&lt;img',response.data)

    def test_export_parameter_validation_and_csv_formula_guard(self):
        for query in ['format=exe','mode=bad','start_utc=invalid','start_utc='+('x'*41)]:
            self.assertEqual(self.client.get('/export-conversation/1?'+query).status_code,400)
        data=dict(summary={},models=[],fallback={},report_rows=[dict(actual_model=value) for value in ['=HYPERLINK("evil")', '  =SUM(1)', '\t=1', '\n@evil']],attempt_rows=[])
        with patch.object(self.module,'build_dashboard',return_value=data):
            response=self.client.get('/dashboard/export?format=csv')
            self.assertEqual(response.status_code,200); self.assertIn(b"'=HYPERLINK",response.data)
            self.assertIn(b"'  =SUM",response.data); self.assertIn(b"'\t=1",response.data)

    def test_pdf_links_and_hostile_text(self):
        from backend.pdf_export import inline_markdown, create_conversation_pdf
        for url in ['javascript:alert(1)','file:///etc/passwd','data:text/html,bad']:
            self.assertNotIn('<link ',inline_markdown('[click]('+url+')'))
        text='<script>alert(1)</script> **safe** [ok](https://example.com)'
        self.assertIn('&lt;script&gt;',inline_markdown(text))
        self.assertIn('<link ',inline_markdown(text))
        self.assertTrue(create_conversation_pdf('<title>',[dict(role='user',content=text,created_at='bad')]).getvalue().startswith(b'%PDF'))

    def test_security_headers_and_local_http(self):
        response=self.client.get('/login')
        for name,value in [('X-Content-Type-Options','nosniff'),('X-Frame-Options','SAMEORIGIN'),('Referrer-Policy','same-origin')]:
            self.assertEqual(response.headers[name],value)
        self.assertNotIn('Strict-Transport-Security',response.headers)
        self.assertNotIn('; Secure',response.headers.get('Set-Cookie',''))
        from flask import Flask
        from backend.security_controls import configure_security
        app=Flask('prod-headers'); app.secret_key='offline-only'; configure_security(app,'production')
        @app.route('/')
        def root(): return 'ok'
        self.assertEqual(app.test_client().get('/',base_url='https://localhost').headers['Strict-Transport-Security'],'max-age=31536000')
        self.assertNotIn('Strict-Transport-Security',app.test_client().get('/').headers)

    def test_backend_errors_never_expose_traceback_or_log_body(self):
        self.db.before_execute=Mock(side_effect=RuntimeError('PRIVATE database credential and prompt'))
        with patch.object(self.app.logger,'warning') as warning:
            for path in ['/?conversation_id=1','/export-conversation/1','/dashboard','/dashboard/export']:
                response=self.client.get(path)
                self.assertEqual(response.status_code,500)
                self.assertNotIn(b'PRIVATE',response.data); self.assertNotIn(b'Traceback',response.data)
            self.assertNotIn('PRIVATE',str(warning.call_args_list))
        self.assertEqual(self.client.get('/missing').status_code,404)

    def test_profile_database_valueerror_not_shown(self):
        def fail(query):
            if query.updates: raise ValueError('PRIVATE SQL details')
        self.db.before_execute=fail
        self.assertEqual(self.post('/dashboard/profile',{'action':'display_name','display_name':'Valid name'}).status_code,302)
        with self.client.session_transaction() as state:
            self.assertEqual(state['_flashes'][-1],('error','Profile could not be saved. Try again later.'))

    def test_production_refuses_development_debug_server(self):
        import os, runpy
        from pathlib import Path
        with patch('dotenv.load_dotenv'), patch('google.genai.Client'), patch('supabase.create_client'), patch('flask.Flask.run') as server, patch.dict(os.environ, {'APP_ENV':'production','FLASK_SECRET_KEY':'offline-test-only','GEMINI_API_KEY':'offline','SUPABASE_URL':'https://offline.invalid','SUPABASE_KEY':'offline'}):
            with self.assertRaisesRegex(RuntimeError,'development server is disabled'):
                runpy.run_path(str(Path(self.module.__file__)),run_name='__main__')
            server.assert_not_called()
