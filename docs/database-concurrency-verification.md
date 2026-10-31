# Stage 6 concurrency verification — blocked (2026-10-31)

## Decision

**NO-GO for live migration/activation. True concurrency remains unverified.**
This assignment found an environment blocker, not a proven defect in the prepared
migration. No migration guard was weakened, no Flask behavior changed, and no live
Supabase connection or operation was performed (including metadata reads).

Starting branch: `feature/security_review`.
Verified starting remote HEAD: `5fc72cef94077e4bacd6c720bf3415a5e74fbb07`.
The prepared SQL and default legacy RPC match that commit. The default remains
`complete_ai_prompt_with_model`; v2 still requires a separately approved opt-in.
The current source snapshot was obtained from the remote branch, not assumed from
an older workspace checkout.

## Native PostgreSQL environment attempts / precise blocker

The scratch runtime is Ubuntu 24.04, executing as root. `/proc/self/uid_map` and
`/proc/self/gid_map` both show only `0 0 1`: no unprivileged UID/GID is mapped.

| Attempt | Observed result | Consequence |
| --- | --- | --- |
| Find local postgres/psql or Docker/Podman runtime | No available system server/client or container runtime | No existing disposable multi-connection DB |
| `apt-get update` | Exited 100; helper setgroups/seteuid/setegid failed with unmapped UID/GID errors | Package-manager path unavailable |
| Install scratch-only `embedded-postgres` native package | Installed; native `postgres --version` prints PostgreSQL 18.6 | Binaries available, but no server initialized |
| Native `initdb -D <scratch>/pg-concurrency-data --no-locale --auth=trust` | Exited 1: `cannot be run as root` | Cannot create a cluster under the only mapped UID |
| Isolated user namespace, multi-ID mapping | Failed: `newuidmap` unavailable | No alternative unprivileged mapping |
| Single-ID namespace via `unshare --user --map-user=1000 --map-group=1000 --setuid=1000 --setgid=1000 id` | Failed writing `/proc/self/uid_map`: Operation not permitted | Mapping the existing UID to non-root is also prohibited |

No server was started; therefore no two PostgreSQL sessions, backend PIDs, isolation
level, lock-wait observations or concurrent transaction outcomes exist to report.
The native version above is only a binary probe, not the version of a tested cluster.
We did not patch PostgreSQL's root checks, use privilege bypasses, copy production
data, create a cloud project or fall back to the live project for write tests.
No remote disposable project was independently authorized/provided.

## Regression evidence from this assignment

The current requirements installed successfully into a fresh Python 3.12 environment
using mocked provider/database tests; dependencies and application source were not
changed. Commands from the repository root:

- `python -m unittest discover -s tests -p test_completion_activation.py -v`:
  **6 passed**, confirming legacy default, explicit v2 choice, session-derived owner,
  preserved metadata/expired result, foreign denial and no silent downgrade.
- `python -m unittest discover -s tests -v`: **160 passed** in 6.629 seconds.
- `python -m pip check`: no broken requirements.
- `tests/test_database_rpc.cjs`: current prepared SQL rerun against disposable
  PGlite; **44 checks passed**. This is **single-session**, not native multi-connection
  verification. Its ACL/state/serial-order assertions cannot prove lock contention. Permission
  coverage includes SELECT/sequence-USAGE/function-EXECUTE checks; it does not add
  independent native-session INSERT/UPDATE/DELETE proof.
- Chromium local Flask/fake services: **34 checks passed**, zero JavaScript page
  errors. This preserves the previous 160 Python / 44 PGlite / 34 browser baseline;
  no new concurrency pass is being added to those counts.

The SQL tests used externally installed scratch-only @electric-sql/pglite and the
existing PGLITE_MODULE override. Browser checks used the existing fixture with its
source root pointed at this branch snapshot and verified-version asset bytes.
Neither setup is a live Supabase/PostgREST/Gemini integration test.

## Required independent-session test protocol (NOT EXECUTED here)

Use a separately authorized disposable native PostgreSQL/Supabase clone, with fake
accounts A/B, fake conversations and pending user messages, matched FK cascades,
roles/sequence rights and actual legacy function signatures. Apply the **unchanged**
prepared migration there after satisfying its gates using only verified fake backend
role identity. Verify the live project's remaining prerequisites independently; a
fixture role or management connector role never proves Flask's actual role.

Use at least three independent connections: transaction A, transaction B and a
read-only observer. Record `pg_backend_pid()` for each and assert distinct PIDs.
Run `BEGIN ISOLATION LEVEL READ COMMITTED`, set bounded lock/statement timeouts and
record `SHOW transaction_isolation`. Do not use a connection pool transaction that
reuses the same backend for A/B, single-session PGlite, or sequential calls as proof.

For a blocked operation, dispatch B without awaiting it; use a barrier/observer to
assert `pg_stat_activity.wait_event_type='Lock'` and
`pg_blocking_pids(B_pid)` contains A_pid. Then commit/rollback A, await B, and inspect
fake rows from the independent observer. Mere elapsed time or sleep is insufficient.
Record expected brief lock waits separately from unexpected timeout/deadlock errors.

| Scenario | Explicit transaction ordering / required assertions | Current result |
| --- | --- | --- |
| Completion first, delete second | A invokes v2 successfully but leaves transaction open; B DELETE must wait on A; commit A then B; deletion cascades, no orphan reply | NOT RUN |
| Completion first, reassignment second | A completes while holding conversation lock; B owner UPDATE waits; commit A then B; exactly one reply attributable to the owner at completion, no late write under obsolete authorization | NOT RUN |
| Delete first, completion second | A deletes but does not commit; B v2 waits; commit A; B returns false/rejects safely; no message/reply/orphan | NOT RUN |
| Reassignment first, completion second | A changes owner but holds transaction open; B old-owner v2 waits; commit A; B rechecks owner and returns false; pending message unchanged, no reply | NOT RUN |
| Duplicate completion | A v2 true and uncommitted; B same prompt waits; commit A; B false; one completed transition and exactly one AI reply | NOT RUN |
| Wrong owner/message/conversation | Wrong IDs, absent/deleted chat, failed/completed prompt and AI-row IDs all fail with no writes | Only serial PGlite checks passed |
| Reply INSERT failure | Force a test-only insert constraint failure; v2 transaction aborts; roll back; observer sees original pending state and no reply | Only serial PGlite checks passed |
| Privilege denial / compatibility | Independent anon/authenticated sessions cannot SELECT/INSERT/UPDATE/DELETE private tables, use attached sequences or invoke either sensitive RPC; designated fake backend can call legacy and v2 | Partial single-session privilege checks; native read/write sessions NOT RUN |

Repeat contested schedules enough times to expose intermittent failures while using
observable lock barriers, not random timing. Include rollback/cancel orderings and
verify cleanup. Any unexpected 40P01 deadlock, 55P03 lock timeout, 57014 statement
timeout, orphan record or extra completion is a failure requiring diagnosis.
Disclose fixture versus actual Supabase topology, PostgreSQL version, role flags,
legacy definitions, partial unique pending-message index and PostgREST differences.
Do not run this protocol on the production project or personal data.

## Live rollout evidence still missing

- **Runtime backend role:** user reports a server-secret-style credential and a
  successful read. These are consistent with privileged access, not independently
  proven runtime database identity. No credential, .env, JWT or connection string
  was inspected/requested. Verification remains a Main Chat/operator prerequisite.
- **Callers:** user reports AI API Playground is the only app using the project.
  This is useful user-provided evidence, not an independent inventory of API clients,
  integrations or dynamic callers. The earlier zero catalog dependencies cannot
  prove absence of external users.
- **Permissions/exposure:** the previous read-only ACL/RLS/membership/default/sequence
  and no-view/column-grant evidence is historical. It was not refreshed in this
  assignment because doing so cannot resolve the disposable-runtime blocker.
  Before rollout, review current PostgREST exposure, memberships (including gateway
  SET ROLE semantics), per-object/default grants and compatibility with the actual
  trusted backend. The migration execution gates remain intact and unset.
- **Live integration:** actual PostgreSQL independent-session schedules and a
  disposable PostgREST round trip with the verified role are still required.
- **Deployment:** applying live SQL, refreshing API schema cache and selecting v2
  remain separately approved actions; none occurred here.

## Safest next action for Main Chat

Provide an authorized disposable environment where native PostgreSQL can run as an
unprivileged account (e.g. a local developer machine with PostgreSQL or Docker), then
execute and record the protocol above using synthetic data only. No secret needs to
be pasted into chat. Keep production unchanged until independent-session evidence,
runtime role proof, caller review and all existing preflight checks are satisfied.
No migration/Flask defect was demonstrated here, so no production source fix or
safety-gate change is proposed. This report documents a blocker, not approval to
roll out and not completion of Stage 6.
