# Global Models & Fallback (MODEL_01)

Tools → **Models & Fallback** contains the account-wide editor. The primary dropdown
stays in the composer; a confirmed primary change saves through the same global API.
Dashboard → Profile links to this editor. Alt+R opens it and focuses the mode.
Closing Tools never saves edits. Unsaved, unavailable or stale settings block Send;
use **Reload saved global settings**, review, then save deliberately. Drafts remain
in the existing per-chat browser-tab draft store.

| Mode | Effective sequential recipients |
| --- | --- |
| Off | Exactly the eligible primary |
| Automatic | Primary, then up to 2 or 5 eligible alternatives in the unchanged static priority |
| Custom | Primary, then 1–2 or 1–5 explicitly ordered, distinct eligible backups |

The selected maximum is **3 or 6 total attempts, including primary**, default 3.
There is no nine-attempt option. Automatic can have fewer recipients when providers
are unavailable/disabled. Six attempts can take longer and consume more quota.
Changing 6 to 3 with excess Custom slots requires clearing them explicitly; they
are never silently truncated. A primary/backup collision requires review. Disabled
saved models remain stored and sending fails closed instead of substituting another.
The preview and the single composer Details disclosure identify recipients and key
sources. Cross-provider/OpenRouter policy warnings remain visible when applicable.
Review acknowledgements bind the exact order, key revision, routing revision and
limit. A new cross-provider plan requires explicit review/save or a send confirmation.

## Account authority and concurrency

`users.default_model_id`, `default_fallback_mode`, `default_fallback_models`,
`default_fallback_max_attempts` and `model_routing_revision` govern **future sends**
in New Chat, existing, pinned, recent, project and archived conversations. Old
conversation model fields and historic responder/version/token metadata are retained;
they cannot override the account route. Old Profile preference submissions are
rejected with guidance; old conversation model/fallback write endpoints return 409
for an owned conversation (404 for a foreign/missing one).

Authenticated, no-store `GET /models/settings` returns the current safe configuration,
key revision, eligibility and exact order. CSRF-protected `POST /models/settings`
accepts exactly `primary`, `mode`, `backups`, `max_attempts`, `revision`,
`key_revision`, `confirmed_models`. The owner is taken only from the session.
A single owner/revision-conditional users update writes all four preferences and
increments the revision. A stale save returns 409; an uncertain write is read back,
never blindly retried. A concurrent route/key change requires reload/review.

Every send includes the global revision, key revision and exact confirmed order.
The server recomputes the plan before inserting a chat or pending prompt, and
rechecks the frozen account/key snapshot before each provider dispatch. Stale tabs
cannot overwrite the route through old conversation fields or dispatch a different
model. Browser storage notifications and focus checks mark stale tabs; pre-send
server verification is authoritative across devices. Same-account changes during a
request stop later attempts; an already-dispatched unknown result is not replayed.

## Fallback and compatibility safeguards

Only conservatively classified safe 404/429/500/502/503/504 errors may advance; adapter
policy can be stricter (Groq ambiguous 504 stops). Authentication/permission errors,
network/timeout uncertainty, safety refusals, missing/invalid text, completed replies
and uncertain persistence never trigger a replay. No transport retries, parallel
races or OpenRouter automatic routing are introduced. Each attempt uses the same
owned effective history, captured tone and scoped workspace context. One successful
completion persists actual responder and ordered attempt/usage metadata.

One-send Dropbox grants bind owner, conversation/project, file/version, exact prompt,
**all recipients up to six**, key revision and global revision. Changed routing
requires fresh explicit file consent; no automatic access is added. Personal text
failures never silently use TARVX's key for that provider.

Regeneration and Save & Resend remain Gemini-only: the **entire effective global
plan must be Gemini-only**. Use Off with Gemini or Custom with Gemini backups.
Automatic plans containing Groq/OpenRouter are blocked for those operations; there
is no hidden Gemini substitution. Version selection/cancel/history remain intact.
Auto Repeat uses the current route and stops/reviews on route/key changes, retaining
its 15-step cap, locks, draft and unknown-result protections. Auxiliary AI titles,
Make Good Prompt and Groq speech retain their independent documented policies.

## Migration and activation

Migration: `migrations/20261117235500_global_fallback.sql`. It adds two NOT NULL
users columns (defaults 3 and revision 1), exact 3/6 and positive-revision checks,
and widens only `tarvx_file_grants_model_order_check` from 1..3 to 1..6. The user
separately approved that constraint change and direct execution during MODEL_01.
Existing preferences, conversations, messages, grants and functions are not rewritten;
RLS, table privileges and Storage permissions are unchanged. No startup migration runs.
Before schema installation, global settings and generation fail closed with a setup
message while existing history/drafts remain accessible where possible.

**Execution record:** Applied once through the connected Supabase migration tool to
`ai api playground` (`ikzlfycnvwqzzmotvxku`), recorded as version
`20261117183759`, name `global_fallback`. The tool assigns its own migration-history
version; the repository SQL filename above contains the exact applied SQL. Both
columns/defaults and all three validated constraints were read back. Before/after
permission and existing TARVX RPC fingerprints matched. Do not apply this file again.
Local Flask/browser/provider acceptance remains pending.

The transaction locks the two tables with a five-second lock timeout and checks the
exact original grant constraint. It refuses unexpected/already-installed columns;
do not replay it or treat a migration file as proof of installation. If an outcome is
uncertain, inspect migration history and schema first. Do not drop the new columns to
roll back or restore a three-recipient constraint over existing six-recipient grants.

Read-only verification (no account secrets):

```sql
SELECT column_name, data_type, column_default, is_nullable
FROM information_schema.columns
WHERE table_schema='public' AND table_name='users'
  AND column_name IN ('default_fallback_max_attempts','model_routing_revision');
SELECT conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid IN ('public.users'::regclass,'public.tarvx_file_grants'::regclass)
  AND conname IN ('users_default_fallback_max_attempts_check',
                  'users_model_routing_revision_check',
                  'tarvx_file_grants_model_order_check');
```

## Offline and local verification

`test_global_routing.py` covers all nine primaries with 3/6/Off, six sequential
outcomes, invalid settings, CAS/ambiguous saves, missing migration, HTTP snapshot
rejection, in-flight invalidation and isolation. Existing provider, key, workspace,
regeneration, edit, Dashboard and recovery regressions use synthetic services.
`tests/browser/mixed_fallback.cjs` covers the Tools editor, five backup slots,
3/6/Off, stale tabs, exact recipients, blocked unsafe outcomes, seven themes and
320/390/1366/1648px layouts. Runtime failures must be reported as NOT RUN.

After pulling the feature branch and confirming schema installation, restart local
Flask, open Tools, save a plan, switch between chat types and check it persists.
Use two tabs to verify stale Send/Save blocking and preserved drafts. Test 6→3 review,
Off, explicit one-send file consent, Gemini-only regeneration, Auto Repeat Stop,
Alt+R/Escape and narrow-screen themes. Real provider eligibility/quota, six-attempt
latency and final visual acceptance require the user's local testing.
