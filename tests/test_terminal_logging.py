"""Offline development-console tests; every private value below is synthetic."""
import io
import logging
import os
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import Mock, patch

from backend.terminal_logging import DevelopmentFormatter, setup_development_logging, _SOURCES


class TTY(io.StringIO):
    def isatty(self):
        return True


class TerminalLoggingTests(unittest.TestCase):
    def setUp(self):
        self.app_logger = logging.getLogger('terminal_logging_test_app')
        self.loggers = [self.app_logger] + [logging.getLogger(n) for n in _SOURCES]
        self.states = [(l, l.level, l.propagate, l.disabled, l.handlers[:], l.filters[:]) for l in self.loggers]
        for logger in self.loggers:
            logger.handlers.clear()
            logger.filters.clear()
            logger.disabled = False
        self.output = io.StringIO()

    def tearDown(self):
        for logger, level, propagate, disabled, handlers, filters in self.states:
            logger.handlers[:] = handlers
            logger.filters[:] = filters
            logger.setLevel(level)
            logger.propagate = propagate
            logger.disabled = disabled

    def setup(self, stream=None):
        return setup_development_logging(self.app_logger, self.output if stream is None else stream)

    def test_local_timestamp_and_plain_warning(self):
        self.setup()
        self.app_logger.warning('Chat outcome could not be confirmed')
        line = self.output.getvalue().splitlines()[-1]
        self.assertRegex(line, r'^\d{2}:\d{2}:\d{2}  WARNING  \[CHAT\]')
        self.assertNotIn('\033', line)
        with patch('backend.terminal_logging.time.localtime', return_value=(2026, 1, 1, 14, 5, 21, 0, 1, 0)):
            self.assertTrue(DevelopmentFormatter().format(logging.makeLogRecord({'msg':'safe','levelno':logging.INFO})).startswith('14:05:21'))

    def test_categories_and_confirmed_success(self):
        self.setup()
        title = logging.getLogger('ai_playground.chat_titles')
        title.warning('[AI Title] AI title saved successfully')
        title.warning('[AI Title] Generated title rejected by validation: %s', 'private synthetic title')
        self.app_logger.warning('Prompt failure cleanup unavailable')
        self.app_logger.warning('Unable to check model metadata')
        output = self.output.getvalue()
        for expected in ('SUCCESS  [AI Title]', 'WARNING  [AI Title]', '[DATABASE]', '[GEMINI]'):
            self.assertIn(expected, output)
        self.assertNotIn('private synthetic title', output)
        self.assertEqual(output.count('SUCCESS'), 1)

    def test_colors_no_color_and_redirects(self):
        with patch.dict(os.environ, {'TERM':'xterm'}, clear=True), patch('backend.terminal_logging.os.name', 'posix'):
            tty = TTY()
            self.setup(tty)
            self.app_logger.warning('Chat outcome could not be confirmed')
            self.assertIn('\033[33m', tty.getvalue())
            with patch.dict(os.environ, {'NO_COLOR':''}):
                out = TTY();self.setup(out);self.app_logger.error('private')
                self.assertNotIn('\033', out.getvalue())
            plain = io.StringIO();self.setup(plain);self.app_logger.info('private')
            self.assertNotIn('\033', plain.getvalue())
            with patch.dict(os.environ, {'TERM':'dumb'}):
                out = TTY();self.setup(out);self.app_logger.error('private')
                self.assertNotIn('\033', out.getvalue())
        for level, color in [('INFO','34'),('SUCCESS','32'),('WARNING','33'),('ERROR','31')]:
            msg = '[AI Title] Valid AI title generated' if level=='SUCCESS' else 'private'
            record = logging.makeLogRecord({'msg':msg,'levelno':getattr(logging, level, logging.INFO)})
            self.assertIn('\033['+color+'m',DevelopmentFormatter(True).format(record))

    def test_git_bash_color_support_and_safe_fallbacks(self):
        with patch('backend.terminal_logging.os.name', 'nt'), patch.dict(
            os.environ, {'MSYSTEM': 'MINGW64', 'TERM': 'xterm'}, clear=True
        ):
            colored = TTY()
            self.setup(colored)
            self.app_logger.info('Chat outcome could not be confirmed')
            self.assertIn('\033[34m', colored.getvalue())
            with patch.dict(os.environ, {'NO_COLOR': ''}):
                opted_out = TTY()
                self.setup(opted_out)
                self.app_logger.warning('Message search failed')
                self.assertNotIn('\033', opted_out.getvalue())
            redirected = io.StringIO()
            self.setup(redirected)
            self.app_logger.warning('Message search failed')
            self.assertNotIn('\033', redirected.getvalue())

    def test_windows_console_failure_falls_back(self):
        with patch('backend.terminal_logging.os.name','nt'), patch.dict(os.environ,{},clear=True):
            out = TTY();self.setup(out);self.app_logger.warning('private')
            self.assertNotIn('\033', out.getvalue())

    def test_windows_vt_console_is_detected_without_changing_settings(self):
        import ctypes
        from types import SimpleNamespace
        class Console(TTY):
            def fileno(self):
                return 2
        def get_mode(handle, mode):
            self.assertEqual(handle.value, 1234567890123)
            mode._obj.value = 4
            return 1
        kernel = SimpleNamespace(GetConsoleMode=Mock(side_effect=get_mode))
        with patch('backend.terminal_logging.os.name','nt'), patch.dict(os.environ,{},clear=True), \
             patch.dict(sys.modules,{'msvcrt':SimpleNamespace(get_osfhandle=lambda fd:1234567890123)}), \
             patch.object(ctypes,'windll',SimpleNamespace(kernel32=kernel),create=True):
            out=Console();self.setup(out);self.app_logger.warning('Message search failed')
            self.assertIn('\033[33m',out.getvalue())
        kernel.GetConsoleMode.assert_called_once()

    def test_exception_records_never_get_success_presentation(self):
        self.setup()
        try:
            raise RuntimeError('SYNTHETIC_SECRET')
        except RuntimeError:
            self.app_logger.error('[AI Title] AI title saved successfully',exc_info=True)
        self.assertNotIn('SUCCESS',self.output.getvalue())
        self.assertIn('ERROR',self.output.getvalue())
        self.assertNotIn('SYNTHETIC_SECRET',self.output.getvalue())

    def test_repeated_setup_and_late_framework_handler_do_not_duplicate(self):
        first = self.setup();second = self.setup()
        self.assertIs(first, second)
        raw = io.StringIO()
        # Framework handlers installed after setup must never print raw records.
        logging.getLogger('werkzeug').addHandler(logging.StreamHandler(raw))
        self.app_logger.warning('Message search failed')
        logging.getLogger('werkzeug').error('secret framework details')
        logging.getLogger('werkzeug').exception('secret framework details')
        self.assertEqual(raw.getvalue(),'')
        self.assertEqual(self.output.getvalue().count('Development Server'),1)
        self.assertEqual(self.output.getvalue().count('Message search failed'),1)
        self.assertEqual(self.output.getvalue().count('ERROR'),2)

    def test_private_messages_urls_args_and_tracebacks_are_not_rendered(self):
        self.setup()
        private='SYNTHETIC_PASSWORD prompt title cookie csrf https://private.invalid/?token=SECRET'
        try:
            raise ValueError(private)
        except ValueError:
            self.app_logger.exception(private, stack_info=True)
        self.app_logger.warning('Request failed (%s)',private)
        logging.getLogger('werkzeug').error(private)
        self.app_logger.warning('%s',private)
        output=self.output.getvalue()
        for value in ('SYNTHETIC_PASSWORD','prompt title','cookie','csrf','private.invalid','SECRET','Traceback','Stack ('):
            self.assertNotIn(value,output)
        self.assertIn('ValueError',output)
        self.assertIn('Request failed (Exception)',output)

    def test_unknown_message_objects_are_never_stringified(self):
        class Private:
            def __str__(self):
                raise AssertionError('should not stringify private objects')
        self.setup();self.app_logger.error(Private())
        self.assertIn('ERROR',self.output.getvalue())

    def test_http_status_only_and_success_noise_control(self):
        self.setup();access=logging.getLogger('werkzeug')
        for status in (200,204,304,400,401,403,404,409,429,500,502):
            level=logging.INFO if status<400 else (logging.WARNING if status<500 else logging.ERROR)
            access.log(level,'HTTP response (%d)',status)
        output=self.output.getvalue()
        for status in (200,204,304):self.assertNotIn('HTTP '+str(status),output)
        for status in (400,401,403,404,409,429,500,502):self.assertIn('HTTP '+str(status),output)
        self.assertNotIn('private',output);self.assertNotIn('SECRET',output)
        access.warning('HTTP response (%d)',200)
        self.assertIn('HTTP 200',self.output.getvalue(),'warnings must never be suppressed')

    def test_werkzeug_startup_noise_and_private_framework_warnings(self):
        self.setup();logger=logging.getLogger('werkzeug')
        logger.info(' * Running on http://private.invalid/?SECRET')
        logger.warning('private framework warning: %s','SECRET')
        output=self.output.getvalue()
        self.assertIn('WARNING',output)
        self.assertNotIn('private.invalid',output);self.assertNotIn('SECRET',output)
        self.assertNotIn('SUCCESS',output)

    def test_request_handler_logs_only_status_without_reading_request_path(self):
        from backend.terminal_logging import SafeDevelopmentRequestHandler
        self.setup()
        handler=object.__new__(SafeDevelopmentRequestHandler)
        # log_request deliberately does not require self.path/requestline.
        for code in (200, '404', 503):
            handler.log_request(code)
        output=self.output.getvalue()
        self.assertNotIn('HTTP 200',output)
        self.assertIn('HTTP 404',output);self.assertIn('HTTP 503',output)
        handler.log_request('invalid')
        self.assertIn('WARNING',self.output.getvalue())

    def test_development_entrypoint_is_threaded_loopback_without_reload(self):
        with patch('dotenv.load_dotenv'), patch('google.genai.Client'), patch('supabase.create_client'), \
             patch('flask.Flask.run') as run, patch('backend.terminal_logging.setup_development_logging'), \
             patch.dict(os.environ, {'APP_ENV':'testing','FLASK_SECRET_KEY':'offline-test-only',
                    'GEMINI_API_KEY':'offline','SUPABASE_URL':'https://offline.invalid','SUPABASE_KEY':'offline'}, clear=True):
            runpy.run_path(str(Path(__file__).resolve().parents[1]/'app.py'),run_name='__main__')
        self.assertEqual(run.call_count,1)
        self.assertEqual({key:run.call_args.kwargs[key] for key in
            ('host','port','threaded','debug','use_reloader','use_debugger','load_dotenv')},
            dict(host='127.0.0.1',port=5000,threaded=True,debug=True,
                 use_reloader=False,use_debugger=False,load_dotenv=False))

    def test_safe_exception_types_and_numeric_provider_status(self):
        self.setup();logger=logging.getLogger('ai_playground.chat_titles')
        logger.warning('[AI Title] Provider request failed (%s, HTTP %d)','GroqHTTPError',503)
        logger.warning('[AI Title] Backend save/check exception (%s)','RuntimeError')
        output=self.output.getvalue()
        self.assertIn('[AI Title]',output);self.assertIn('GroqHTTPError',output)
        self.assertIn('HTTP 503',output);self.assertIn('RuntimeError',output)

    def test_title_diagnostics_only_render_known_metadata(self):
        self.setup()
        logger = logging.getLogger('ai_playground.chat_titles')
        logger.info('[AI Title] Selected provider %s, model %s', 'gemini', 'gemini-3.5-flash-lite')
        logger.info('[AI Title] Selected provider %s, model %s', 'gemini', 'private-model')
        logger.info('[AI Title] Selected provider %s, model %s', 'private-provider', 'gemini-3.5-flash-lite')
        for message, safe in (
            ('Provider finish reason: %s', 'MAX_TOKENS'),
            ('Generated title rejected by validation: %s', 'Word count outside 2-7'),
            ('Admission blocked: %s', 'provider_budget'),
        ):
            logger.warning('[AI Title] ' + message, safe)
            logger.warning('[AI Title] ' + message, 'private-payload')
        output = self.output.getvalue()
        self.assertIn('Selected provider gemini, model gemini-3.5-flash-lite', output)
        self.assertIn('Provider finish reason: MAX_TOKENS', output)
        self.assertIn('Generated title rejected by validation: Word count outside 2-7', output)
        self.assertIn('Admission blocked: provider_budget', output)
        self.assertNotIn('private-model', output)
        self.assertNotIn('private-provider', output)
        self.assertNotIn('private-payload', output)

    def test_root_and_unrelated_loggers_are_not_changed(self):
        root=logging.getLogger();other=logging.getLogger('unrelated_terminal_test')
        before=[(l.level,l.handlers[:],l.filters[:],l.propagate) for l in (root,other)]
        self.setup()
        self.assertEqual(before,[(l.level,l.handlers[:],l.filters[:],l.propagate) for l in (root,other)])

    def test_module_import_has_no_logging_side_effects(self):
        root=logging.getLogger();before=(root.handlers[:],root.filters[:],root.level)
        runpy.run_path(str(Path(__file__).resolve().parents[1]/'backend/terminal_logging.py'))
        self.assertEqual(before,(root.handlers[:],root.filters[:],root.level))

    def test_wsgi_app_import_does_not_initialize_development_logging(self):
        from support import load_test_app
        with patch('backend.terminal_logging.setup_development_logging') as setup:
            module=load_test_app()
        setup.assert_not_called()
        self.assertFalse(any(isinstance(f,logging.Filter) and type(f).__name__=='_DevelopmentRoute' for f in module.app.logger.filters))


if __name__=='__main__':
    unittest.main()
