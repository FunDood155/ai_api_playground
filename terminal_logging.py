"""Private-data-safe console presentation, enabled only by the dev entry point."""
import logging
import os
import sys
import time

# Match message templates, never interpolate arbitrary messages or their arguments.
_EVENTS = {
    'Prompt failure cleanup unavailable': ('DATABASE', 'Prompt failure cleanup unavailable'),
    'Chat outcome could not be confirmed': ('CHAT', 'Chat outcome could not be confirmed'),
    'Message search failed': ('DATABASE', 'Message search failed'),
    'Unable to load selectable messages': ('DATABASE', 'Unable to load selectable messages'),
    'Unable to check model metadata': ('GEMINI', 'Unable to check model metadata'),
    'Start watching changes': ('SERVER', 'Watching for file changes'),
    'Start detecting changes': ('SERVER', 'Detecting file changes'),
    'Watch current working directory': ('SERVER', 'Watching for file changes'),
    'Shutting down...': ('SERVER', 'Development server stopping'),
    'Error sending message': ('SERVER', 'LiveReload message delivery failed'),
    '[AI Title] Empty model response': ('AI Title', 'Empty model response'),
    '[AI Title] Valid AI title generated': ('AI Title', 'Valid AI title generated'),
    '[AI Title] AI title saved successfully': ('AI Title', 'AI title saved successfully'),
}
for _text in (
    'Skipped: current title differs from fallback', 'Skipped: first prompt not eligible',
    'Skipped: first-prompt fallback mismatch', 'Skipped: duplicate or cancelled attempt',
    'Save skipped by manual-rename/attempt guard', 'Save did not update database row',
):
    _EVENTS['[AI Title] ' + _text] = ('AI Title', _text)
_SUCCESS = {'[AI Title] Valid AI title generated', '[AI Title] AI title saved successfully'}
_EXCEPTIONS = {
    'Request failed (%s)': ('SERVER', 'Request failed'),
    '[AI Title] Backend save/check exception (%s)': ('AI Title', 'Backend save/check failed'),
    '[AI Title] Gemini API/SDK exception (%s)': ('GEMINI', 'AI title API/SDK request failed'),
    '[AI Title] Gemini API/SDK exception (%s, HTTP %d)': ('GEMINI', 'AI title API/SDK request failed'),
    '[AI Title] Response text unavailable (%s)': ('AI Title', 'Response text unavailable'),
}
# Only these fixed, known exception labels may be displayed. Unknown class names
# can themselves contain user data; no arbitrary class names are copied out.
_EXCEPTION_NAMES = frozenset({
    'Exception', 'RuntimeError', 'ValueError', 'TypeError', 'KeyError', 'AttributeError',
    'TimeoutError', 'ConnectionError', 'OSError', 'APIError', 'ClientError', 'ServerError',
    'HTTPError', 'ReadTimeout', 'ConnectTimeout', 'RequestException', 'PermissionError',
})
_SOURCES = ('ai_playground.chat_titles', 'livereload', 'tornado', 'tornado.access',
            'tornado.application', 'tornado.general', 'werkzeug')
_COLORS = {'INFO': '\033[34m', 'SUCCESS': '\033[32m', 'WARNING': '\033[33m', 'ERROR': '\033[31m'}


def _color_supported(stream):
    if 'NO_COLOR' in os.environ or os.environ.get('TERM') == 'dumb':
        return False
    try:
        if not stream.isatty():
            return False
        if os.name == 'nt':
            # Git Bash / MSYS2 support ANSI colors even when the Windows
            # console virtual-terminal mode check reports unsupported.
            msystem = os.environ.get('MSYSTEM', '').upper()
            if msystem.startswith(('MINGW', 'MSYS', 'UCRT', 'CLANG')):
                return True
            # Do not alter the user's terminal settings. Plain text is safe when
            # the Windows console has not already enabled virtual-terminal output.
            import ctypes
            import msvcrt
            mode = ctypes.c_ulong()
            handle = msvcrt.get_osfhandle(stream.fileno())
            return bool(ctypes.windll.kernel32.GetConsoleMode(ctypes.c_void_p(handle), ctypes.byref(mode))
                        and mode.value & 4)
        return True
    except Exception:  # Optional terminal capability checks must never block startup.
        return False


def _access_status(record):
    # Tornado WSGI and RequestHandler both use this public access-log template.
    if record.name == 'tornado.access' and record.msg == '%d %s %.2fms':
        args = record.args
        if isinstance(args, tuple) and len(args) == 3 and type(args[0]) is int:
            if 100 <= args[0] <= 599:
                return args[0]
    return None


class DevelopmentFormatter(logging.Formatter):
    """Build only known-safe output; never append traceback, stack or raw args."""
    def __init__(self, color=False):
        super().__init__()
        self.color = color

    def format(self, record):
        level = 'ERROR' if record.levelno >= logging.ERROR else (
            'WARNING' if record.levelno >= logging.WARNING else 'INFO')
        category = 'AI Title' if record.name == 'ai_playground.chat_titles' else 'SERVER'
        message = 'Diagnostic recorded; private details omitted'
        template = record.msg if type(record.msg) is str else None
        status = _access_status(record)
        if status is not None:
            message = 'HTTP %d' % status
        elif template in _EVENTS:
            category, message = _EVENTS[template]
            if template in _SUCCESS and record.levelno < logging.ERROR and not record.exc_info:
                level = 'SUCCESS'
        elif template in _EXCEPTIONS:
            category, message = _EXCEPTIONS[template]
            args = record.args if isinstance(record.args, tuple) else ()
            kind = args[0] if args and type(args[0]) is str else None
            message += ' (%s)' % (kind if kind in _EXCEPTION_NAMES else 'Exception')
            if template.endswith('HTTP %d)') and len(args) == 2:
                if type(args[1]) is int and 100 <= args[1] <= 599:
                    message += ', HTTP %d' % args[1]
        elif template == '[AI Title] Generated title rejected by validation: %s':
            category, message = 'AI Title', 'Generated title rejected by validation'
        elif record.name == 'livereload' and template:
            if template.startswith('Serving on http://'):
                message = 'Starting development server'  # emitted before bind
            elif template == 'Reload %s waiters: %s':
                message = 'File change detected; notifying browsers'
        if record.exc_info and record.exc_info[0]:
            kind = getattr(record.exc_info[0], '__name__', '')
            message += ' (%s)' % (kind if kind in _EXCEPTION_NAMES else 'Exception')
        timestamp = time.strftime('%H:%M:%S', time.localtime(record.created))
        line = '%s  %-7s  %-10s  %s' % (timestamp, level, '[' + category + ']', message)
        return _COLORS[level] + line + '\033[0m' if self.color else line


class _SafeHandler(logging.StreamHandler):
    def handleError(self, record):
        # logging's default error reporter dumps the original message/arguments.
        # A broken output stream must never expose them through that fallback.
        pass


class _DevelopmentRoute(logging.Filter):
    """Route once through our handler using public logging APIs.

    LiveReload adds a handler during serve(). Returning False here prevents its
    later handler (or an ancestor handler) from printing the original record.
    No framework methods or private attributes are patched.
    """
    def __init__(self, handler):
        super().__init__()
        self.handler = handler

    def filter(self, record):
        if record.levelno < logging.WARNING:
            status = _access_status(record)
            if status is not None and status < 400:
                return False
            if (record.name == 'livereload' and type(record.msg) is str
                    and record.msg.startswith('Browser Connected:')):
                return False
        self.handler.handle(record)
        return False


def setup_development_logging(app_logger, stream=None):
    """Opt in on dev startup only; leave the root logger and WSGI imports alone."""
    stream = sys.stderr if stream is None else stream
    existing = next((f for f in app_logger.filters if isinstance(f, _DevelopmentRoute)), None)
    handler = existing.handler if existing else _SafeHandler(stream)
    handler.setStream(stream)
    handler.setFormatter(DevelopmentFormatter(_color_supported(stream)))
    route = existing or _DevelopmentRoute(handler)
    sources = [app_logger] + [logging.getLogger(name) for name in _SOURCES]
    for logger in sources:
        logger.filters[:] = [f for f in logger.filters if not isinstance(f, _DevelopmentRoute)]
        logger.addFilter(route)
        if handler not in logger.handlers:
            logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False
    if not existing:
        # Fixed loopback startup banner, never derived from a request URL.
        stream.write('AI API Playground - Development Server\n  Local: http://127.0.0.1:5000\n\n')
        stream.flush()
    return handler
