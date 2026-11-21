# Groq Voice Input (Whisper)

## User flow

The idle composer has a single microphone icon, with no settings arrow.
Open **Account menu → Settings → Voice Input** to choose the transcription model.
Settings uses a keyboard-accessible modal with Close/Escape and focus return;
opening Settings never requests microphone permission. The selector offers:

| Mode | Requested Groq API model |
| --- | --- |
| Auto (recommended) | `whisper-large-v3-turbo` |
| Fast — Whisper V3 Turbo | `whisper-large-v3-turbo` |
| Accuracy — Whisper V3 | `whisper-large-v3` |

Auto is a deterministic Turbo preference, not permission discovery or guaranteed
availability. The existing credential flow is unchanged: a definitively rejected
personal audio capability may offer one server-token-bound TARVX-key attempt;
uncertain uploads are never replayed. There is no fallback to another Whisper
model, Gemini or another provider. Voice mode is saved per account and applies
to future recordings after each page loads the saved preference. It does not
change the chat model. An unconfirmed save requires a reload before changing the
preference or recording again.

Apply `migrations/20261120040000_voice_input_mode.sql` manually after review.
It defaults existing and new accounts to Auto. Before the column is available,
the selector is disabled and voice transcription continues to use Auto.
The offline tests simulate database responses and do not apply this migration.

Only clicking the microphone requests permission. The original top-right
microphone slot stays fixed in every phase:

| Phase | Visible controls |
| --- | --- |
| Idle, successful append, manual cancellation | Microphone icon only |
| Permission pending | Small spinner and Cancel icon |
| Recording | Stop square and Cancel icon |
| Stopping / transcription | Small spinner and Cancel icon |

Stop transcribes; Cancel discards capture or aborts local browser work. A small elapsed timer appears above the controls while recording. There is
no visible routine status, success/cancellation message, recording row or
recording popup. Screen-reader-only announcements retain state, action and quota
information. Routine transitions do not enter the composer's grid. Constant
right padding reserves both icon slots, including 44px touch targets; entering
a phase never changes text width. Newly inserted long draft text can still grow
the textarea according to its established behavior.

Errors remain visible in a separate, dismissible nonmodal overlay outside the
composer form, with an accessible announcement and no composer reflow.
Unsafe-to-insert transcripts use a separate nonmodal review overlay containing
the original readonly preview, explanatory status and explicit Insert/Discard.
It does not steal typing focus or bypass existing dialog/busy guards; the
transcript stays until an explicit choice or full navigation. Nothing is silently
discarded on Escape. Errors and review are exceptional, not routine recording UI.

Typing outside the icon cluster does not hide Cancel during transcription.
Model changes and opening Settings remain disabled while a voice action is active.
A pending preview must be explicitly inserted or discarded before recording
again. Escape from the composer cancels an active voice action; Escape in the
review returns focus to the draft while retaining the preview. Insert/Discard
return focus to the draft; dismissing an error returns focus to the microphone
when usable.
Capture automatically stops and transcribes at **60 seconds**, unless canceled
or in a conflicting state. The maximum recording/upload size is **8 MiB**.
The microphone is released before upload and on completion, cancellation,
errors, navigation or page hiding. A permission request canceled while pending
cannot start a late recorder; its resulting tracks are stopped. Starting voice
capture stops Read Aloud, and playback cannot start while capture is active.
Orpheus's provider, voice and server behavior are unchanged.

A successful transcript is appended at the end of the unchanged draft, separated
by a newline when needed, with the caret after the new editable text. Existing
input/draft-save handlers run. Nothing sends automatically or creates a message
or conversation. Unicode remains in its input language, without translation.
Transcript markup is literal text, never interpreted as HTML.

If the draft changes (including typing and undoing to the original text), the
conversation changes, or the composer becomes unsafe while transcription is
pending, text stays in a temporary preview. **Insert into prompt** is explicit
and appends to the current safe draft. It is disabled during conflicts and when
the result would exceed the existing **32,000 UTF-16-unit** composer cap. The
user can shorten the draft or discard the preview; text is never truncated.
Full navigation cancels the old browser request and discards its temporary
result rather than writing into the destination draft. Entering a conflicting
state during capture discards the recording, without a transcription upload.

Cancel after Stop aborts the local request only. It does not promise to cancel
an upstream upload or refund quota. No failure, uncertain outcome, repeated
Stop/data event or stale callback automatically retries a recording. Another
attempt requires a deliberate new recording. A preview is not saved to browser
storage; ordinary inserted draft text follows existing draft persistence.

## Backend bounds and privacy

Voice recordings are uploaded directly from the browser to the private
`tarvx-voice-temp` Supabase Storage bucket using a short-lived signed upload
URL. The browser receives only the project's publishable key and the signed
URL; the server-only Supabase credential is never sent to the browser.

`POST /audio/upload-url` requires session authentication, a valid
`X-CSRF-Token`, a valid selected mode and a configured transcription provider.
It creates a random per-user object path and a short-lived signed upload
credential. The browser uploads the recording directly to Storage rather than
sending binary audio through the Flask Function.

`POST /audio/transcribe` accepts a small JSON request containing the recording
identifier, mode and optional one-time fallback token. It requires the same
session and CSRF checks, retrieves the object server-to-server, validates its
container/MIME and 8 MiB bound, then transcribes it in memory. The route does
not accept multipart audio, transcript text, arbitrary model IDs, URLs,
conversation IDs or context. It does not look up or write conversation/message
data. Provider selection may read the signed-in account's provider-key preference
and credential metadata through the existing API-key service; audio bytes and
transcripts are not persisted.

The fixed urllib transport posts bounded multipart data to
`https://api.groq.com/openai/v1/audio/transcriptions`, with
`response_format=json`, server-only `GROQ_API_KEY`,
`User-Agent: TARVX/1.0`, no redirects/retries, a 60-second socket timeout and
256 KiB response cap. Only valid nonempty Unicode text within the composer
limit is returned with the requested `model_used`. Extra provider JSON, raw
errors, credentials, filenames, audio and transcripts are not logged or
persisted.

The signed recording is removed after transcription, including rejected or
failed attempts. `POST /audio/discard` lets the browser request cleanup after
cancellation. A fallback-eligible recording is retained only while its
single-use acknowledgement is pending; it remains bound to the authenticated
account, audio fingerprint, selected mode and credential revision. Cancellation
does not claim to stop an already-started upstream upload or refund provider
quota. A browser/network disappearance can leave an orphaned temporary object;
periodic orphan cleanup remains an operational follow-up, not a configured
scheduled job.

Browser-supported WebM/Opus, Ogg, MP4 or WAV is chosen via MediaRecorder's type
support API; unsupported browsers fail clearly. The server allowlists these
containers/MIMEs, checks signatures and available container structure, rejects
empty/truncated/unsupported inputs where detectable, and assigns a fixed honest
`recording.<extension>` upstream filename. These checks are not a codec
decoder or proof that a container contains speech. Compressed duration is not
reliably validated server-side: the 60-second client cap is not a security
guarantee against malicious recordings; server size and request guards remain
enforced. No file picker, MP3 import, streaming or audio stitching is provided.

Responses are private/no-store, nosniff and same-origin. A **per-process** guard
allows six transcription attempts/minute/account, one active/account and four
active globally, with bounded bookkeeping. It is not a distributed account
limit or provider quota guarantee. Canceling a browser request may leave its
server guard busy until the bounded upstream operation finishes.

## Local acceptance still required

1. Privately retain the existing key and allow **both** Whisper API model IDs in
   **Organization and Project Allowed Models**, retaining Orpheus and the three
   text models. Check actual account access/usage; catalog presence is not proof.
   No billing upgrade was performed or assumed.
2. On Chrome/localhost, record a short phrase with Auto, Stop, review the editable
   draft and press Send manually. Repeat with Accuracy and technical terms;
   optionally verify a second language is transcribed rather than translated.
3. Check microphone permission denial, no device/no sound, Cancel, repeated use,
   the 60-second cap, and typing/sending/navigating during pending transcription.
   Verify no stale overwrite or automatic chat send.
4. Start recording during Read Aloud, then check recording/playback cancellation,
   Gemini and Groq chat, saved drafts/history, settings, and mobile keyboard use.
5. Review usage privately and report sanitized errors. Real microphone encoding,
   device permissions, browser format interoperability, transcription accuracy,
   silence/hallucination behavior and live Groq access/quota remain unverified.
   Browser mocks do not establish Chrome/Safari/Firefox/device acceptance.

Official documentation reviewed on 2026-11-15 supports these two multilingual
transcription models and the selected upload formats. Groq documents a 25 MB
free-tier upload maximum; TARVX uses the stricter 8 MiB bound. Project-specific
model eligibility and usage still require live testing.

- https://console.groq.com/docs/speech-to-text
- https://console.groq.com/docs/api-reference
- https://console.groq.com/docs/rate-limits

## Offline checks

Run `python tools/run_tests.py` and `node tests/browser/voice_input.cjs` with the
existing browser harness prerequisites. The synthetic `--voice` server controls,
MediaRecorder/microphone/audio mocks and disposable data exist only in tests;
external browser requests are blocked. See the completion report for executed
counts and regression suites. No real key, provider request or database was used.

Executed offline results for this implementation:

| Check | Passed |
| --- | ---: |
| Full Python suite | 349 |
| Voice Input browser suite | 49 |
| Read Aloud / Groq text models | 34 / 64 |
| New Chat / keyboard shortcuts | 36 / 11 |
| Prompt assistance / automation | 42 / 32 |
| Regeneration / exchange editing | 12 / 9 |
| Walkthrough / prompt navigation | 41 / 35 |

All 365 browser scenarios passed with synthetic media/providers. JavaScript
syntax and added-line whitespace/conflict checks passed. TARVX 320px and Light
390px recording panels were visually reviewed. The first recorder-row layout
shifted the centered empty composer; the final anchored controls pass the
unchanged New Chat centering checks. The keyboard regression explicitly checks
the two new controls while retaining the order of existing controls. Other
optional browser suites were not rerun. No actual microphone, Groq or database
integration was verified.

## UI fine-tuning #4 verification status

The Settings/inline-controls revision was reviewed as code, with JavaScript
syntax parsed and focused browser cases updated. **Automated Python and browser
tests: NOT RUN — runtime unavailable. Visual and microphone checks: PENDING
LOCAL VERIFICATION.** Historical execution results above apply to the original
Voice Input implementation, not this UI revision.

Run the existing Python suite and `node tests/browser/voice_input.cjs`, plus
Read Aloud, New Chat, shortcuts and sidebar regressions before acceptance.
Check Account → Settings selection/Close/Escape/focus without a permission
request; Auto/Fast/Accuracy uploads; permission denial/pending cancellation;
inline Stop/Cancel while typing or awaiting transcription; explicit preview
insertion/discard and draft preservation; and no automatic chat send or
uncertain retry. Verify all seven themes, 320/390px and desktop with a real
microphone locally. No backend, credential, model, dependency or schema changes
were made for this revision.

## UI_05 — compact icon controls (code-only delivery)

Handoff: `handoffs/UI_05_Compact_Microphone_Work_Handoff.md`.
Starting commit: `4d83c1fb1fed1f8b7e5cb83cc377f4e4ca401060`.
This replaces UI #4's active inline recording row; its Settings view, mode
semantics and transcription transport remain intact. Project Delete and sidebar
functionality are outside this change. No server, dependency or schema changes.

| Acceptance | Code implementation / coverage prepared |
| --- | --- |
| A Idle | One mic icon, fixed original inset; no settings arrow or visible routine text. |
| B Recording | Stop/Cancel SVG buttons in adjacent reserved slots; geometry assertions include composer, model/fallback/assistance/Send and scroll positions. |
| C Cancel | Permission, recording, stopping, transcription and late-callback coverage; silent visible return to mic, stream release/client abort/draft preservation. |
| D Stop | Spinner/Cancel during recorder shutdown and transcription; unchanged-draft append returns quietly to mic; no automatic Send. |
| E Safety | Error overlay outside form; retained review outside form; existing ABA/draft limit/conflict/plain-text rules and explicit decisions preserved. |
| F Regressions | Existing mock transport, fallback acknowledgement, cap/format, Settings, Read Aloud, navigation, repeat-capture tests retained; all seven themes and 320/390/1366px geometry cases extended. |

**Automated Python tests: NOT RUN — PENDING LOCAL VERIFICATION.**
**Browser tests: NOT RUN — PENDING LOCAL VERIFICATION.**
Runtime unavailable. JavaScript syntax parsing and source/GitHub diff review
are the checks performed; neither is a browser, provider or integration test.
Historical passed counts and visual reviews above apply only to their original
deliveries, not this revision.

Before acceptance run the existing Python suite, `node tests/browser/voice_input.cjs`
and relevant Read Aloud, New Chat, keyboard, draft and conversation regressions.
In local Chrome test actual mic permission/late grant, Stop, each Cancel phase,
spinner/reduced-motion, live Whisper access, unchanged-draft append without Send,
edited/long draft review, meaningful errors and keyboard focus. Check unchanged
composer height/control positions/scroll through normal phases on new and
existing chats; all seven themes, desktop/mobile and touch hit areas remain
**PENDING LOCAL VERIFICATION**. Also check error/review overlays remain readable
and usable alongside existing dialogs without changing their safety guards.
