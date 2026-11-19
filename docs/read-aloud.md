# Read Aloud with Groq Orpheus

Stacked branch: `feature/groq_read_aloud`, directly based on
`feature/groq_provider` at `4d10b814eb48a4a7a8ecfd8eda7bd9e23ec88bf2`
(the completed three-model expansion and User-Agent fix).

Read aloud is an explicit action beside Copy/Regenerate on a completed AI reply,
including historical replies and new Gemini or Groq text responses. English
speech uses only `canopylabs/orpheus-v1-english`, default voice `autumn`, through
Groq's speech endpoint. It is independent of the conversation's chat model.
There is no microphone/Voice Input, automatic speaking, voice picker, translation,
audio download/export or additional chat model. No dependency or migration is added.

## Limits and behavior

The whole reply must fit **3,000 normalized characters and at most 20 chunks**.
Each upstream request contains at most **200 characters**. The server rejects an
ineligible whole reply before any TTS request; it never silently truncates.
Markdown headings/emphasis/fence syntax, link destinations and HTML markup are
normalized to plain text while retaining readable words/code content. This is
best-effort speech formatting, not a full Markdown/math verbalizer. Bracketed
text loses its brackets so it is not injected as Orpheus vocal direction syntax.
Blank content and non-Latin writing (including mixed text) are rejected before
speech. Latin-script language is not reliably detectable without another service;
English is the supported language, with no translation or pronunciation guarantee.

Loading, Playing, Pause/Resume, Stop, Finished and Failed are visible/live states.
Finished and stopped statuses clear after three seconds. Failures remain visible for eight seconds. Active playback and pause controls remain available.
The next chunk is requested only after the previous audio ends. Pause uses the
current in-memory audio; it does not generate again. Only one reply plays in the
page. Rapid repeated starts are suppressed. Starting another reply, changing a
version, deletion, navigation, hiding/leaving the page or Stop releases local
audio and prevents further chunks. Stop/Abort cannot cancel an already submitted
upstream request or reclaim quota. No failure, unknown outcome or playback error
causes automatic retry or a chat resend. A deliberate later click starts anew.
A browser may block audio playback despite the initial click; real browser
playback/gesture behavior still needs local acceptance.

## Owned selection and temporary resources

`POST /conversation/<id>/read-aloud` requires session authentication and CSRF.
A first request sends only the canonical message reference (or the completed
prompt reference for a newly displayed answer) and SHA-256 of its displayed raw
Markdown. The server checks conversation ownership, completed paired prompt,
effective saved AI text and the digest. Client text, voice, model and version
payloads are not accepted. Older unlinked completed exchanges are supported.
Non-selected previews, stale content, canceled/superseded versions and foreign
records cannot override the selected effective response. Identical text is safe
to match; selecting any version still stops the local player.

The server returns a temporary opaque plan reference and chunk count, not text
or stored audio. Each chunk request rechecks ownership/selection and enforces an
exact sequential index. Duplicate, out-of-order or terminal/expired requests fail
closed without another Groq request. Selection/deletion is checked again before
returning generated audio. No conversations, versions, usage analytics or
completion RPCs are written by speech.

The isolated urllib speech adapter retains `User-Agent: TARVX/1.0`, bearer auth,
no redirects/retries, a 45-second socket timeout and 4 MiB audio response cap.
Successful output must be a bounded valid PCM WAV, not JSON/HTML or a truncated
body. Public errors never include raw provider/DB bodies, private text or keys.
Audio responses are `audio/wav`, private/no-store, nosniff and same-origin.
There is no disk, Supabase or browser-storage audio cache. Blob URLs and audio
objects are released on completion/cancellation; ordinary browser memory GC is
responsible for reclaiming temporary buffers.

A bounded **per-process** registry holds only plan metadata (one current plan per
account, up to 256 accounts, ten-minute expiry) and permits at most twenty upstream
speech requests in flight, at most one per account. It does not implement durable
quota accounting or cross-process locking. Multi-worker requests that reach a
worker without their plan fail closed; seamless multi-worker playback requires
worker affinity and remains unverified. A lost response is not replayed with the
same plan. No deployment configuration is changed in this feature.

### Orpheus unknown-size WAV compatibility

The user reported a successful upstream HTTP 200 WAV whose RIFF and data size
fields both contained `0xFFFFFFFF`; the older strict validator treated those
streaming placeholders as literal lengths and rejected it. The adapter now
recognizes only that paired placeholder layout, walks RIFF chunk boundaries
(including metadata/padding), validates PCM properties and derives finite frame
counts/duration from received bytes. A terminal data chunk with uniquely
inferable padding is required. It updates only the two size fields in memory,
then reruns strict WAV validation before returning audio. Ordinary valid WAV
bytes are preserved unchanged. Partial sentinels, inconsistent/ambiguous layouts,
non-PCM data, incomplete frames, excessive duration and oversized audio still
fail closed with no retry. No HTTP, owner/CSRF, playback or Whisper behavior is
changed. Unknown lengths cannot establish whether whole frames were omitted
upstream; this does not invent missing samples or prove live audio quality.

The existing verification table below predates this repair; the Work completion
report records the fix-specific reruns. Regression fixtures are synthetic and
memory-only. Real audible browser playback
of the repaired response remains required; mocked success is not live acceptance.

## Configuration and local acceptance

The optional server-side `GROQ_API_KEY` is reused; never share or commit it.
Enable **`canopylabs/orpheus-v1-english`** in both organization and project allowed
models, retain the three text models, and check actual project eligibility and
limits. Official docs reviewed on 2026-11-15 list Orpheus English as preview and
a published 10 requests/minute, 100 requests/day table entry. Limits are account
dependent; speech is not promised unlimited/free. No billing change is performed.

1. Restart Flask on `feature/groq_read_aloud`. Play a short completed Gemini reply,
   then Pause/Resume/Stop; repeat with a Groq reply.
2. Play a medium reply requiring multiple chunks. Confirm audible order and no
   additional chat messages. Check the over-limit explanation before TTS usage.
3. Regenerate/edit/select a saved response and verify it speaks the selected text.
   Check that selection, deletion, navigation and refresh stop playback.
4. Check mobile/keyboard use, drafts, existing Gemini fallback and three Groq
   models, Quick Prompts/Auto Repeat, history, exports and analytics.
5. Review Groq usage privately. Report sanitized failures, never credentials.

Mocked tests do not establish real Orpheus permissions, quota, returned WAV
compatibility, audio quality or local Chrome/mobile autoplay behavior. Merge
approval remains with the user after live local testing.

## Offline verification

Run `python tools/run_tests.py` and `node tests/browser/read_aloud.cjs` with the
existing browser harness prerequisites. Speech test mode exists only in
`tests/browser/server.py --speech`; media and provider output are synthetic.
Focused coverage includes exact endpoint/headers, bounded text/audio, statuses,
unknown outcomes, no retries, ownership/CSRF, effective selection/cancellation,
sequential and duplicate claims, memory lifecycle, keyboard playback controls,
new Gemini/Groq replies, version/deletion/refresh and all seven responsive themes.
See the implementation report for actual counts and broader regression results.

Executed offline checks for this implementation:

| Check | Passed |
| --- | ---: |
| Full Python suite | 338 |
| Read Aloud browser suite | 34 |
| Groq text-model browser regression | 64 |
| Regeneration / exchange editing | 12 / 9 |
| Walkthrough / prompt automation / smoke | 41 / 32 / 7 |

Total: 199 browser scenarios, with no failures. JavaScript syntax and added-line
whitespace/conflict checks passed. TARVX 320px playback controls were visually
reviewed. Optional browser suites outside this table were not rerun; no real
credentials, Groq calls or live database access were used.

Official references:

- https://console.groq.com/docs/text-to-speech/orpheus
- https://console.groq.com/docs/model/canopylabs/orpheus-v1-english
- https://console.groq.com/docs/rate-limits
- https://console.groq.com/docs/api-reference

## Response-action presentation

Read aloud remains in the same response-action row as Copy, Regenerate and
Save to… where available. All four primary actions share 32px desktop / 44px touch heights, centered
content, typography and spacing; narrow screens can wrap. Save sits beside Read
aloud. Initial insertion establishes their order; observers do not repeatedly
move live controls, and replacement rows retain the existing playback binding. Fine-pointer
desktop users reveal it by hovering the response or focusing its actions; opacity
preserves layout and keyboard reachability. Touch/coarse-pointer users see it
without hover and receive a 44px target. Loading/playback/paused/error status and
Pause/Resume/Stop remain available when the pointer leaves. Audio requests,
selected-response ownership and cancellation behavior are unchanged.
