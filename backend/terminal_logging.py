"""Private-data-safe diagnostics for the hosted worker and dev server."""
import logging
import os
import sys
import time

from werkzeug.serving import WSGIRequestHandler

from backend.abuse_protection import MESSAGES as QUOTA_REASONS
from backend.conversation_titles import TITLE_FINISH_REASONS, TITLE_REJECTION_REASONS
from backend.model_fallback import MODEL_CATALOG, model_provider

# Match message templates, never interpolate arbitrary messages or their arguments.
_EVENTS = {
    'Prompt failure cleanup unavailable': ('DATABASE', 'Prompt failure cleanup unavailable'),
    'Chat outcome could not be confirmed': ('CHAT', 'Chat outcome could not be confirmed'),
    'Message search failed': ('DATABASE', 'Message search failed'),
    'Unable to load selectable messages': ('DATABASE', 'Unable to load selectable messages'),
    'Unable to check model metadata': ('GEMINI', 'Unable to check model metadata'),
    'Shared generation lease release was unavailable.': ('DATABASE', 'Shared generation lease release unavailable'),
    'Chat recovery readiness read failed': ('DATABASE', 'Chat recovery readiness read failed'),
    'Conversation state update could not be confirmed': ('DATABASE', 'Conversation state update could not be confirmed'),
    'Temporary voice upload cleanup could not be confirmed': ('STORAGE', 'Temporary voice upload cleanup could not be confirmed'),
    'Temporary workspace upload cleanup could not be confirmed': ('STORAGE', 'Temporary workspace upload cleanup could not be confirmed'),
    'Shutting down...': ('SERVER', 'Development server stopping'),
    '[AI Title] Empty model response': ('AI Title', 'Empty model response'),
    '[AI Title] Valid AI title generated': ('AI Title', 'Valid AI title generated'),
    '[AI Title] AI title saved successfully': ('AI Title', 'AI title saved successfully'),
}
for _text in (
    'Skipped: current title differs from fallback', 'Skipped: first prompt not eligible',
    'Skipped: first-prompt fallback mismatch', 'Skipped: duplicate or cancelled attempt',
    'Save skipped by manual-rename/attempt guard', 'Save did not update database row',
    'Skipped: no eligible title model', 'Skipped: title credentials unavailable',
    'Kept prompt-derived fallback', 'Workspace fallback could not be confirmed',
    'Provider response was not final text',
):
    _EVENTS['[AI Title] ' + _text] = ('AI Title', _text)
_SUCCESS = {'[AI Title] Valid AI title generated', '[AI Title] AI title saved successfully'}
_EXCEPTIONS = {
    'Request failed (%s)': ('SERVER', 'Request failed'),
    '[AI Title] Backend save/check exception (%s)': ('AI Title', 'Backend save/check failed'),
    '[AI Title] Provider request failed (%s)': ('AI Title', 'Provider request failed'),
    '[AI Title] Provider request failed (%s, HTTP %d)': ('AI Title', 'Provider request failed'),
    '[AI Title] Response text unavailable (%s)': ('AI Title', 'Response text unavailable'),
}
# Only these fixed, known exception labels may be displayed. Unknown class names
# can themselves contain user data; no arbitrary class names are copied out.
_EXCEPTION_NAMES = frozenset({
    'Exception', 'RuntimeError', 'ValueError', 'TypeError', 'KeyError', 'AttributeError',
    'TimeoutError', 'ConnectionError', 'OSError', 'APIError', 'ClientError', 'ServerError',
    'GroqHTTPError', 'OpenRouterHTTPError', 'GroqUnknownOutcome', 'OpenRouterUnknownOutcome',
    'HTTPError', 'ReadTimeout', 'ConnectTimeout', 'RequestException', 'PermissionError',
})
_SOURCES = ('ai_playground.chat_titles', 'werkzeug')
_COLORS = {'INFO': '\033[34m', 'SUCCESS': '\033[32m', 'WARNING': '\033[33m', 'ERROR': '\033[31m'}


_TITLE_DIAGNOSTICS = {
    '[AI Title] Generated title rejected by validation: %s': ('Generated title rejected by validation', TITLE_REJECTION_REASONS),
    '[AI Title] Provider finish reason: %s': ('Provider finish reason', TITLE_FINISH_REASONS),
    '[AI Title] Admission blocked: %s': ('Admission blocked', QUOTA_REASONS),
}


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
    if record.name == 'werkzeug' and record.msg == 'HTTP response (%d)':
        args = record.args
        if isinstance(args, tuple) and len(args) == 1 and type(args[0]) is int:
            if 100 <= args[0] <= 599:
                return args[0]
    return None


class SafeDevelopmentRequestHandler(WSGIRequestHandler):
    """Do not construct access-log strings containing request URLs or queries."""
    def log_request(self, code='-', size='-'):
        if type(code) is str and code.isascii() and code.isdecimal() and len(code) == 3:
            code = int(code)
        if type(code) is not int or not 100 <= code <= 599:
            logging.getLogger('werkzeug').warning('HTTP response status unavailable')
            return
        level = logging.ERROR if code >= 500 else logging.WARNING if code >= 400 else logging.INFO
        logging.getLogger('werkzeug').log(level, 'HTTP response (%d)', code)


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
        elif template in _TITLE_DIAGNOSTICS:
            category = 'AI Title'
            message, allowed = _TITLE_DIAGNOSTICS[template]
            args = record.args
            if isinstance(args, tuple) and len(args) == 1 and type(args[0]) is str and args[0] in allowed:
                message += ': ' + args[0]
        elif template == '[AI Title] Selected provider %s, model %s':
            args = record.args
            if isinstance(args, tuple) and len(args) == 2:
                provider, model = args
                if (type(model) is str and model in MODEL_CATALOG and
                        type(provider) is str and provider == model_provider(model)):
                    category, message = 'AI Title', f'Selected provider {provider}, model {model}'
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


def setup_hosted_logging(stream=None):
    """Use a warning-only allowlist formatter for the dedicated Vercel worker."""
    root = logging.getLogger()
    handler = _SafeHandler(sys.stderr if stream is None else stream)
    handler.setLevel(logging.WARNING)
    handler.setFormatter(DevelopmentFormatter())
    for existing in root.handlers[:]:
        root.removeHandler(existing)
    root.addHandler(handler)
    # Suppress outbound HTTP access logs, which may contain signed URL queries.
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)
    return handler


class _DevelopmentRoute(logging.Filter):
    """Route once through our handler using public logging APIs.

    Returning False here prevents later framework handlers or ancestor handlers
    from printing the original record.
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
            if record.name == 'werkzeug' and status is None:
                return False  # The fixed local banner already describes startup.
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
