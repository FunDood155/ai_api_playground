# Testing infrastructure — Phase 4

This is a test-only layer on unaccepted Phase 3. It does not approve a merge or
change production behavior. All results below use synthetic data and fake
Gemini/Supabase implementations; none establish real-service correctness.

## Run locally

Use Python 3.12 (verified here: 3.12.14), with the application's existing
`requirements.txt`. No additional Python test framework is required. From the
project folder in VS Code, one-time setup on Windows PowerShell:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe tools/run_tests.py
```

On macOS/Linux:

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python tools/run_tests.py
```

With the appropriate environment active, the everyday command is
`python tools/run_tests.py`. For focused reliability/infrastructure checks use
`python tools/run_tests.py --quick`; to check repeatability use
`python tools/run_tests.py --repeat 2`. Each pass reports its own count and
failures; any failure returns a nonzero exit status. The runner works from other
working directories, resolves the project from its own location and compiles
`app.py`, `model_fallback.py`, and `security_controls.py` before discovery.

Package installation requires package-index access. Test execution requires no
credentials, `.env`, running application, database, or internet. The runner blocks
socket connections during discovery and execution. `tests/support.py` imports the
application using mocked SDK constructors and a cleared environment populated
with synthetic values. Explicit overrides remain available for startup-validation
tests. Independent imports get independent configuration and throttle state.

For the original direct entry points (without the runner's socket guard):

```sh
python -m py_compile app.py model_fallback.py security_controls.py
python -m unittest discover -s tests -v
python -m unittest discover -s tests -p 'test_reliability.py' -v
```

Always limit discovery to `tests/`. The root `test_gemini.py` is a live-provider
script and is deliberately excluded. Do not run it as an offline test.

## Inventory and changes

The starting commit contains 13 `tests/test_*.py` modules and 168 passing unittest
cases. They cover reliability outcome contracts, activation controls, model
fallback, authentication/security, authorization, titles, sidebar, preferences,
activity/dashboard, PDF badges and avatars. Route tests use real Flask sessions
with in-memory database/provider fakes; helpers use deterministic mocks. These do
not exercise PostgreSQL locking, RLS, real quotas, network transport or deployment.
Phase 3's reported 72 temporary browser checks were not a committed suite and are
not counted as reproducible coverage here.

Changed/new files:

| File | Purpose |
| --- | --- |
| `tests/support.py` | Shared isolated loader; no ambient credentials/configuration |
| `tests/test_themes.py` | Re-export shared loader for existing fixtures |
| `tests/test_completion_activation.py` | Explicit startup override, preserving invalid-selector assertion |
| `tests/test_test_support.py` | Four tests for ambient configuration, invalid overrides, independent controls and the real runner rejecting an accidental connection |
| `tests/test_reliability_boundaries.py` | Five tests covering insert failure, insert committed/response lost, RPC not executed, definitive provider failure contracts and foreign-message cleanup isolation |
| `tools/run_tests.py` | Portable discovery, syntax checks, offline guard, quick/repeat modes |
| `tests/browser/server.py` | Disposable loopback Flask server using synthetic users, messages and providers |
| `tests/browser/smoke.cjs` | Six optional browser scenarios; external requests intercepted/blocked |
| `.github/workflows/offline-tests.yml` | Read-only CI, pinned checkout action, existing requirements, repeated Python suite |
| `docs/testing-infrastructure.md` | Setup, evidence, defects and acceptance limits |

The existing `tests/test_database_rpc.cjs` embedded-PGlite checks remain separate
and were not rerun in this phase. Native PostgreSQL concurrency checks and Stage 6
migration activation remain **DEFERRED**. No migration, RPC selector, dependency,
application source, template or static asset was changed.

## Optional browser smoke suite

Use an already available Node.js, Playwright module and Chromium executable/cache.
No framework, browser binary or runtime package was added to this repository.
Also supply an existing `node_modules` directory containing **marked 15.0.12** and
**DOMPurify 3.4.17**. Those exact assets satisfy the application's pinned SRI checks;
the suite serves them from disk instead of allowing CDN requests. Do not remove
SRI or use arbitrary versions to make a test pass.

For an environment that already has these prerequisites (paths are examples):

```powershell
$env:TEST_PYTHON = "$PWD\.venv\Scripts\python.exe"
$env:PLAYWRIGHT_MODULE = 'C:\existing-tools\node_modules\playwright'
$env:BROWSER_ASSET_DIR = 'C:\existing-assets\node_modules'
$env:CHROMIUM_EXECUTABLE = 'C:\existing-browser\chrome.exe'
node tests/browser/smoke.cjs
```

On macOS/Linux:

```sh
TEST_PYTHON="$PWD/.venv/bin/python" \
PLAYWRIGHT_MODULE=/existing-tools/node_modules/playwright \
BROWSER_ASSET_DIR=/existing-assets/node_modules \
CHROMIUM_EXECUTABLE=/existing-browser/chromium \
node tests/browser/smoke.cjs
```

`PLAYWRIGHT_MODULE` can be omitted when normal Node module resolution finds
Playwright. `CHROMIUM_EXECUTABLE` can be omitted for an existing Playwright browser
cache. Specialized existing runtimes can supply `CHROMIUM_ARGS_JSON` (JSON array
of launch arguments). Do not install extra dependencies solely to run this suite
without separately reviewing that change.

The script starts and stops its own ephemeral loopback server. Its fake password
is test-only, sessions stay local, requests outside the fake origin are blocked,
and the two pinned browser assets are fulfilled locally. The server must not be
exposed or used for normal accounts. Every scenario gets a new browser context;
a synthetic login cookie is reused to avoid exceeding the application's login
throttle. Exit 2 means missing prerequisites, exit 1 means a failed assertion,
exit 0 means all scenarios passed. Missing prerequisites must be recorded as
**NOT RUN — BLOCKED**, not a passing check.

## Executed verification

| Check | Result |
| --- | --- |
| Baseline `python -m unittest discover -s tests -v` | 168 passed, 0 failed/skipped |
| `python tools/run_tests.py --quick` | 38 passed, 0 failed/skipped |
| `python tools/run_tests.py --repeat 2` | 177 passed per pass, 0 failed/skipped |
| `python -m unittest discover -s tests -v` after changes | 177 passed, 0 failed/skipped |
| `node --check tests/browser/smoke.cjs` | Passed |
| Optional browser suite, Chromium, 390 x 844 viewport | 4 passed, 2 failed, 0 skipped |
| GitHub-hosted CI | Not claimed as executed; workflow provided for subsequent runs |
| Real Gemini/Supabase and user local manual acceptance | NOT RUN / NOT STARTED |

Browser suite command: `node tests/browser/smoke.cjs`, with the existing-runtime
paths supplied through the environment variables above. This environment used
Node 24.22.1, Python 3.12.14, the available Playwright package and an existing Sparticuz
Chromium. Its standard launch arguments were passed through
`CHROMIUM_ARGS_JSON`, excluding `--single-process`. No packages were installed.

The four passing browser scenarios cover normal saved chat surviving refresh,
unknown outcome acknowledgement/draft refresh/no replay, confirmed failure with
Retry, and 409 request-in-progress. All six check duplicate submit suppression,
draft preservation, restored controls and no uncaught JavaScript errors up to
their failing assertion. Unknown recovery checks the acknowledgement gate and
narrow layout.

**Open Phase 3 defect:** both the network-loss and non-JSON/HTML-response scenarios
fail the expectation that one failed send renders one `.error-message`; actual
count is two. Reproduction: open a synthetic chat, submit once with fetch aborted
(or a 502 HTML response), observe the recovery gate, refresh, acknowledge history,
then submit once again. The browser suite retains this failure with nonzero exit;
it is neither skipped nor treated as expected success. Draft/review/no-replay
checks pass before the duplicate-notice assertion. The production catch path in
`templates/index.html` calls `showRecovery` and also appends another error
container. This is reported for a separate Phase 3 fix, not repaired here.

## Repository and acceptance gates

Base branch: `feature/reliability_error_recovery`, exact parent
`4ac0a10823a9a2cf2ff9a768def9024a8d1dd10a`.
Phase 4 branch: `feature/testing_infrastructure`.
Requested commit message: ` strengthening the testing infrastructure ` (including
one leading and trailing space). `main` remains
`d1b51e1bb60361d05841a0ed40d5f471247801cb`; Phase 3 is unchanged.
No merge, deployment, live database call or SQL application was performed.

The CI file uses `contents: read`, no secrets, no persisted checkout credentials,
no deploy steps and no databases. Only dependency setup uses the network; tests
run under the socket guard. It runs on pushes to this Phase 4 branch and pull
requests. Browser smoke checks are deliberately outside core CI while their
prerequisites vary and the legitimate Phase 3 failure remains unresolved.

Phase 3 manual acceptance is **NOT STARTED**. Phase 3 and Phase 4 merges are
**NOT AUTHORIZED**. Next steps, when time permits:

1. Review the duplicate-notice defect and authorize a focused fix on Phase 3.
   Integrating corrected Phase 3 into Phase 4 requires a separately approved,
   non-destructive plan; no silent rebase/history rewrite. Retest the combined code.
2. Locally test real chat/send/refresh, model and fallback choice; failed/unknown
   recovery, draft refresh and explicit retry without duplicate sends.
3. Check sidebar management, search/jump, copy, selected exports, dashboard/profile,
   themes/avatar and narrow-window layout using normal application functions.
4. Review the new testing branch and its CI results separately. Any merge requires
   the user's explicit acceptance; Phase 3 must be accepted before Phase 4.

Automation does not substitute for these manual checks. Do not deliberately break
the live database, expose secrets or apply deferred Stage 6 migrations for tests.
