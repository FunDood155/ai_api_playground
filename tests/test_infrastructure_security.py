"""Offline coverage for hosted isolation, CSP and diagnostic output."""
import io
import logging
from unittest import TestCase

from flask import Flask, render_template_string

from backend.security_controls import configure_security, https_origin
from backend.terminal_logging import setup_hosted_logging
from support import load_test_app


class HostedSecurityTests(TestCase):
    def test_missing_or_unsafe_config_fails_without_echoing_values(self):
        for key in ('FLASK_SECRET_KEY', 'SUPABASE_KEY', 'SUPABASE_URL'):
            with self.assertRaisesRegex(RuntimeError, key):
                load_test_app({'VERCEL_ENV': 'production', key: ' '})
        with self.assertRaisesRegex(RuntimeError, 'SUPABASE_URL must be an HTTPS origin') as error:
            load_test_app({'VERCEL': '1', 'SUPABASE_URL': 'https://fixture-secret@offline.invalid'})
        self.assertNotIn('fixture-secret', str(error.exception))
        self.assertIsNone(https_origin('https://offline.invalid/?token=fixture'))

    def test_preview_blocks_application_reads_and_writes_before_services(self):
        module = load_test_app({'VERCEL_ENV': 'preview', 'APP_ENV': 'testing'}, abuse_controls=True)
        client = module.app.test_client()
        with client.session_transaction(base_url='https://offline.invalid') as cookie:
            cookie.update(user_id=1, session_version=1, dashboard_csrf='fixture')
        for method, route in (('GET', '/'), ('GET', '/dashboard'), ('POST', '/login'), ('POST', '/audio/upload-url')):
            response = client.open(route, method=method, base_url='https://offline.invalid')
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.headers['Cache-Control'], 'private, no-store')
        self.assertEqual(client.get('/static/theme.js', base_url='https://offline.invalid').status_code, 200)
        module.supabase.table.assert_not_called()
        module.supabase.rpc.assert_not_called()

    def test_core_csp_and_report_only_keep_resource_boundaries_distinct(self):
        app = Flask('header-fixture')
        app.secret_key = 'fixture-only'
        app.config['SUPABASE_URL'] = 'https://offline.invalid/'
        app.get('/')(lambda: render_template_string('<script nonce="{{ csp_nonce() }}"></script>'))
        configure_security(app, 'production')
        with app.test_client() as client:
            first = client.get('/', base_url='https://offline.invalid')
            second = client.get('/', base_url='https://offline.invalid')
        nonce = first.get_data(as_text=True).split('"')[1]
        self.assertNotIn(nonce, second.get_data(as_text=True))
        enforced = first.headers['Content-Security-Policy']
        report = first.headers['Content-Security-Policy-Report-Only']
        for directive in (f"'nonce-{nonce}'", "object-src 'none'", "frame-ancestors 'self'", "script-src-attr 'none'"):
            self.assertIn(directive, enforced)
        self.assertNotIn('unsafe-inline', enforced)
        self.assertNotIn('connect-src', enforced)
        self.assertIn("connect-src 'self' https://offline.invalid", report)
        self.assertIn("media-src 'self' blob:", report)
        self.assertNotIn('report-uri', report)
        self.assertIn('microphone=(self)', first.headers['Permissions-Policy'])
        self.assertEqual(first.headers['Strict-Transport-Security'], 'max-age=31536000')

    def test_hosted_diagnostics_bound_sdk_urls_tracebacks_and_private_arguments(self):
        root = logging.getLogger()
        handlers = root.handlers[:]
        sdk = [logging.getLogger(name) for name in ('httpx', 'httpcore')]
        sdk_levels = [logger.level for logger in sdk]
        output = io.StringIO()
        try:
            setup_hosted_logging(output)
            sdk[0].info('GET https://offline.invalid/?token=sentinel-url')
            sdk[1].warning('Authorization: sentinel-key')
            logger = logging.getLogger('fixture.application')
            try:
                raise RuntimeError('sentinel-password sentinel-prompt')
            except RuntimeError:
                logger.exception('Upstream error %s', 'sentinel-attachment')
            logger.warning('Request failed (%s)', 'sentinel-kind')
            logger.warning('Temporary voice upload cleanup could not be confirmed')
        finally:
            root.handlers[:] = handlers
            for logger, level in zip(sdk, sdk_levels):
                logger.setLevel(level)
        text = output.getvalue()
        self.assertNotIn('sentinel-', text)
        self.assertNotIn('Traceback', text)
        self.assertIn('Request failed (Exception)', text)
        self.assertIn('Temporary voice upload cleanup could not be confirmed', text)
