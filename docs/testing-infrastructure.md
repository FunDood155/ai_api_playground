# Testing infrastructure

Use this guide for current test commands and local application acceptance.
The [historical records below](#historical-records) describe earlier Phase 3/4
branches and counts; they are not current merge or branch instructions.

## Run locally

Use Python 3.12, with the application's existing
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

GitHub Actions runs the Python suite twice on pushes to `main` and on pull
requests. The browser suites are optional local checks and are not run by CI.

For the original direct entry points (without the runner's socket guard):

```sh
python -m py_compile app.py model_fallback.py security_controls.py
python -m unittest discover -s tests -v
python -m unittest discover -s tests -p 'test_reliability.py' -v
```

Always limit discovery to `tests/`. The root `test_gemini.py` is a live-provider
script and is deliberately excluded. Do not run it as an offline test.

## Optional browser suites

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

With the same environment, run a focused suite by choosing one of these scripts
under `tests/browser/`: `new_chat.cjs` (composer and layout), `sidebar.cjs`
(conversation navigation and controls), `dashboard_loading.cjs` (dashboard
form feedback and profile saves), or `auth_smoke.cjs` (login and registration).
`smoke.cjs` covers chat sending and recovery. The Python runner does not launch
these browser suites.

The chat smoke script starts and stops its own ephemeral loopback server. Its fake password
is test-only, sessions stay local, requests outside the fake origin are blocked,
and the two pinned browser assets are fulfilled locally. The server must not be
exposed or used for normal accounts. Every scenario gets a new browser context;
a synthetic login cookie is reused to avoid exceeding the application's login
throttle. Exit 2 means missing prerequisites, exit 1 means a failed assertion,
exit 0 means all scenarios passed. Missing prerequisites must be recorded as
**NOT RUN — BLOCKED**, not a passing check.

## Final local application acceptance

Offline tests use synthetic accounts and mocked services. For the final check,
run the current app locally with your own configured test environment. Use
disposable accounts and data. Verify the expected schema and existing completion
RPC are already available before live model tests: see the
[manual scripts and their status](README.md#manual-database-scripts).
The fallback-tracking SQL adds fallback fields, model attribution and the current
completion RPC without replacing the older RPC. Missing legacy model metadata
should remain missing. Do not apply or activate the review-only v2 migration as
part of acceptance.

- Sign in, send a real prompt in a new chat, reload the saved reply, and verify
  a separate account cannot see it. Check titles, sidebar rename/delete,
  search result jumps and highlights, Markdown/code copy, and composer scrolling
  in long and new chats at desktop and narrow widths.
- Verify saved model preferences and Automatic, Custom and Off fallback modes
  per conversation. Check primary-model precedence, ordered custom backups,
  and reconciliation when a backup becomes the preferred model. Verify close-to-save
  and manual Save, invalid settings or failed saves leaving the panel open,
  and new-chat settings persisting with the first prompt. Check that feedback
  stays below the controls and the reply label shows the model, with its
  provider-reported version in the tooltip when available. Model availability metadata does not establish
  generation quota or billing; live requests can consume quota or incur charges.
- Confirm recovery preserves the draft where tab storage is available and does
  not automatically replay an uncertain send. Review saved history before
  acknowledging or retrying. Use offline cases for 429/503 and all-models-failed
  behavior instead of forcing live failures. Confirm failed prompts keep
  their text and attempts (one with fallback Off, up to three otherwise),
  without an empty assistant reply. Check those attempts in Complete History
  JSON.
- Check all four export formats, selected messages, date boundaries, and Clean,
  Complete History and Successful Only modes. Confirm JSON model ID, preferred
  model, version, attempts and usage metadata where available; old values can
  be null. Check PDF badge alignment visually: tracked AI replies show the
  model (and “Backup response” when applicable); older unattributed replies
  and user prompts do not get badges. Confirm TXT/Markdown still read normally.
- Check dashboard/profile, avatar and saved themes. Verify login/logout and
  repeat important interactions on a narrow screen.

The [fallback implementation](../model_fallback.py) attempts the preferred
model first, uses the configured automatic order or only the custom order,
and attempts only the preferred model when Off. It caps attempts at three;
SDK retries are disabled. Eligible provider statuses are 404, 429, 500, 502,
503 and 504. Invalid input, authorization errors, ambiguous transport failures
and blocked/no-text responses do not trigger fallback. On success the existing
completion RPC saves the reply and attribution atomically.

## Historical records

The following sections preserve the original Phase 4 inventory, results and
approval state. References to “unaccepted” work, old branches, old CI triggers,
merge gates and commit-specific test counts apply only to those snapshots.

## Initial Phase 4 inventory and changes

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
migration activation remain **DEFERRED**. The initial testing implementation
changed no migration, RPC selector, dependency, application source, template or
static asset. The focused template correction below is separately authorized.

## Historical verification — initial Phase 4 (`d73531f`)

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

**Historical defect, resolved by the follow-up below:** both the network-loss and non-JSON/HTML-response scenarios
fail the expectation that one failed send renders one `.error-message`; actual
count is two. Reproduction: open a synthetic chat, submit once with fetch aborted
(or a 502 HTML response), observe the recovery gate, refresh, acknowledge history,
then submit once again. The browser suite retains this failure with nonzero exit;
it is neither skipped nor treated as expected success. Draft/review/no-replay
checks pass before the duplicate-notice assertion. The production catch path in
`templates/index.html` calls `showRecovery` and also appends another error
container. The initial test-only assignment reported the defect without fixing
it. The follow-up explicitly authorizes its repair on Phase 4 only; it supersedes
the earlier plan to repair the older Phase 3 branch.

## Recovered duplicate-notice fix — 3 November 2026

Starting from verified GitHub HEAD `d73531fec6c3dc279d293ca74b161b66b942ca19` on
`feature/testing_infrastructure`, the original browser suite was rerun unchanged:
**4 passed, 2 failed, 0 skipped**. Network abort and HTML/non-JSON response each
rendered two error notices. The previous local commit was lost before publication;
this is a newly recreated and tested fix, not recovery of that old commit object.

Only three files change:

- `templates/index.html`: the send catch path retains `showRecovery` with identical
  wording, removes its redundant error node and retains scrolling. Recovery helper,
  draft storage, acknowledgement, final control cleanup and server behavior are
  unchanged.
- `tests/browser/smoke.cjs`: preserves the strict single-notice assertion following
  review/resubmission and also checks the initial notice, submitted draft details,
  actual Refresh saved history button, Send gating and 390px layout. Confirmed
  failure allows Retry; if that retry has an unknown outcome, both Retry and Send
  remain disabled until acknowledgement, which itself sends nothing.
- `docs/testing-infrastructure.md`: keeps the historical results and records the
  new verification and combined manual-acceptance plan.

| Executed check | Result |
| --- | --- |
| `node --check tests/browser/smoke.cjs` | Passed |
| `node tests/browser/smoke.cjs` using the existing runtime paths documented above | 6 passed, 0 failed, 0 skipped |
| `python tools/run_tests.py --quick` | 38 passed, 0 failed/skipped |
| `python tools/run_tests.py --repeat 2` | 177 passed on each pass, 0 failed/skipped |
| File/hash and whitespace review | Only the three authorized files changed; no new trailing whitespace |

All six browser scenarios pass: normal saved reply surviving refresh, explicit
unknown outcome, confirmed failure/Retry, 409 conflict, network abort and HTML
response. Network/HTML display one notice initially and on an explicit second
send after history review. No uncaught page errors occurred. Draft preservation,
submitted draft, no auto-replay, refresh, acknowledgement, restored controls and
390px layout checks pass. Existing Playwright, Chromium and pinned assets were
reused; no dependencies were installed.

The recovery assignment explicitly authorizes a new commit and same-session
fast-forward publication to the existing Phase 4 branch, using the exact message
`fix duplicate recovery error notice`. Publication must be verified independently
against GitHub; local test results alone do not prove publication or hosted CI.
The earlier local commit is not claimed as pushed. Real Gemini/Supabase behavior
and combined user manual acceptance remain unverified. No further defect was
observed within these offline checks.

## Historical Phase 4 repository and acceptance gates

Initial Phase 4 base branch: `feature/reliability_error_recovery`, exact parent
`4ac0a10823a9a2cf2ff9a768def9024a8d1dd10a`.
Phase 4 branch: `feature/testing_infrastructure`.
Initial Phase 4 commit message: ` strengthening the testing infrastructure ` (including
one leading and trailing space). `main` remains
`d1b51e1bb60361d05841a0ed40d5f471247801cb`; Phase 3 is unchanged.
No merge, deployment, live database call or SQL application was performed.

The CI file uses `contents: read`, no secrets, no persisted checkout credentials,
no deploy steps and no databases. Only dependency setup uses the network; tests
run under the socket guard. It runs on pushes to this Phase 4 branch and pull
requests. Browser smoke checks are deliberately outside core CI while their
prerequisites vary. The duplicate notice is fixed on Phase 4; the separate Phase 3
branch remains unchanged.

Combined Phase 3 + Phase 4 manual acceptance is **NOT STARTED**. All merges remain
**NOT AUTHORIZED**. Work and eventual combined manual testing stay on
`feature/testing_infrastructure`; leave `feature/reliability_error_recovery`
untouched. Next steps, when time permits:

1. Test real chat/send/refresh, model/fallback choice, failed/unknown recovery,
   draft refresh and explicit retry without duplicate sends from Phase 4.
2. Check sidebar management, search/jump, copy, selected exports, dashboard/profile,
   themes/avatar and narrow-window layout using normal application functions.
3. Review combined manual results in Main Development Chat and require explicit
   user merge approval. No merge or cleanup of the older Phase 3 branch is part
   of this work.

Automation does not substitute for these manual checks. Do not deliberately break
the live database, expose secrets or apply deferred Stage 6 migrations for tests.


## Two-step network recovery UI — 3 November 2026

Follow-up base: `1cef1e54abb3888c6d4efe85c43d504323707d57`, on the existing
`feature/testing_infrastructure` branch. Commit message:
`made network problem error pop-up msg more user friendly`.

The single notice now starts with **Connection interrupted**, **Refresh chat**
and **Your message** details. Refresh first makes a no-cache, read-only GET and
validates the returned account, conversation and a fresh server-echoed navigation
token. Only then does it navigate to that unique URL. A failed/offline GET, login
redirect or invalid page leaves Step 1 and the Send/Retry lock intact. No prompt
is posted by refresh. The small token is a navigation marker, not a credential;
it does not change any route, server outcome or database configuration.

After the successful navigation the notice becomes **Check your message**, with
**Try again** and **Close**. An existing/pending message should be left alone using
Close; a second send is never promised safe. Try again explicitly sends the
original attempted text through the existing submit path. Replacing a different
newer draft requires confirmation. Close sends nothing, preserves the current
draft and restores normal empty-input/settings/in-flight rules. Typing or saving
settings cannot lift the unknown-outcome Send lock. A failed Try again returns to
Step 1 and invalidates the previous navigation marker. Confirmed-failure Retry
remains separate. The original prompt is inserted with textContent, not HTML.

Storage holds the existing account/tab draft plus the small refresh marker. If
storage cannot preserve the attempt, Refresh stays on Step 1 with instructions
to copy the message before reloading. A manual reload before the Refresh action
conservatively remains on Step 1. Subsequent reloads of a verified Step 2 preserve
that stage; neither path auto-submits. Closing or retrying clears the marker.

Files changed: `templates/index.html`, `tests/browser/smoke.cjs`, and this document.
The browser suite retains strict one-error assertions and covers all three unknown
paths, offline refresh, invalid refresh HTML, both stages, original-message details,
newer-draft cancellation/confirmation, one POST on explicit double-clicked retry,
Close without a send, empty composer, later reloads, failed retries and 390px width.

Executed using the pre-existing offline Python/Playwright/Chromium/pinned assets:

| Check | Result |
| --- | --- |
| `node --check tests/browser/smoke.cjs` | Passed |
| `python tools/run_tests.py --quick` | 38 passed, 0 failed/skipped |
| `python tools/run_tests.py` | 177 passed, 0 failed/skipped |
| `node tests/browser/smoke.cjs` with the documented existing-runtime environment | 6 passed, 0 failed/skipped; repeated during visual review with the same result |
| Both notices at 390px | Visually inspected; readable and within the viewport |

No dependencies, provider behavior, database writes, schemas, migrations, auth,
workflow triggers, main or the older Phase 3 branch were changed. All automated
checks use synthetic data. Hosted CI status is reported separately after publishing.

Current acceptance status supersedes the older NOT STARTED notes above: the
handoff reports most existing features were manually checked, but the new two-step
recovery interaction still needs the user's short final local-browser check.
No final phase acceptance or merge approval is inferred. The authorized commit
and fast-forward publication belong to this same focused assignment.
