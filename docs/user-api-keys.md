# User-managed API keys and unified model priority

Account menu → **My API Keys**, or Dashboard → Profile → **My API Keys**, manages
one write-only personal credential per provider. No key is prefilled or retrievable.
The Add / Replace editor offers **Cancel** and **Authorize & Save**. The server
verifies the submitted personal key before encrypting it, then atomically selects
**My Key**. Failed or inconclusive checks preserve the existing key, mode and version.
Cancel clears the input without submitting. Closing after submission cannot cancel
an upstream request. Authorizing consumes quota and may incur provider charges.
A success names the model tested at that instant; it does not verify all three models,
future access or quota. Reauthorization is also an explicit quota-consuming action.

| Mode | Chat text | Retained personal key | Groq speech |
| --- | --- | --- | --- |
| TARVX Key | Corresponding configured server key | Retained | TARVX Groq key |
| My Key | Only this owner's decrypted personal key | Required | Personal Groq first |
| Disable | Three chat models excluded from selectors/routing | Retained | TARVX Groq key |

At most two providers can be disabled. At least one provider must have a usable
selected configuration (configured app key or authorized, decryptable personal key). This is
not proof of live API validity, permissions or quota. The server checks prospective
state and the migration serializes all transitions per owner, comparing all three
versions to reject concurrent/stale saves, removals and toggles. Removing a selected
personal key requires explicit confirmation of TARVX mode and an available app key;
otherwise select another safe mode first. Successful replacement selects My Key; failure preserves the existing mode.

## Authorization and older saved keys

Authorization and reauthorization failures show one dismissible, theme-aware alert
dialog above My API Keys, independent of its scroll position. Rejection, rate/quota
limits, inconclusive verification and unknown save outcomes use fixed safe messages;
provider response/error text and credentials are never inserted into the notice.
The inline status remains supplementary with its duplicate live announcement disabled.
Dismiss or Escape closes only the error notice and returns keyboard focus to the
cleared editor or Reauthorize control. A further Escape can close My API Keys.

The notice appears before the read-only settings refresh finishes. If My API Keys
was closed while authorization was pending, its failure waits for the next opening
instead of interrupting another interface. Dismissed errors do not reappear; starting
a new deliberate action clears the old notice. Success keeps its existing confirmation
and does not show an error notice. No authorization is automatically retried. The
existing server `not_saved` marker is required before reporting that this attempt did
not save a key; missing acknowledgements ask users to review the current settings.


`personal_key_authorization.py` chooses only the selected provider's three models,
in their relative `AUTO_BACKUP_ORDER`. Each request uses an empty history and a fixed
harmless confirmation prompt, at most 512 output tokens and an 8-second timeout.
Gemini authorization uses a dedicated SDK HTTP transport: fixed Google endpoint,
redirects rejected, automatic retries disabled, 64 KiB streamed response limit and
no compressed responses. Existing Groq/OpenRouter adapters retain their bounded reads,
fixed endpoints, no-redirect policy and TARVX User-Agent. The transport uses the existing
SDK dependency `httpx`; no new application dependency is added.
There are no app-key substitutions, auxiliary title
requests, conversation writes, memory/Dropbox reads or cross-provider attempts.
The response must contain the exact requested confirmation, correct model attribution
(and existing approved OpenRouter free alias), final stop reason and no refusal/tool
result. Gemini additionally checks one complete unblocked model candidate and final
non-thought text. Empty, malformed, incomplete or uncertain responses never authorize.
The exact-word requirement is conservative: a model that answers differently can be
inconclusive even with a working key. Timeout bounds apply per request; provider/network
latency and up to three definitive-denial attempts can extend the whole action.

A second/third model is allowed only for these structured, unprocessed rejections:

| Provider | May advance | All other outcomes |
| --- | --- | --- |
| Groq | HTTP 403 + exact `model_permission_blocked_org` / `model_permission_blocked_project` | Stop |
| Gemini | HTTP 404 + structured `NOT_FOUND` at the fixed text-only model endpoint | Stop |
| OpenRouter | None: documented generic errors do not prove a model-specific unprocessed rejection | Stop |

401 and Gemini's structured `google.rpc.ErrorInfo` / `API_KEY_INVALID` reject the
key; generic permission errors, 429, quota, 5xx, malformed responses, disconnects and
unknown outcomes stop as inconclusive. No error-body text is shown or logged. Confirmed
personal-key authentication failures during normal chat direct users to My API Keys
instead of suggesting prompt edits. Existing chat fallback/recovery policy is unchanged.

Successful proofs use AES-GCM with a separate `/authorized/v2` AAD domain and a bounded
binary envelope containing the exact key and authorized catalog model, bound to owner
and provider. The outer `v1.` encoding remains compatible with the installed 6000-character
SQL constraint; **no new migration is required**. Old v1 plaintext envelopes remain
recoverable but are unverified. Chosen legacy plaintext cannot forge new-AAD proof.
Legacy ciphertext is preserved and shows **Verification needed**; it cannot be used as
My Key for chat, auxiliary or personal audio until explicit **Reauthorize** or successful
replacement. Existing personal mode is not silently changed to TARVX Key. Disable and
explicit safe mode changes/removal retain their established semantics.

Authorization permits five actions/account/five minutes, one in-flight action/account
and four globally per Flask process, with a bounded 512-account limiter. Across workers
or restarts this in-memory quota/lock is not global; the database's existing owner lock
and all-provider revision CAS still prevent stale concurrent saves. The original revision
is rechecked after verification and by the atomic save RPC. A client cannot submit proof,
models, endpoints, owner IDs, or the old unverified save action. If an acknowledgement is
lost after a possible save, the UI says the outcome is unknown and reads current state;
it never automatically retries the POST or claims nothing was saved.

## Routing and privacy

`model_fallback.AUTO_BACKUP_ORDER` is the single provisional product preference,
not a measured performance ranking:

1. Groq · GPT-OSS 20B
2. OpenRouter · Nemotron 3.5 Lightning (`:free`)
3. Groq · GPT-OSS 120B
4. Groq · Qwen 3.8 27B
5. OpenRouter · ERNIE 5.5 Flash Preview (`:free`)
6. OpenRouter · Particle-1 (`:free`)
7. Gemini 3.5 Flash-Lite
8. Gemini 3.6 Flash
9. Gemini 3.8 Flash

Automatic chooses its own primary: the first up to 3/6 eligible non-Gemini models
from the unchanged ranking. Gemini is never added to Automatic, including when
fewer alternatives are eligible. Zero non-Gemini candidates blocks Automatic.
Off sends only to the selected manual primary. Custom uses that manual primary
and 1–2 or 1–5 explicit ordered backups, including Gemini when eligible.
Unsupported, paid, duplicate or unavailable models are rejected. A disabled saved
primary or invalid saved Custom chain remains stored and blocks sends until reviewed.
Loading a page never rewrites history, preferences, models or drafts.

Each attempt uses the authenticated owner's request-local credential snapshot.
No text request substitutes an app key after a personal-key failure. Key changes
stop subsequent attempts; no accepted response or uncertain outcome is replayed.
Chat routing retains a 3/6 total-attempt cap (Off: one) and the conservative adapter/HTTP failure policy.

The composer visibly lists the exact ordered model/provider recipients and TARVX/
personal sources before sends, including Automatic and Auto Repeat. Custom still
requires an explicit fallback-settings review/save. Provider traffic, including
failed attempts, can consume the selected key's quota. Provider data-use policies
apply; free endpoints do not imply confidentiality or unlimited use.
Key-setting changes stop Auto Repeat before further dispatch; an already sent request may finish.
The API verifies recipient order and credential revision before accepting a send.

Dropbox one-time consent additionally binds the owner's credential revision, exact
recipient order, prompt, file version and project. Changes revoke/revalidate consent;
no later send, auxiliary operation or audio operation receives that file. Pre-upgrade
outstanding grants must be selected/consented again. This binding reuses the existing
grant digest field and does not alter the applied workspace migration.

AI titles and Make Good Prompt use one highest-priority eligible model and its
selected source, regardless of chat primary. They use no fallback or history/Dropbox
content. Titles retain bounded input (400 characters), output (128 tokens), a 12s
request timeout, signed tickets, validation, local fallback and conditional saves.
Make Good Prompt retains 32,000 UTF-16 input/output units, bounded rewrite instructions,
8,192 output tokens, a 15s request timeout, draft/stale-response protection and Undo.
Optional auxiliary operations can consume a personal key's quota. Regeneration and
Save & Resend retain their Gemini-only restriction; use a Gemini-only Custom/Off
plan. Automatic is now strictly non-Gemini and cannot be used for those operations. Auto Repeat's uncertain/retry safeguards remain conservative.

## Audio-only exception

Whisper and Orpheus are independent of Groq chat disabling. Personal mode uses only
the personal key initially. TARVX/Disable uses the app audio key, even when a saved
personal key remains. A bad/missing master never silently substitutes an app key.

The only fallback classification is HTTP 403 with the documented Groq error code
`model_permission_blocked_org` or `model_permission_blocked_project`, read from a
bounded error body at a fixed audio endpoint. Generic 400/401/403/404, quota errors,
5xx, network/timeout, malformed/partial responses and unknown outcomes never qualify.

A qualifying rejection returns to the browser **before** any app-key request. Only
the still-active user action acknowledges that fallback. Stop/Cancel/navigation must
not acknowledge it. TTS keeps one allowance/source for the entire playback plan and
all chunks; STT uses a single-use owner/recording/mode/credential-bound token. A changed
source or stale/replayed token fails closed. Failure of the app request stops. Process
switches/restarts can invalidate these bounded in-memory plans/tokens; record/start
again deliberately rather than retrying an uncertain action. Stop cannot reclaim
quota from a request already sent. The exception cannot apply to any text operation.

## Review-only activation and recovery

**Nothing in Flask applies SQL or provisions secrets. Authorization adds no SQL changes.**
The existing migration file is `migrations/20261116083949_user_api_keys.sql`.

After separate approval, an operator should:

1. Review the additive table/function migration against the existing `public.users`
   integer identity and the backend's existing service-role credential. Back up the
   database. Do not change existing workspace tables, buckets or migrations.
2. Apply that migration once through the approved operator workflow. It enables RLS,
   grants no browser policies, revokes PUBLIC/anon/authenticated access, gives the
   backend SELECT only, and exposes the atomic mutation function to service_role only.
   Check table grants/RLS and function execution grants explicitly after applying.
3. Provision an independently generated, stable **32-byte random** master key encoded
   as URL-safe Base64 in `TARVX_API_KEY_MASTER_KEY`, privately through the server secret
   manager. Do not derive it from Flask/Supabase/provider keys. Do not paste it into SQL,
   browser settings, screenshots, terminal logs or version control. Back it up securely
   and keep the same value across workers/restarts. No credential was provisioned here.
4. After schema/permissions review, set the server-only `TARVX_API_KEYS_ACTIVATED=1`.
   Keep this non-secret activation marker across restarts and master-key outages; do
   not unset it as a reset. Activated installations fail closed on a missing settings
   table instead of silently selecting TARVX keys. Personal-key writes remain disabled
   until this marker, schema and encryption are ready.
5. Install the pinned `cryptography==50.0.2` dependency and restart through the normal
   separately authorized workflow. Use `APP_ENV=production`, HTTPS and secure session
   cookies for deployed submissions; preserve the project's trusted proxy/TLS setup.
   Do not enable HTTP/SDK debug logging of request bodies or Authorization headers.
6. Run the local acceptance checks below with synthetic keys first, then privately
   configured real accounts. Inspect browser-role grants and two-account isolation.

A fresh, unactivated installation with a specifically missing table uses legacy
TARVX sources and marks management inactive. After activation (or after this process
has seen the table), schema loss fails closed rather than substituting app sources.
Other settings read errors fail closed. A missing/wrong master makes personal operations
unavailable while existing app-mode providers remain usable. Existing personal mode
is never silently reset to TARVX. The master is not stored in the database. Losing or
changing it makes saved keys unrecoverable unless the original master is restored.
There is no implicit rekey, plaintext export or destructive reset. Plan any master
rotation as a separately reviewed, authenticated re-encryption procedure.

## Offline evidence and local acceptance

`python tools/run_tests.py` denies outbound network and covers synthetic encryption,
AAD/tamper and wrong-owner checks, missing schema/master, source selection, all nine
models, stale writes, concurrent disabling, routing, auxiliary limits and audio positive/
negative classifications and acknowledgement replay. The synthetic transaction fixture
checks callers; it is **not** proof of SQL execution, live RLS or provider permissions.

`tests/browser/user_api_keys.cjs` checks the actual Flask/Jinja UI with synthetic services:
write-only operations, safe removal, disabled choices, historical state, Automatic
recipient disclosure, stale revisions and all seven themes at 320px/390px/1440px. Existing
workspace, audio, fallback, draft and interaction suites remain relevant regressions.
Browser-only dependencies are test tools, not new application dependencies.

Before merge acceptance, test a known fake key, then privately authorize a real key
for each provider, refresh the status, send using its tested model, attempt a bad
replacement, reauthorize a legacy key, and verify a sole enabled Gemini provider.
Also privately verify the migration/grants and stable
master across workers, two actual user accounts, each provider's TARVX/personal modes,
source/key replacement/removal, old conversations, custom stale chains, all Automatic
primaries, one-time Dropbox consent across tabs, titles, prompt improvement/Undo,
audio permission/Cancel behavior, app-key absence, quotas and unknown outcomes. Real
provider credentials, production SQL permissions and live endpoints are unverified by
offline mocks. No new providers, paid models, donations, deployments or live resources
are part of this feature.

## MODEL_01 global chat routing

Future ordinary chat sends now use the account-wide **Tools → Models & Fallback**
configuration, not conversation defaults. Its selected maximum is 3 (default) or 6
**total** sequential attempts including the primary; Off remains exactly one.
The nine-model catalog and static eligible priority are unchanged. Profile links to
this shared editor instead of offering a second unversioned preferences form.

Global CAS saves and sends bind both the account routing revision and this feature's
credential revision. Changing credentials invalidates recipient reviews, one-send
Dropbox grants and Auto Repeat routing; explicitly review/save the resulting plan.
Unavailable Custom recipients are not silently removed, and a failed My Key text
request still never substitutes TARVX's key for that provider. Speech retains its
existing independent credential/capability policy. Read [global fallback](model-fallback.md)
for the migration, compatibility limits, safe errors and local acceptance checks;
older three-attempt/new-chat-only descriptions are superseded by MODEL_01.

## MODEL_02 single-editor refinement

The composer reflects the saved effective primary. Selecting a different model
stages Primary in the existing Tools editor (Auto stages Custom), without a second
primary confirmation or independent save. One Save global settings commits the
whole plan through the existing owner/revision CAS. Custom starts with Primary and
Backup 1, with progressive Add/move/remove through five backups at six attempts.
Provider details and availability/reload remain accessible in collapsed sections.
Changed key sources require fresh route review and invalidate one-send file consent.
MODEL_02 adds no migration, provider, credential source or audio behavior.
Auxiliary titles/Make Good Prompt retain their independent one-call ranking (which
can still choose Gemini); validating a six-entry chat draft does not execute that
fallback chain. No personal text failure silently changes credential source.
