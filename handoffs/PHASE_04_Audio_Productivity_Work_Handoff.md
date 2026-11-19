# TARVX — Phase 4: Audio & Productivity (Features 29–31) — Work Handoff

**Status:** User-approved *handoff preparation*; implementation is authorized only when the user explicitly sends the accompanying Work prompt.
**Repository:** `FunDood155/ai_api_playground`
**Verified base branch:** `main`
**Verified base commit:** `41be4079959e7b2a5efe0d0d74633129e355bf9d` (`merge phase 3 dropbox attachment`, verified 19 November 2026)
**Target implementation branch:** `feature/phase4_audio_productivity` (this branch already contains this handoff document; Work must use it, not create a second feature branch)
**Exact implementation commit message:** `refine phase 4 audio and keyboard shortcuts`
**Expected cadence:** One focused Phase 4 implementation and completion report. Do not merge or clean up branches.

## 1. Objective and user-approved scope

Implement only these agreed improvements across **Features 29, 30, and 31**:

1. **29 — Voice Input:** Keep the working 60-second auto-stop/transcription behavior and expose an *extremely small, unobtrusive visual elapsed timer* while recording; do not redesign the compact microphone controls.
2. **30 — Read Aloud:** Support the complete AI reply up to **3,000 normalized characters**, split into safe sequential requests; automatically dismiss residual status after failure, finish and manual stop so the speaker action returns to hover/focus behavior on desktop.
3. **31 — Keyboard Shortcuts and Guide:** Preserve **all 12 existing Alt combinations**, add **four new** ones, and reorganize the guide into visually distinct, compact groups. The user supplied a sample screenshot showing a clean header, thin dividers, uppercase muted section headings, left-aligned action names and right-aligned key combinations. Use that **layout as the acceptance reference**, adapted to the existing ~380px Tools drawer; the screenshot only displays some rows, but the real guide **must list all 16 shortcuts**, plus general keys.

Do not expand this into unrelated features, broader UI redesigns, database work, or new dependencies. Use current source/commit state; stop and report if branch content has unexpectedly diverged.

## 2. Feature 29 — Voice Input: tiny live 60-second timer

**Current source:** `static/voice_input.js` already records `run.started=performance.now()`, updates hidden `#voice-duration` every 250ms, and calls `finish()` on `seconds >= 60`. `templates/index.html` currently marks `#voice-duration` hidden; `static/voice_input.css` positions compact controls in the composer.

- Reveal a **minimal**, muted, preferably tabular-numeral timer only when the microphone is **actively recording**, such as `0:24 / 1:00` (or equivalently compact `00:24 / 01:00`); show elapsed time and the known 60-second maximum. No verbose status text.
- Place it subtly next to/near the existing Stop and Cancel cluster, aligned and readable; use existing CSS tokens. **Do not obscure the draft, change composer height, shift buttons or move the text while phases change**, including at widths 320px, 390px and desktop. A reserved/overlay approach is acceptable only if actually verified not to cover input or scroll outside the viewport.
- Hide the timer immediately when the phase moves to stopping/transcribing, canceled, completed, failed or idle. Never expose it during pending microphone permission. No blinking, audio alert or large recording banner.
- **Preserve** exactly the 60-second auto-stop, 8 MiB limit, capture/release, stop→transcribe (never auto-send), cancellation, late-permission protection, changed-draft preview, Escape handling, existing settings and Read Aloud exclusion. Reuse existing duration clock; do not rewrite capture/upload timing.
- Update `docs/voice-input.md` to remove the now-obsolete statement that there is no visible timer; retain the rest of the compact icon-only flow.

## 3. Feature 30 — Read Aloud: capacity, lifecycle, status cleanup

**Current source:** `read_aloud.py` uses `MAX_TEXT=1200`, `MAX_CHUNKS=8`; `groq_speech.py` limits each TTS request to 200 characters; `static/read_aloud.js` validates `plan.chunks <= 8`; `static/read_aloud.css` leaves the speaker visible while its status panel is unhidden.

### Content size

- Increase the whole-reply maximum to **3,000 normalized characters**. Accommodate the resulting sequential chunks safely (nominally up to **20**; do not reject a valid <=3,000-char normalized reply merely because natural sentence/word-boundary splitting yields too many chunks). Preserve the **per-request <=200-character constraint** and natural splitting where sensible; never silently truncate, skip, reorder or duplicate readable text.
- Keep existing English-only eligibility, canonical saved-content digest, server-side auth/CSRF/conversation ownership, selected-version checks, error validation, server-bound one-at-a-time plan, no stored audio, size checks, personal/TARVX Groq audio fallback and uncertain-outcome no-retry rules. Increase only directly related bounded controls and expected tests; do not change provider, voice, pricing assumptions or add a queue.
- **Continue on-demand sequential speech:** request each chunk only when preceding playback completes. Never prefetch all chunks or automatically retry a submitted uncertain request. Keep Pause, Resume, Stop, cancellation on navigation/version change, and quota safeguards.
- Update visible length-limit messages to say 3,000 normalized characters (and the actual maximum chunk bound where appropriate) in server, tests and `docs/read-aloud.md`.

### Read Aloud status display

- While a speech operation is **Loading / Playing / Paused**, retain its real status and usable Pause/Resume/Stop controls. Do not time these active states out.
- On **Failed**, keep a concise actionable status visible for **8 seconds**, then hide the status panel. On **Finished** and ordinary **Stopped**, hide their completed status panel after **3 seconds**.
- After panel dismissal, allow the desktop speaker icon to return to existing message hover/focus-only visibility, including after failure. For touch/coarse pointer, retain existing accessible always-available speaker control. Keyboard focus visibility must be respected.
- Clear/cancel pending dismissal when another playback starts, the reply is removed/changed, or a newer state takes over. A stale timer must **not hide controls for an active/new run**, nor change another reply's state.
- Do not add a persistent toast, modal or large message. Keep current row layout compact and avoid composer overlap and unexpected UI jumps. If the voice/error status is focusable, do not remove focused controls without an appropriate focus outcome.
- Preserve the already-submitted-request/quota caution for uncertain outcomes; clearer automatic UI cleanup must not falsely assert cancellation upstream.

## 4. Feature 31 — all 16 Alt shortcuts, clean grouped guide

**Current source:** `static/keyboard_shortcuts.js` has 12 working Alt commands. `templates/index.html` renders one flat `dl.keyboard-shortcuts-list` under the Tools drawer's `#keyboard-shortcuts-guide`; guide styling lives in `static/style.css` and `static/prompt_automation.css` (and applicable theme CSS). Existing `Alt + /` already opens the guide: **retain its actual behavior**, but its guide row must display **only `Alt + /`**, not "or Tools → Keyboard Shortcuts". The Tools navigation entry must remain available separately.

**Full key map — exact behavior and complete guide coverage:**

| Section | Action | Shortcut | Status |
| --- | --- | --- | --- |
| Chat & Navigation | New chat | Alt + N | Existing |
| Chat & Navigation | Conversation search | Alt + A | Existing |
| Chat & Navigation | Focus composer | Alt + M | Existing |
| Chat & Navigation | Toggle conversation sidebar | Alt + Q | Existing |
| Chat & Navigation | Jump to latest | Alt + L | Existing |
| Chat & Navigation | Next conversation | Alt + J | Existing |
| Chat & Navigation | Previous conversation | Alt + K | Existing |
| Tools & Productivity | Toggle Tools | Alt + T | **New** |
| Tools & Productivity | Memory & Projects | Alt + G | **New** |
| Tools & Productivity | Settings | Alt + S | **New** |
| Tools & Productivity | Help & About | Alt + H | **New** |
| Tools & Productivity | Open Keyboard Shortcuts guide | Alt + / | Existing; simplify displayed key text |
| Tools & Productivity | Export Conversation | Alt + X | Existing |
| Tools & Productivity | Model Selection | Alt + P | Existing |
| Tools & Productivity | Models & Fallback settings | Alt + R | Existing |
| Account & Dashboard | Dashboard | Alt + U | Existing |

**General Controls** (not counted among the 16): Escape closes Tools where already supported; Enter sends; Shift+Enter adds a new line. Do not claim Escape closes dialogs that do not support it.

**New action requirements:**
- `Alt+T`: Toggle the existing Tools drawer through its established safe launcher/open/close behavior, **without bypassing unsaved-settings review**, active operations, focus restoration, or backdrop safeguards.
- `Alt+G`: Open the existing Memory & Projects workspace using its supported entry point; obey availability, project state and dialog/busy guards. Do not silently change project or attachment.
- `Alt+S`: Open the existing account **Settings** dialog using established handlers, preserving focus and modal protections.
- `Alt+H`: Open the existing **Help & About** dialog using established handlers; preserve its current tab/state and modal protections.
- No shortcuts may send a prompt, start a microphone capture, trigger Read Aloud automatically, run an automation, modify storage or delete anything.
- Respect existing AltGraph, modifiers, composition, repeat, dialogs/overlays, mobile sidebar, guarded operations and browser-reserved keys. Prefer reusing existing public UI entry points and guards to implementing competing modal/drawer logic. If a key is intercepted by a tested browser/OS, report it, do not silently remap.
- Keep existing shortcut behavior while typing (where already permitted) and keyboard accessibility.

**Guide layout requirements:**
- Match the user-approved reference image's **sectioned organization**, not a long undivided list. Use clear, understated uppercase group labels, thin dividers, aligned action/keys, restrained spacing and keycap styling as fitting the existing theme. Header stays "Keyboard Shortcuts" with a short one-line instruction.
- **All sixteen Alt commands must appear, exactly once**, with no omissions or duplicated aliases. Keep the existing general Enter/Shift+Enter/Escape tips in their own small section.
- Keep native Tools accordion/summary, its opening and closing, scrolling and keyboard semantics; do not make a new modal, navigation route or extra launcher.
- Adapt to the current Tools drawer width and 320px mobile, long labels and all **seven themes**: dark, light, espresso, aqua, forest, plum and TARVX. Prevent keyboard labels overlapping/truncating into action names; preserve adequate readable contrast and focus indicators.
- Update only relevant inline help/documentation references if they become inaccurate.

## 5. Likely files and strict boundaries

Inspect latest repository and modify only necessary relevant files:

- `static/voice_input.js`, `static/voice_input.css`, `templates/index.html`, `docs/voice-input.md`
- `read_aloud.py`, `static/read_aloud.js`, `static/read_aloud.css`, `docs/read-aloud.md`
- `static/keyboard_shortcuts.js`, targeted existing shortcut-guide CSS in `static/style.css` / `static/prompt_automation.css`; read existing Tools/workspace/settings/help implementation before selecting correct safe launchers.
- Focused tests: `tests/test_read_aloud.py`, `tests/test_voice_input.py`, `tests/browser/voice_input.cjs`, `tests/browser/read_aloud.cjs`, `tests/browser/keyboard_shortcuts.cjs`.
- Add no frameworks, npm packages, database migrations or dependencies. Protect unrelated auth/session, ownership, chat persistence, drafts, reply regeneration/version history, project files/one-time consent, provider selection/fallback, exports, mobile drawers, search and accessibility. No hard-coded secrets, credentials or real user data.

## 6. Focused verification and acceptance

1. **Mic:** idle icon-only; active timer starts at zero, increments, remains very small, Stop + Cancel work, no composer expansion/overlap; 60-second auto-stop transcribes without auto-sending; timer vanishes when recording ends. Check permission cancel, changed draft, Escape, restart/navigation. Mocked time-based test is acceptable; local real timer observation remains required.
2. **Read Aloud:** 1,200+ and up to 3,000 normalized chars are accepted; >3,000 rejected before any upstream TTS; chunks <=200, ordered, not skipped, <= approved bound; no prefetch, no retry; Pause/Resume/Stop preserved; failure status disappears after 8 seconds, finish/stop after 3 seconds, pending timers never conceal new playback or focus, hover-only speaker returns on desktop.
3. **Shortcuts:** test all 12 old commands and 4 new ones; verify safely opening/closing or refusing when blocked; guide has all 16 in correct groups, Alt+/ displays only its chord, old shortcuts and general controls remain documented.
4. **Visual:** verify actual rendered DOM and screenshots where browser runtime supports it, especially seven themes, 320px/390px/desktop, Tools drawer with guide open, hover, keyboard focus and touch. **CSS edits alone do not count as a proven visual fix**. If screenshots cannot be captured, mark visual check NOT RUN; user's local browser screenshots determine acceptance.
5. Execute focused Python, JS syntax and browser tests when available. Report counts and skipped tests accurately; **mocked browser/unit checks are not live Groq/Supabase verification**. Do not claim actual 60-second mic capture, speech quality or UI acceptance without real local confirmation.

## 7. GitHub actions and completion report

**Authorization once the user sends the Work prompt:** Read this document, recheck `main` and target branch, implement only approved Phase 4 source/test/doc changes **on the existing `feature/phase4_audio_productivity` branch**, run focused checks, **commit exactly `refine phase 4 audio and keyboard shortcuts`**, and **push only that feature branch**. The existing handoff-file commit is a prerequisite, **not the implementation commit**. Work need not ask permission again for those exact actions.

**Not authorized:** creating other branches, modifying/pushing/merging `main`, merging the feature branch, branch deletion, force-push, history rewrite, migration execution, database edits, secret changes, unrelated refactors or new features. If source has materially drifted, or tests reveal an unsafe design needing extra scope, stop and report instead of broadening work.

**Completion report:** branch, full implementation commit SHA/link, changed files, concise behavior summary, tests passed/failed/not run, visual checks performed/not performed, and any caveats. Do not mark accepted/merged until Main Chat review and user's own local tests and separate authorization.
