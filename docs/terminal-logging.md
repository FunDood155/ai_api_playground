# Development terminal output

Enabled only in the `python app.py` entry point, after the production-mode guard
and before the existing LiveReload server, watches and `serve()` call.
WSGI imports and offline test imports do not initialize this logging setup.
No dependencies, persistent logs, business-event instrumentation or database
changes are added.

Each line has local `HH:MM:SS`, severity and a fixed category. Information is
blue, confirmed success green, warnings yellow, and errors red. `NO_COLOR`
(including an empty value), redirected streams and `TERM=dumb` disable ANSI.
Windows consoles without existing virtual-terminal support fall back to plain
text; console settings are not changed.

Illustrative sanitized before/after for the same existing application warning:

```text
Before: [WARNING in app] Message search failed
After:  14:05:21  WARNING  [DATABASE]  Message search failed
```

Only the existing confirmed title-generation/save events receive the SUCCESS
presentation label. Their underlying Python logging levels are unchanged.
“Starting development server” describes LiveReload's pre-bind announcement;
it is not a fabricated successful-start or completed-chat event.

## Privacy and framework integration

The formatter matches known fixed message templates. It does not interpolate
arbitrary messages/arguments or render traceback/stack contents. Known safe
exception names and numeric HTTP statuses are retained. Unknown diagnostics keep
their severity but use a generic safe summary; their raw details are deliberately
unavailable in this console. Validation rejection reasons are summarized.
No request URLs, search/recovery query strings, provider exception strings,
private values, filenames, messages or titles are printed. The only URL printed
is the fixed loopback startup address.

Setup uses public named-logger filters and a single safe stream handler. The
filters route records directly and stop further handling because LiveReload
adds its own handlers inside `serve()`. Repeated setup and those later handlers
do not duplicate or print the original records. The root logger is untouched.
The managed sources are the app logger, `ai_playground.chat_titles`, `livereload`,
`tornado`, `tornado.access`, `tornado.application`, `tornado.general`, and
`werkzeug`. This is not a global redactor for unrelated third-party/custom
logging configurations.

Successful Tornado access records (including static requests) and INFO-level
LiveReload browser-connection chatter are suppressed. All warning/error records
are retained, including HTTP 4xx/5xx. Unknown access formats are summarized,
not selectively suppressed. File-change/reload events remain visible without
paths. If the stream itself fails, the handler does not use logging's unsafe
fallback that would dump the original message and arguments.

## Verification

Tests use synthetic values and mocked SDK/database constructors. The isolated
logging tests cover colors, Windows fallback/VT detection, privacy, safe status
and exception summaries, warning/error visibility, repeated setup, late framework
handlers, root isolation and WSGI import behavior. The full offline runner
includes this module.

A real local LiveReload server was also exercised with mocked service clients:
HTTP 200s were quiet, a 404 retained its status without its query string, and a
watched CSS change delivered a websocket reload notification. This does not
verify live Gemini/Supabase or Windows on a physical Windows terminal.
