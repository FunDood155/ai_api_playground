"""Infrastructure safety/isolation checks, not application behavior changes."""
from contextlib import redirect_stderr, redirect_stdout
import io
import os
import socket
import sys
import unittest
from unittest.mock import patch
from support import load_test_app
from tools.run_tests import main as run_tests


class OfflineFixtureTests(unittest.TestCase):
    def test_ambient_production_and_rpc_settings_do_not_change_fixture(self):
        with patch.dict(os.environ, {'APP_ENV':'production', 'AI_COMPLETION_RPC':'unapproved',
                                     'SUPABASE_KEY':'synthetic-ambient-value'}):
            module = load_test_app()
        self.assertEqual(module.app.config['APP_ENV'], 'testing')
        self.assertFalse(module.app.config['SESSION_COOKIE_SECURE'])
        self.assertEqual(module.app.config['AI_COMPLETION_RPC'], 'complete_ai_prompt_with_model')

    def test_explicit_startup_override_still_validates(self):
        with self.assertRaisesRegex(ValueError, 'APP_ENV'):
            load_test_app(environment={'APP_ENV':'invalid'})

    def test_each_app_gets_independent_mutable_controls(self):
        first, second = load_test_app(), load_test_app()
        first.login_throttle.allow('fake-client', 'fake-user')
        first.app.config['AI_COMPLETION_RPC'] = 'complete_ai_prompt_with_model_v2'
        self.assertEqual(len(second.login_throttle.entries), 0)
        self.assertEqual(second.app.config['AI_COMPLETION_RPC'], 'complete_ai_prompt_with_model')

    def test_runner_rejects_accidental_connection_and_restores_import_paths(self):
        # Execute the real runner around a deliberately network-using test.
        # No connection leaves the process, even if localhost is available.
        def accidental_connection():
            socket.create_connection(('127.0.0.1', 9), timeout=0.01)
        output = io.StringIO()
        probe = unittest.TestSuite([unittest.FunctionTestCase(accidental_connection)])
        original_paths = sys.path.copy()
        with patch('unittest.TestLoader.discover', return_value=probe), \
             redirect_stdout(output), redirect_stderr(output):
            status = run_tests([])
        self.assertEqual(status, 1)
        self.assertIn('Offline tests attempted a network connection', output.getvalue())
        self.assertEqual(sys.path, original_paths)
