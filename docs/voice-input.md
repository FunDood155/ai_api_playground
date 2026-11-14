# Groq Voice Input (Whisper)

Branch `feature/groq_voice_input` starts directly from completed
`feature/groq_read_aloud` at `88e0d1529cb1ff22eb0103fa3a1f0e114818a702`.
The parent contains Read Aloud, three Groq text models and the User-Agent fix.
No parent branch synchronization, merge, schema change or dependency is included.

## User flow

The composer has a microphone button and a separate Voice input settings arrow.
The settings panel offers:

| Mode | Requested Groq API model |
| --- | --- |
| Auto (recommended) | `whisper-large-v3-turbo` |
| Fast — Whisper V3 Turbo | `whisper-large-v3-turbo` |
| Accuracy — Whisper V3 | `whisper-large-v3` |

Auto is a deterministic Turbo preference, not permission discovery or guaranteed
availability. There is one upload/provider request per recording action, no
fallback to another Whisper model, Gemini or any other provider. Settings are
page-local and do not alter the chat model or account preferences.

Only clicking the microphone requests permission. Recording shows duration,
Stop recording and Cancel. Stop transcribes; Cancel discards without upload.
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

`POST /audio/transcribe` requires session authentication and a valid
`X-CSRF-Token` header. It accepts exactly one multipart `file` and one `mode`.
It accepts no transcript input, arbitrary model, URL, conversation ID or context.
The route has **no database/conversation lookup or write** and invokes no chat,
completion, regeneration, export or analytics operation.

Only the transcription route permits a request of 8 MiB plus 64 KiB multipart
allowance, with at most two parts. File bytes are separately bounded at 8 MiB.
Its upload stream uses BytesIO, bypassing Werkzeug's disk spooling for this
route only. Other endpoints retain their existing 2 MiB request limit and stream
behavior. Auth/CSRF rejection happens before multipart parsing. There is no
recording on disk, Supabase, persistent cache or browser storage.

Browser-supported WebM/Opus, Ogg, MP4 or WAV is chosen via MediaRecorder's type
support API; unsupported browsers fail clearly. The server allowlists these
containers/MIMEs, checks signatures and available container structure, rejects
empty/truncated/unsupported inputs where detectable, and assigns a fixed honest
`recording.<extension>` upstream filename. These checks are not a codec decoder
or proof that a container contains speech. Compressed duration is not reliably
validated server-side: the 60-second client cap is not a security guarantee
against malicious recordings; server size and request guards remain enforced.
No file picker, MP3 import, streaming or audio stitching is provided.

The fixed urllib transport posts bounded multipart data to
`https://api.groq.com/openai/v1/audio/transcriptions`, with `response_format=json`,
server-only `GROQ_API_KEY`, `User-Agent: TARVX/1.0`, no redirects/retries,
a 60-second socket timeout and 256 KiB response cap. Only valid nonempty Unicode
text within the composer limit is returned with the requested `model_used`.
Extra provider JSON, raw errors, credentials, filenames, audio and transcripts
are not logged or persisted. Empty speech, permissions/model access, upload
size/type, quota/rejection and unknown transport/response failures have safe
messages. The browser never resends uncertain uploads.

Responses are private/no-store, nosniff and same-origin. A **per-process** guard
allows six upload attempts/minute/account, one active/account and four active
globally, with bounded bookkeeping. It is not a distributed account limit or
provider quota guarantee. No deployment or multi-process infrastructure changes
are made. Canceling a browser request may leave its server guard busy until the
bounded upstream operation finishes.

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
