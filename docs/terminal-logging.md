# Development terminal output

Enabled only in the `python app.py` entry point, after the production-mode guard
and before the threaded Flask/Werkzeug server starts.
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
The fixed loopback banner is a startup announcement, not a fabricated successful
chat or database event.

## Privacy and framework integration

The formatter matches known fixed message templates. It does not interpolate
arbitrary messages/arguments or render traceback/stack contents. Known safe
exception names and numeric HTTP statuses are retained. Unknown diagnostics keep
their severity but use a generic safe summary; their raw details are deliberately
unavailable in this console. Validation rejection reasons are summarized.
No request URLs, search/recovery query strings, provider exception strings,
private values, filenames, messages or titles are printed. The only URL printed
is the fixed loopback startup address.

Setup uses public named-logger filters and a single safe stream handler. Filters
stop further handling, so later framework handlers cannot print raw records.
Repeated setup does not duplicate records; the root logger is untouched. Managed
sources are the app logger, `ai_playground.chat_titles`, and `werkzeug`. This is
not a global redactor for unrelated third-party/custom logging configurations.

`SafeDevelopmentRequestHandler` logs numeric response status without constructing
an access-log string containing a URL. Successful access records and redundant
framework startup chatter are quiet. HTTP 4xx/5xx retain status and severity;
unknown warning/error formats receive safe generic summaries. If the output
stream fails, the handler does not dump original messages or arguments.

## Development runtime

`python app.py` binds only `127.0.0.1:5000`, with Werkzeug request threads,
`debug=True`, `use_reloader=False`, and `use_debugger=False`. The production-mode
guard remains in place. LiveReload, its dependency pin, websocket endpoint and
file watches are removed. Refresh the browser manually after template/static
changes; restart the process after Python changes. No second reloader process or
interactive debugger is started. Production WSGI imports remain unchanged.

## Verification

Tests use synthetic values and mocked SDK/database constructors. The isolated
logging tests cover colors, Windows fallback/VT detection, privacy, safe status
and exception summaries, warning/error visibility, repeated setup, late framework
handlers, root isolation and WSGI import behavior. The full offline runner
includes this module.

Historical evidence before the threaded-server change: a local LiveReload server
was exercised with mocked service clients:
HTTP 200s were quiet, a 404 retained its status without its query string, and a
watched CSS change delivered a websocket reload notification. This does not
verify live Gemini/Supabase or Windows on a physical Windows terminal.

Current threaded-server evidence (2026-11-13): 18 logging unit tests passed as
part of the 223-test offline suite. The real entry-point subprocess with mocked
services passed 18 startup/concurrency/privacy assertions, including a quiet
successful request, sanitized 404, no reload script, and status/cancellation
responses while the synthetic provider was held. Physical Windows terminal
behavior and real-service concurrency remain local acceptance items.
