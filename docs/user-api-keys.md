# User-managed API keys and unified model priority

Account menu → **My API Keys**, or Dashboard → Profile → **My API Keys**, manages
one write-only personal credential per provider. No key is prefilled or retrievable.
Saving does not test the key upstream. **Save key** retains the source; the explicit
**Save & use My Key** action atomically selects personal mode, including when no app
credential is configured. The last usable provider is never dropped.

| Mode | Chat text | Retained personal key | Groq speech |
| --- | --- | --- | --- |
| TARVX Key | Corresponding configured server key | Retained | TARVX Groq key |
| My Key | Only this owner's decrypted personal key | Required | Personal Groq first |
| Disable | Three chat models excluded from selectors/routing | Retained | TARVX Groq key |

At most two providers can be disabled. At least one provider must have a usable
selected configuration (configured app key or decryptable personal key). This is
not proof of live API validity, permissions or quota. The server checks prospective
state and the migration serializes all transitions per owner, comparing all three
versions to reject concurrent/stale saves, removals and toggles. Removing a selected
personal key requires explicit confirmation of TARVX mode and an available app key;
otherwise select another safe mode first. Replacement retains the existing mode.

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

Automatic uses the selected primary plus the highest two eligible alternatives;
if the primary is in the eligible top three, the other two retain ranking order.
Off sends only to the primary. Custom uses exactly the explicit one/two backups.
Unsupported, paid, duplicate or unavailable models are rejected. A disabled saved
primary or invalid saved Custom chain remains stored and blocks sends until reviewed.
Loading a page never rewrites history, preferences, models or drafts.

Each attempt uses the authenticated owner's request-local credential snapshot.
No text request substitutes an app key after a personal-key failure. Key changes
stop subsequent attempts; no accepted response or uncertain outcome is replayed.
All modes retain the three-attempt cap and conservative adapter/HTTP failure policy.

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
Save & Resend retain their Gemini-only restriction; their Automatic backups remain
eligible Gemini models. Auto Repeat's uncertain/retry safeguards remain conservative.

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

**Nothing in Flask applies SQL or provisions secrets. This task does not authorize
activation.** The new file is `migrations/20261116083949_user_api_keys.sql`.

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
recipient disclosure, stale revisions and all seven themes at 320px/1440px. Existing
workspace, audio, fallback, draft and interaction suites remain relevant regressions.
Browser-only dependencies are test tools, not new application dependencies.

Before merge/activation acceptance, privately verify the migration/grants and stable
master across workers, two actual user accounts, each provider's TARVX/personal modes,
source/key replacement/removal, old conversations, custom stale chains, all Automatic
primaries, one-time Dropbox consent across tabs, titles, prompt improvement/Undo,
audio permission/Cancel behavior, app-key absence, quotas and unknown outcomes. Real
provider credentials, production SQL permissions and live endpoints are unverified by
offline mocks. No new providers, paid models, donations, deployments or live resources
are part of this feature.
