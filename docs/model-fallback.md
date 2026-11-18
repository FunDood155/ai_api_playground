# Global Models & Fallback (MODEL_01 + MODEL_02)

Tools → **Models & Fallback** contains the account-wide editor. The primary dropdown
stays in the composer and reflects the saved effective primary. Selecting a different
model stages the SAME Tools editor; it never saves or opens a second primary-save
dialog. In Automatic it stages Custom; select its required Backup 1 or choose Off.
There is exactly one **Save global settings** action for mode/primary/backups/cap.
Dashboard → Profile links to this editor. Alt+R opens it and focuses the mode.
Closing Tools never saves edits. Unsaved, unavailable or stale settings block Send;
use **Reload saved global settings**, review, then save deliberately. Drafts remain
in the existing per-chat browser-tab draft store.

| Mode | Effective sequential recipients |
| --- | --- |
| Off | Exactly the eligible primary |
| Automatic | First 3 or 6 eligible non-Gemini models in the unchanged static priority; item 1 is its primary |
| Custom | Primary, then 1–2 or 1–5 explicitly ordered, distinct eligible backups |

The selected maximum is **3 or 6 total attempts, including primary**, default 3.
There is no nine-attempt option. Automatic can have fewer recipients when providers
are unavailable/disabled. Six attempts can take longer and consume more quota.
Custom starts with Primary + required Backup 1. Add backup reveals one row at a
time, with keyboard-accessible move/remove controls and no hidden saved values.
Changing 6 to 3 with excess Custom rows requires removing them explicitly; they
are never silently truncated. A primary/backup collision requires review. Disabled
saved models remain stored and sending fails closed instead of substituting another.
The preview and the single composer Details disclosure identify recipients and key
sources. Cross-provider/OpenRouter policy warnings remain visible when applicable.
Review acknowledgements bind the exact order, key revision, routing revision and
limit. A new cross-provider plan requires explicit review/save or a send confirmation.

### Automatic priority and eligibility

The unchanged nine-model ranking remains the shared catalog/auxiliary priority.
Ordinary chat Automatic filters out Gemini, then takes up to the selected cap:

1. Groq · GPT-OSS 20B
2. OpenRouter · Nemotron 3.5 Lightning
3. Groq · GPT-OSS 120B
4. Groq · Qwen 3.8 27B
5. OpenRouter · ERNIE 5.5 Flash Preview
6. OpenRouter · Particle-1

Three attempts use the first three eligible entries; six use all six when eligible.
An ineligible entry is skipped BEFORE choosing the effective primary. Fewer eligible
candidates produce a shorter route. Zero candidates block send with guidance to
My API Keys or Custom/Off. Gemini never fills a spare Automatic slot. Configuration
eligibility does not establish live quota or successful provider access.

The stored manual `default_model_id` is dormant in Auto, even if disabled. Loading
or saving Auto does not rewrite it or historic records; a submitted Auto primary
change is rejected. Auto → Custom/Off starts with that manual selection; if it is
unavailable, explicitly choose an eligible primary. Composer changes can instead
stage a chosen manual model. Nothing persists before the single Save.

The central Python resolver is used by KeySnapshot and GlobalRouting. The existing
GET returns `order`, `effective_primary` and both server-computed `automatic_orders`
(3/6). JavaScript consumes those previews, not a separately re-ranked Auto list.
Workspace file consent uses that same effective order. New ordinary/project chat
metadata and preferred-model attribution use its first entry; historical rows stay
unchanged. Changed keys invalidate reviews and require reload; unsaved editor choices
are retained instead of silently overwritten. Closing Tools keeps edits in the
current page and blocks sends; navigation warns about unsaved model edits. Reload
saved settings asks before discarding actual editor changes and keeps message drafts.

Provider details/data-use and availability/reload are collapsed disclosures. The
visible risk summary still identifies cross-provider/OpenRouter sharing. The one
Save confirms a new cross-provider plan, binding exact recipients and selected
sources/revisions. Failed/uncertain saves remain blocked until reviewed.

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

With the separately installed UI_12A lifetime protocol enabled, Regeneration and
Save & Resend use the same current saved global Automatic/Custom/Off plan and 3/6 cap.
All providers receive only owned completed history before the target prompt. Exact
recipient review and route/key revision checks apply. There is no hidden substitution.
Without lifetime activation, multi-provider or six-attempt regeneration/edit is rejected;
legacy Gemini-only up-to-three-attempt plans remain supported. Version selection,
cancel and history stay intact; one-send Dropbox grants are never replayed.
See [regeneration activation and limitations](response-regeneration.md).
Auto Repeat uses the current route and stops/reviews on route/key changes, retaining
its 15-step cap, locks, draft and unknown-result protections. Auxiliary AI titles,
Make Good Prompt and Groq speech retain their independent documented policies.

## Migration and activation

**MODEL_02 requires no new migration or database activation.** It reuses MODEL_01's
account fields and CAS endpoint. No SQL, permissions, live data, credentials or
Storage were changed during MODEL_02. The record below belongs to MODEL_01 only;
it was not executed or reverified against live Supabase in this refinement.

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

`test_global_routing.py` covers all nine manual primaries with 3/6/Off, all 64
non-Gemini eligibility subsets, dormant/disabled manual primary, empty Auto, exact
HTTP effective-primary attribution, lifetime activation guards and multi-provider regeneration, six sequential
outcomes, invalid settings, CAS/ambiguous saves, missing migration, HTTP snapshot
rejection, in-flight invalidation and isolation. Existing provider, key, workspace,
regeneration, edit, Dashboard and recovery regressions use synthetic services.
`tests/browser/mixed_fallback.cjs` covers the compact Tools editor, progressive
backup rows, reorder/remove, one Save and composer staging,
3/6/Off, stale tabs, exact recipients, blocked unsafe outcomes, seven themes and
320/390/1366/1648px layouts. Runtime failures must be reported as NOT RUN.

After pulling the feature branch and confirming schema installation, restart local
Flask, open Tools, save a plan, switch between chat types and check it persists.
Use two tabs to verify stale Send/Save blocking and preserved drafts. Test 6→3 review,
Off (including Gemini), exact non-Gemini Auto 3/6, explicit one-send file consent,
multi-provider regenerate/edit under the activated lifecycle, Auto Repeat Stop,
Alt+R/Escape and narrow-screen themes. Real provider eligibility/quota, six-attempt
latency and final visual acceptance require the user's local testing.

MODEL_02 browser checks remain pending local verification when Chromium cannot
launch. Offline mocks do not prove live provider quota or final visual appearance.
The pre-existing UI_09 receipt migration/activation is separate and unchanged;
MODEL_02 does not apply it or change its conservative first-send setup requirement.

## MODEL_03 Tools polish

The existing Tools launcher is now a sliders-horizontal SVG with the same Tools
label/tooltip, toggle ID and drawer controls. The five top-level native disclosures
share aligned chevrons, header baselines, padding and dividers. Routing itself is
unchanged: Automatic still uses only its eligible non-Gemini 3/6 order; Custom and
Off retain their MODEL_02 behavior and explicit global CAS save.

The concise Tools warning identifies cross-provider sharing and OpenRouter where
relevant. The native **Provider details & data use** disclosure contains the details;
full ordered recipients, selected key sources, quota and upstream/NVIDIA guidance
remain available. Composer warnings and recipient confirmation remain intact.

Custom backups use dedicated grip handles, never the primary or the native select.
Mouse/pen movement beyond eight pixels stages a drop; touch requires a 220ms hold
before dragging. An early touch swipe on the handle pans the drawer instead of
reordering; the rest of the drawer retains native scrolling. Edge scrolling and a
visible before/after drop indicator support longer lists. Alt+ArrowUp/ArrowDown on
a focused handle moves the same staged values and announces the new position.
Cancel, capture loss, departure, hidden drawer, changed settings/keys or active
operations invalidate a gesture. Reordering does not POST settings; explicit Save
is still required, and Remove/Add/3-to-6 limits keep their existing validation.

Save stays visible in place. A valid modified plan uses the theme accent and **Save
global settings**. A confirmed clean plan without outstanding review reads **Saved
globally**, subdued and disabled. Review, invalid, locked, saving, stale and
unconfirmed/error states have distinct labels; review is never presented as saved.
A failed/uncertain settings response cannot confirm success or unblock sending.

Native pointer/touch, visual geometry, seven themes and real local acceptance must
still be checked when the browser runtime cannot launch. No dependencies,
migrations, provider changes or live database operations belong to MODEL_03.


## MODEL_04 visual refinement

Tools retains its sliders icon, tooltip, focus ring and drawer behavior, with a
transparent borderless resting state, theme hover fill and highlighted open state.
The desktop drawer and its chat-area reserve share `--tools-drawer-width:380px`;
narrow overlays clamp to the viewport minus 20px. The existing 1200px modal
breakpoint, focus trap, backdrop, Escape and shortcut behavior are unchanged.

Desktop Custom backups place grip, label, native model dropdown and a titled,
accessible trash button on one row. Below 700px the dropdown moves to a second
row with 44px grip/remove targets. The complete option labels remain in the
native dropdown. Drag, long-press, edge scrolling, Alt+Arrow reorder, staged
values and explicit global Save are unchanged. There is no extra policy link:
the concise warning remains adjacent to the native provider disclosure, which
retains ordered recipients, key sources, context sharing, quota and upstream/NVIDIA
information. The composer disclosure and recipient consent are unchanged.

In Stealth, the chat page, sticky toolbar and top-cover mask paint the same
viewport-fixed gradient, landscape and opaque base color. This keeps image scale
and alignment consistent during scroll/resize and blocks text, tables and code
behind the header. The other six themes retain their solid toolbar surfaces.
No backend, database, recovery, routing or persistence changes are included.

Focused browser checks cover seven themes at 1648/1366/390/320px, width/reserve,
rest/hover/open/focus states, inline/stacked cards, native disclosure, retained
reorder/Save behavior and pixel comparison with underlying scrolling content
hidden. If Chromium cannot launch, these checks and screenshots are NOT RUN;
local verification must include landscape seams at browser zoom levels, desktop
sidebars together, mobile touch/long-press, code/table masking, other Tools
sections, consent and global Save. Mocked/offline checks do not establish real
provider integration or final visual acceptance.
