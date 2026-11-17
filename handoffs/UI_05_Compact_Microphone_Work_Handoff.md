# TARVX — UI Fine-Tuning #5: Compact Icon-Only Microphone Controls

**Queue status:** PREPARED — hosted on GitHub for Work. Not implemented by this document; implementation requires the user to send the matching Work Prompt explicitly.  
**Repository:** `FunDood155/ai_api_playground`  
**Planned target branch:** `feature/ui_fine_tuning` (verify current branch HEAD and dependencies immediately before Work submission)  
**Exact commit message:** `polish compact voice recording controls`  
**Push destination:** `feature/ui_fine_tuning` only  
**Queue ID:** `UI_05` — Compact Microphone (independent handoff number; not necessarily the original 43-item checklist number).  
**Scope:** ONE focused voice-input UI refinement. No Project Delete, sidebar, chat, model/fallback, or account redesign.

## 1. Goal and approved behavior

The current microphone input works, but active recording expands the message composer with a separate row showing a duration, **Stop recording**, **Cancel**, and explanatory status text. Replace that visual presentation with a small, stable, icon-only control cluster **in the existing top-right microphone location**. Normal recording, transcription, success, and cancellation must **not expand the composer or display routine status text**.

| State | Visual control(s) at the existing mic position | Action / outcome |
| --- | --- | --- |
| Idle | Microphone icon only | Tap to request permission and start capture |
| Waiting for permission | Small progress indicator + cancel `×` | Cancel pending start safely, even if browser grants permission later |
| Recording | **Stop** square `■` + **Cancel** `×` icon buttons side by side | Stop begins transcription; Cancel discards recording without upload |
| Stopping/transcribing | Small spinner + Cancel `×` | Abort browser request/discard result; never claim upstream cancellation or quota refund |
| Successfully transcribed | Immediately return to single mic icon | Append text to unchanged editable draft; **never send automatically** |
| Manually canceled | Immediately return to single mic icon | No banner, label, toast, inline status, popup, or residual control row |
| Error | Return to mic with concise accessible error handling | Errors must be discoverable without expanding the composer; do not silently hide permission/device/network failure |
| Transcript unsafe to insert | Mic position stays compact; offer a **separate, exceptional** transcript-review interface, not an expanded recording row | Preserve the transcript until explicit Insert or Discard; do not overwrite a changed draft |

No visible **Recording…**, **Finishing recording…**, **Transcribing…**, **Voice input canceled**, **Transcript added**, or other routine explanatory text. No routine recording popup. No visible timer is required. Preserve accessible labels and screen-reader announcements without rendering routine text visibly. Use native SVG/icons already consistent with TARVX; no new dependencies or animations beyond a small restrained spinner.

### Geometry and polish

- The icon cluster occupies the existing top-right microphone slot, aligned with its original baseline, inset and visual style. During recording, Stop and Cancel may occupy the adjacent space immediately to the left of the original mic location, **inside the composer**, without pushing composer contents down or causing vertical/horizontal scroll jumps.
- Keep the overall composer height and internal control positions stable before, during and after recording/cancellation/transcription. Avoid covering typed text: retain appropriate text-input right padding or another minimally scoped solution.
- Provide hover, focus-visible, disabled/busy states, theme tokens and adequate hit areas, including coarse-pointer/mobile layouts. Preserve all seven themes, keyboard focus handling and Escape cancellation.
- No change to the existing settings model selector, account-menu Settings dialog or its page-local mode semantics.

## 2. Safety and behavior that MUST remain

Preserve the present `static/voice_input.js` lifecycle and `/audio/transcribe` contract; this is a **UI refinement**, not a transcription rewrite:

- Manual start; 60-second recording limit; maximum 8 MiB; MIME/format validation; one explicit upload action, no automatic retry after an uncertain outcome; current personal/TARVX audio key policy.
- Stop microphone tracks and discard chunks on cancel, navigation or conflict; pending microphone permission may not resurrect a canceled recording; stale callbacks must not change a newer conversation or draft.
- On Stop, transcribe without sending a chat message. Only append a valid transcript to an **unchanged** draft; preserve existing unsent-draft persistence and 32,000-character limit.
- If transcription finishes after the user edits the draft, switches conversation, or another constraint blocks safe append, **never overwrite the draft**. Retain an explicit Insert/Discard decision in a separate accessible preview/dialog or other non-expanding interface. Existing conflict rules remain intact.
- On error, use a compact non-disruptive error affordance outside the normal recording flow (for example, an accessible transient tooltip/toast overlay that does not change composer height); preserve meaningful diagnostic messages. Routine cancel and success have **no visible notifications**.
- Preserve existing busy/send/retry/unknown-state guards, Read Aloud exclusion, CSRF/auth/ownership isolation, privacy and no audio persistence. Do not edit server code or database unless a directly necessary issue is identified and explicitly approved separately.

## 3. Relevant code locations (inspect latest HEAD, not pinned versions)

- `templates/index.html` — `.voice-input`, `#voice-start`, `#voice-stop`, `#voice-cancel`, `#voice-duration`, `#voice-status`, `#voice-panel`, `#voice-preview`.
- `static/voice_input.js` — `renderPanel`, `say`, `discardCapture`, `finish`, `begin`, `upload`, `sync`, focus/Escape/preview behavior.
- `static/voice_input.css` — `.voice-input`, `.voice-input-launch`, `#voice-panel`, button positioning/responsive styling.
- `tests/browser/voice_input.cjs` — update visual-state expectations while retaining real behavior assertions.
- `docs/voice-input.md` — describe compact controls and exceptional preview / errors.

The prior implementation made `.voice-input` a static composer grid row while active and made `renderPanel()` visible on routine `status.textContent`. **Refactor those UI hooks** so normal recording/transcription never creates a new grid row. Do not simply hide Stop/Cancel without providing accessible clickable equivalents.

## 4. Mandatory implementation acceptance criteria

**A. Idle:** exactly one visible microphone control in the original top-right position. No second dropdown/button or recording text.

**B. Recording:** clicking Mic shows Stop `■` and Cancel `×` at that same position, with no expansion, message displacement, or routine visible text; both buttons work.

**C. Cancel:** works during pending permission, recording and transcription; releases mic/aborts client work where relevant; returns to single mic immediately; no cancellation text, popup, new chat send, or unintended transcript insertion.

**D. Stop:** replaces the recording controls with spinner + Cancel while processing; no composer expansion; successful unchanged transcript inserts into editable draft and returns to mic.

**E. Safety:** changed-draft/unsafe append goes to the exceptional explicit review interface and cannot silently replace the draft; meaningful errors remain accessible but do not turn routine actions into a large panel.

**F. Regressions:** Settings selector unchanged; 60-second auto-stop, 8 MiB cap, read-aloud coordination, keyboard/Escape, navigation, repeated capture, mobile and all seven themes remain intact.

Work must review A–F individually before reporting completion; if any fails or cannot be verified, state so explicitly. Implementation completion is **not** equivalent to testing completion.

## 5. Queue activation and runtime-independent Work execution

**Queued delivery is not permission to implement.** This document is a prepared task specification only. Before the user sends the matching Work Prompt to Work, Main Chat must verify the latest branch HEAD, changed code, dependencies and scope consistency. If queued assumptions are stale, revise both files first. Only the user’s explicit Work submission authorizes implementation. The intended sequence is: Discuss → Plan → Prepare Queue → Explicitly Authorize → Implement → Review → Local Test → Approve.


- Work may implement directly through its GitHub source/edit/commit tools **without terminal or browser availability**. Do not stop solely because a testing runtime is unavailable.
- Review the latest branch and recently changed files first. Update only the files relevant to this feature; preserve other Work tasks already committed.
- Update tests even when they cannot be executed. Perform careful source and diff inspection for obvious errors. If no local/browser runtime exists, mark each execution check **NOT RUN — PENDING USER LOCAL VERIFICATION**; do not claim a pass.
- Implement this focused scope only. **Do not** implement/activate pending Project Delete or change the sidebar.
- Commit with exact message `polish compact voice recording controls`; push **only** to existing `feature/ui_fine_tuning` branch. No new branch, merge, reset, force-push, main writes, SQL execution, data deletion, or secret changes.
- If another Work implementation is underway on this same branch, **finish that work first**, then fetch and work from the updated HEAD; never overwrite concurrent changes.

## 6. Work completion report

Return: branch/commit SHA/push confirmation; changed files; a short A–F implementation-and-evidence table; automated/browser test results or clear **NOT RUN**; and remaining user-local checks.

Suggested user-local smoke check: short recording → Stop → transcript added with no send, Cancel during recording, Cancel during transcription, long-typed draft changed during pending transcription → preview without overwrite, new/existing conversations, mobile-width and another theme. Confirm the composer height and controls do not jump in any normal recording phase.

## 7. Reference image

The screenshot of the earlier expanded voice-recording row was supplied in the UI discussion. **No image or ZIP is required for this two-file queue format.** If the screenshot is later provided to Work, it illustrates the *old expanded* recording row to remove; the requirements above remain authoritative.