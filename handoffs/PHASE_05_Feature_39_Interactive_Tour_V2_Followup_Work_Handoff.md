# TARVX — Phase 5, Feature 39: Interactive Tour V2 — Follow-up Work Handoff

**Priority:** P1 — interactive first-impression / product showcase.
**Authorization:** User explicitly approved *this interactive V2 design and handoff preparation*. Actual source implementation starts only when they paste the separate Work implementation prompt.
**Repository:** `FunDood155/ai_api_playground`
**Existing target branch:** `feature/phase5_walkthrough_redesign` — **reuse this branch; do not create/rebase another branch**.
**Verified existing implementation commit:** `3fa4fcdf86ca70599b91d062659157b1d7e9ebcc` — `redesign phase 5 guided walkthrough` (checked 20 November 2026). This handoff adds a separate documentation-only commit after it.
**Exact implementation commit message:** `make phase 5 guided tour interactive`
**Delivery:** ONE focused interactive follow-up for all nine approved stages, on the existing tour branch; test, commit, push only this branch, report, STOP.

## 1. Why this follow-up exists — user-approved outcome

The new nine-stage `Discover TARVX` visual tour is considered good, but feels like the original **static V1 tour**: it presents message cards, spotlights and read-only text flows without actually opening feature interfaces or letting users safely explore them. User explicitly wants the **previously discussed V2 interaction concept** restored and extended across **all nine showcase stages**:

1. Automatically open/reveal the actual related menu, panel, tab or feature area (where present and safe).
2. Dim/tint unrelated parts of TARVX; highlight the *currently relevant* UI clearly.
3. Allow **limited, meaningful, deliberately permitted interactions** with that feature. The walkthrough is a **preview**, not authorization to use real app operations.
4. On **Next, Back, Skip/Done, Escape, pagehide or cancellation**, cleanly leave the current tour step and restore all temporary user-interface state before navigating to the next step or returning to chat.

**Critical acceptance example from user:** In the Tools showcase, the actual **right-hand Tools drawer must open**, with **all five sections** discoverable and individually explorable in a safe preview: **Models & Fallback**, **Quick Prompts**, **Auto Repeat**, **Export Conversation**, and **Keyboard Shortcuts**. Do not replace this with five noninteractive bullets or a static imitation of an unopened drawer.

**Keep** the nine approved stage titles/order and the current compact Discover TARVX card, progress, invitation, Skip/Back/Next/Done patterns; this is an **interaction redesign**, not a tenth stage or another marketing-content rewrite. The user will inspect the results locally in the real app.

## 2. Verified starting architecture and central safety challenge

On current `3fa4fcdf86ca70599b91d062659157b1d7e9ebcc`:
- `static/walkthrough_steps.js` defines nine descriptors; most `target` fields are only visual selectors and `preview` is an array of noninteractive labels.
- `static/walkthrough.js` displays `#walkthrough-dialog` with native `showModal()` and capture-phase guards blocking all interaction outside `#walkthrough-card`; browser-native modal inertness *also blocks the underlying chat UI*. This is exactly why the current tour cannot open/interact with real panels.
- `templates/_walkthrough.html` and `static/walkthrough.css` provide the compact card, overlay/spotlight, counter, progress and text-only preview.
- `tests/browser/walkthrough.cjs` already covers nine stages, first-time status transitions, empty accounts, blocking non-tour operations, focus and responsive geometry.
- `walkthrough.py` owns existing account-scoped server status: `pending`/`started`/`skipped`/`completed`. **Do not rewrite status semantics or migration**.
- The real right drawer `#tools-sidebar` already contains `#fallback-settings`, `#tools-quick-section`, `#tools-auto-section`, `#export-menu` and `#keyboard-shortcuts-guide`. The section DOM includes real form/submit/start/download controls that are **not safe to activate** in a tour.
- Other real interfaces can be complex (Settings is a native dialog, Memory/Projects and Dropbox have ownership/consent, response version controls need saved messages; some controls require a draft or existing chat).

**Do not merely remove `showModal()`, remove event blocking, set CSS `pointer-events:auto` on everything, or whitelist entire panels.** That would expose real sends, writes, downloads, navigation and provider calls. Implement **a tour-specific, default-deny interaction controller** instead. It may use a nonmodal overlay plus focus management, or a similarly robust architecture, if required to permit selected real UI interactions. Do not remove defenses until replacement guards and tests are in place.

## 3. Required interaction architecture

**Stage descriptors / controller:**
- Extend the nine stage descriptors with the minimum explicit metadata necessary: a safe reveal target/entry area, highlight element(s), permitted preview activities, optional preview fixture, and cleanup/restoration callbacks. Keep stage definitions readable; do not scatter nine entirely independent tutorial engines throughout source.
- Use a **strict allowlist of actions**, not "click anywhere in spotlight". Whitelist safe tab/accordion toggles, tour-controlled preview controls and scrollable read-only areas; **all else defaults to blocked**. Never trust a `data-tour-allowed` marker on arbitrary app content. Account for click/pointer/touch, keyboard activation (Enter/Space), submit, change/input, drag/drop, wheel/scroll, browser navigation, and synthetic/dispatched events reaching app handlers.
- Tour controls must be genuinely usable (tab order, labels, Escape, focus visible), while all unrelated app controls remain dimmed/inert or otherwise impossible to activate. A focusable visual highlight with no interaction is not sufficient.
- **Real panel opening** is required when safe and available: the Tools drawer in particular must visibly open as part of its walkthrough, not just be described. Prefer a scoped controller that reveals existing DOM without firing app business actions. The accordion sections may be opened for inspection, but form inputs that would trigger real state changes must be disabled/shielded and represented with isolated demo controls where needed.
- For dangerous/complex operations, mount a **tour-owned isolated demo** inside/adjacent to the relevant real panel or inside the tour card, clearly labeled **Preview — no changes saved**. The demo should feel interactive: toggle sample controls, step between sample items, reveal sample states, preview an output. It must not share mutable state with real app controllers or actual forms and must not use real project/file/message content.
- A staged miniature UI is acceptable for operations requiring nonexistent data, but must be *interactive*, tied to the related visible UI and discoverable, not a static diagram. On stage change, all demo state disappears.
- Focus layer and tint: dim unrelated areas consistently; highlight current area (whole Tools panel when exploring its five sections, nested section when selected). Ensure the tour card never covers the active mini-panel's controls, adjust with viewport/scroll/resize, and maintain readable contrast in all seven themes. A clean centered demo fallback is allowed if real target does not exist/cannot safely open, **but this must still include meaningful interactions**, not a dead-end static card.
- Use an explicit **step-local UI snapshot** of elements that the tour temporarily touches (drawer open/closed, section expanded/collapsed, sidebar visibility/scroll, selected temporary UI tab, current focus and other display state). Restore precisely on Back/Next/Skip/Done and all exit paths. Do not reset a user-preexisting open panel arbitrarily; preserve pre-tour state. Avoid modifying model preference form values, draft, actual search state, URL/history, account settings or any persistent storage just for demonstration.
- If a safe real panel cannot be revealed because of busy state, native-modal conflict, responsive layout, unavailable element or changed source, show an **explicit isolated preview** and do not break the tour. Do not bypass current edit/pending-send/uncertain-save protections just to force a reveal.
- During the tour, track allowable network activity. **Only the existing explicit walkthrough status GET/POST** may be performed; no other page action initiated by a tour-controlled preview should reach a server. No real file operations, provider calls or navigation. Network-block tests must detect accidental calls, not just hidden buttons.

**Important distinction:** This tour is an exploration layer, not a complete duplicate of real feature implementation. Stage-owned temporary sample state is fine; **mutating the actual business form's state is not**. When user clicks a demo mode/select/preview action, update only the demo fixture.

## 4. The complete nine-stage interactive contract

Keep the *existing approved stage order/titles* exactly. Each item must have at least one usable safe interaction, show a relevant panel/control when safe, and preserve zero-side-effects.

| Stage | Auto-open / spotlight | Required safe user exploration | Must never do |
| --- | --- | --- | --- |
| **1. Your AI, Your Rules** | Reveal model selector, and safe part of Tools → Models & Fallback | Inspect sample primary/backup candidates and toggle simulated Automatic / Custom / Off routing; view a temporary sample ordered fallback plan | No global save, model change to actual composer, availability check/provider call or key entry |
| **2. Turn Ideas Into Better Prompts** | Spotlight composer assistance / Improve Prompt and Suggestions controls | Use isolated sample draft, choose sample suggestion, preview before/after, Undo within demo | No modification of actual draft, Improve Prompt request, sending or background API call |
| **3. Let TARVX Handle Repetition** | **REALLY OPEN right Tools drawer** and permit exploring **ALL FIVE Tools sections** | Expand/read each section; use safe modeled controls and preview outputs per Section 5 | No Quick Prompt send, real quick-prompt save, Auto Repeat start/save, actual export/download, model writes |
| **4. Give Conversations Memory** | Reveal sidebar Projects / Memory entry or relevant safe workspace view | Switch sample **Chat Memory / Project Memory** views, explore illustrative scoped cards; safe sample project hierarchy navigation | No project/chat association changes, memory create/update/delete, backend fetch of private data for demo |
| **5. Work With Your Files** | Reveal Common/Project Dropbox entry point, where safe | Explore sample Common vs Project Dropbox, choose fictitious demo file, review simulated consent and one-send recipient display | No actual file picker/upload/download, real file selection/consent token, actual send or storage/network request |
| **6. Stay in Control of Responses** | Highlight message/reply action region if actual saved response exists; otherwise stage-owned sample exchange | Try sample Copy, Regenerate preview, response-version switching, Edit-preview, Delete-confirm/cancel simulated workflow | No real clipboard containing private chat, Gemini/Groq requests, server saves/edits/deletes, replacing genuine reply |
| **7. Navigate Without Losing Context** | Reveal sidebar search and (from Tools) shortcut guide as safe inspector | Search **sample** conversation matches, click example result to show highlight/jump in demo, expand keyboard guide; preserve real search/draft | No real conversation switch/search query write, draft loss, shortcut executing non-tour actions |
| **8. Speak, Listen, Continue** | Spotlight microphone location, preview eligible reply Read Aloud control | Step through simulated record/pause/stop/transcript and simulated playback/pause/resume/stop with 60-second recording explanation | No microphone permission/capture, Groq transcription/TTS, audio playback, message send or voice-model change |
| **9. Make TARVX Yours** | Reveal account Preferences/Settings/Dashboard entry safely, or open appropriate safe view | Preview all seven theme palettes (demo-only), switch sample tone and welcome messages with edit/cancel in preview | No real theme preview applied globally, no Supabase preference write, no dialog conflict or Dashboard navigation |

**Stage 3 specifically cannot be satisfied by only exposing the Tools-toggle icon or all-five text bullets.** The five real Tools headings must be visible in the right drawer and explorable safely. A small read-only / tour-controlled demonstration area associated with each section can show how it works without invoking the actual app's handlers. Do not require a user to have a saved conversation to explore exports or quick prompts.

**Stage 4/5 special note:** Real Memory/Dropbox controls might fetch account content or require a project. Since the tour must work for a brand new user with none, render clearly illustrative fixtures, never silently create or fetch personal data merely to populate the tutorial.

**Stage 9 integration:** On this branch's baseline, Dashboard → Profile manages themes/tone/welcome messages and Settings originally only has voice model; independent Feature 35 has a richer Settings UI on another unmerged branch. Recheck target-branch source and **do not promise or copy the unmerged Feature 35 settings implementation**. Prefer a safe tour-owned preview to unsupported nested-modal openings. Future merging should not leave the tour broken.

## 5. Five Tools sections — detailed preview requirements

**A. Models & Fallback**: Real accordion opens. Show its present model/routing UI visually where safe; allow a tour-controlled preview of mode choice, primary + backup sequence and ordering outcome. Explain sequential fallback and provider quota only in brief, truthful terms. No form writes or availability checks.

**B. Quick Prompts**: Real accordion opens. Show one or two synthetic examples in a separate preview list. Selecting a sample shows where it would go or what it would send, but **must not send** or change the actual composer and must not call global/local prompt-save APIs.

**C. Auto Repeat**: Real accordion opens. Demo can change sample repetition count (e.g., 1–3), inspect sample repeat text and step a simulated progress/status display. **Never activate actual Start, Stop, Save, Retry or background timer**; no network and no persistent run even if the user leaves the card mid-demo.

**D. Export Conversation**: Real accordion opens. Show safe format choices as simulation; allow preview of **synthetic** clean/complete/selected content and a sample report description. Do **not** create a real export file, load actual conversation content or navigate download links.

**E. Keyboard Shortcuts**: Real guide opens in drawer and can be read/scroll. Preserve the current branch's displayed shortcuts; do not rewrite list or import unmerged Phase 4 keyboard work. Keyboard shortcuts that ordinarily act on the app must be suppressed during the tour except the explicitly handled tour controls.

**Five-section navigation:** User can switch among the five within Stage 3 and return to the previous one; change of subsection updates nested highlight and small explanation. No giant independent wizard or five extra top-level stages. Stage count remains **9**.

## 6. First-time status, current visuals, responsiveness and accessibility

Preserve everything working in V1:
- First-time **Welcome to TARVX / Explore TARVX / Skip for now** invitation; required skip confirmation.
- **Exactly nine** feature steps and approved copy direction; Back/Next/Done/Skip, readable counter/progress and manual relaunch from Help & About / Dashboard Profile.
- Server-owned `pending`, `started`, `skipped`, `completed` and legacy/null handling; no resetting existing status on launch or replay, no database migration.
- Existing confirmation on Escape/skip; clarify Escape for inner demo selectors (close inner preview first as sensible without accidentally skipping) while preserving ability to skip through explicit confirmation. Focus restoration on completed/aborted tour.
- Keep current compact presentation, restrained TARVX branding, progress meter, consistent colors and all **seven themes**. Polish positioning only as needed for interactive panels and tooltips. Support desktop, ~768px, 390px, 320px, short heights/200% zoom, keyboard-only navigation, and coarse pointers.
- Use tab-visible focus ring on the active preview controls. `aria-label` preview actions and clearly indicate **Preview — no changes saved**. Ensure focus cannot escape into unrelated app controls. If viewport is too narrow for drawer+card, use a small stage-owned preview sheet/overlay anchored contextually or a sequenced safe layout; controls must remain reachable, no hidden scrolling.
- Respect reduced-motion. Don't move/resize composer/Tools permanently, leave giant empty overlays, or trap users after tour state is canceled.
- If selected stage target disappears (chat rerender/theme change/responsive transition), remain safe and present a usable isolated preview, keeping navigation available. No "control isn't visible" dead-end.

## 7. Strict zero-side-effect & lifecycle guarantees

The *only permitted tour-originated HTTP requests* are its existing status **GET** and explicit **POST start / skip / complete** requests (same auth/CSRF/unknown-outcome behavior). A user can deliberately finish or skip; the implementation must never silently mark a tour complete or replay an uncertain status write.

Tour interactions must NOT:
- Send, regenerate or edit a real prompt/reply; call Gemini/Groq/OpenRouter, provider availability, voice TTS/transcription or embeddings.
- Start/stop real automation, modify/save quick prompts or fallback plans, create/change/remove memory/project/file records or permissions, open native file picker, read real file data, download real exports, or change actual account preferences.
- Change drafts, composer model, real sidebar search/filter, chat IDs, navigation URL, clipboard of real chat data, network/session storage, or account API keys.
- Trigger native browser actions by keyboard accelerators (Alt, Enter, shortcuts), link activation or real form submit behind the tour layer.

Protection needs to cover event handlers listening at window/document capture/bubble, native default actions, keyboard/accessibility activation, touch, synthetic events, drag/drop, nested dialog focus and racing async operations. Prefer an explicit isolated tour interaction tree; treat actual app business controls as presentational only while touring.

**Restoration test matrix:** preserve pre-tour original state even when user already had a sidebar, Tools subpanel, draft, scroll offset, focus, open menu, or selected model; verify Back/Next transitions, Skip Cancel, Skip Confirm, Done, Escape, pagehide, visibility change and failures. No preview state remains after leaving a stage. If a safe real panel was temporarily opened, restore its original open/scroll/expanded state. An interrupted tour must not leave `window.tarvxTourActive` stuck or lock the app.

If the tour cannot safely reveal a real panel without violating a guard, use interactive stage-owned fallback instead of bypassing protection or doing a background request. If an existing business handler is not isolatable safely, **report that constraint to Main Chat**, do not broaden unrelated app architecture.

## 8. Allowed files / tight implementation scope

Read the latest branch commit and relevant source before editing. Likely:
- `static/walkthrough_steps.js` — 9 step metadata, preview specs and target selection.
- `static/walkthrough.js` — tour-controlled reveal, gating, focused interaction controller, lifecycle and snapshots.
- `templates/_walkthrough.html` — tour-only interactive preview region, nested section navigation, semantic focus.
- `static/walkthrough.css` — overlay/spotlight/sidebar/card responsive layering, theme-aware active highlights.
- `tests/browser/walkthrough.cjs` — extensive meaningful tests for 9 interactive stages and five tools.
- `docs/walkthrough.md` — user-visible behavior and limitations.

Read other components as **references** for selectors/lifecycle: `templates/index.html`, `static/prompt_automation.js`, Tools drawer controls, workspace, Dropbox, fallback, voice, personalization, response regeneration, search, theme handling. Make a **tiny scoped integration change** in a directly related existing UI module only if necessary to safely reveal/restore a panel, and explain exactly why in report. Do not refactor business modules or broaden into those features. If real operation handler changes would be required, prefer tour-owned safe preview or stop and escalate.

**Off limits:** `walkthrough.py` API/status semantics, auth/CSRF, provider clients, memory/Dropbox/storage server routes, automation or model save engine, Dashboard/Settings implementations, all migrations, secret/config, other features. No new npm/Python/framework dependencies.

**Branch independence:** The separately developed Phase 4 and Phase 5 auth/dashboard/settings/help branches are not merged into the verified `main` baseline and are not part of this Work task. Do not cherry-pick, rebase, merge or copy unrelated branch implementations. Preserve existing tour Help/About launch contract for later integration.

## 9. Mandatory acceptance checklist — report every line

| ID | Acceptance criterion |
| --- | --- |
| V201 | Invitation and *exact nine* existing showcase stage titles/order/progress/Back/Next/Skip/Done remain intact |
| V202 | **Every** stage has at least one meaningful safe preview interaction; none is only an informational popup |
| V203 | Where safe/available, each stage opens or exposes its relevant **real feature panel** and highlights it; if unavailable, a working isolated preview appears |
| V204 | Unrelated app elements are tinted and inaccessible; current permitted exploration clearly distinguished and keyboard accessible |
| V205 | **Stage 3 opens actual right Tools drawer** with all five sections visibly discoverable and the user can enter/inspect each safely |
| V206 | Models & Fallback demo changes sample modes/order but never modifies real routing or calls provider |
| V207 | Quick Prompts demo, Auto Repeat simulated progress, Export synthetic preview and readable Keyboard Shortcuts work without sends/saves/downloads |
| V208 | Chat/Project Memory and Common/Project Dropbox demos permit meaningful selection/viewing without creating records, granting consent or loading private data |
| V209 | Response demo allows simulated version/regenerate/edit/delete confirmations, and Audio demo simulates voice/playback without real operations |
| V210 | Personalization demo lets user explore palette/tone/greeting examples without changing real theme or saved preferences |
| V211 | Default-deny guard blocks non-tour clicks, shortcut keys, submits, links, media, drag/drop, synthetic events and hidden underlying handlers |
| V212 | No non-walkthrough network calls or server/business mutations arise from any tour action, tested with interception/instrumentation |
| V213 | All per-stage demo state and any temporarily opened panels, tabs, scroll, focus, sidebar, draft and model choice restore on transitions and all exits |
| V214 | Skipped, completed, fresh and legacy tour-status accounts and manual replays retain previous backend semantics, with correct CSRF/auth/error recovery |
| V215 | 7 themes and desktop/mobile/short-height/zoom visuals and keyboard/touch are tested; highlight/card do not overlap essential active controls |
| V216 | Browser, Python and related regression tests pass or any NOT RUN items are reported honestly; screenshots truly rendered/inspected where available |

**Focused verification:**
1. Extend Playwright/browser `tests/browser/walkthrough.cjs` with a **newly registered empty-account fixture**, a pre-existing state fixture, and interactive step tests for each of nine steps and all five Tool panels. Verify actual drawer `hidden` state changes in Stage 3.
2. Instrument/intercept `fetch`, form submits, clicks on forbidden buttons, provider endpoints, export URLs, memory/Dropbox routes, native file input and permission hooks: assert only expected walkthrough status calls happen during all demo clicks and transitions. Include adversarial keyboard/synthetic activation tests, not simply count no sends.
3. Verify snapshot cleanup when switching forward/back rapidly, Skip→Cancel, Skip→Confirm, Done, Escape, focus restoration, resize and changing current theme. Check user pre-opened states remain unchanged. Verify no leaked event blocker after close.
4. Preserve/run `tests/test_walkthrough.py` or repository's focused Python walkthrough/status/security tests; adjacent browser suites for Tools/automation/keyboard/project/voice only as directly appropriate.
5. Capture and inspect actual rendered screenshots: 9 representative stages at desktop, Stage 3 expanded five Tools panels, stage 4–6 demos, mobile (320/390px), light and TARVX Stealth, short height / zoom. **If no browser runtime or screenshots, mark visual verification NOT RUN.** CSS code review ≠ visual verification; mocked tests ≠ real Supabase/Groq integration.
6. Identify any preview interactions that had to be implemented as **safe simulation** rather than directly enabling the real UI. Don't claim all genuine business actions worked. Verify the final diff contains no unrelated edits.

## 10. GitHub permission once user gives Work prompt

Preparation of this Markdown handoff is **not** implementation. When the user pastes the separate Work message, Work is expressly authorized to:
1. Read this entire handoff and inspect the **existing `feature/phase5_walkthrough_redesign` HEAD** and latest relevant files.
2. Implement the *complete approved interactive Feature 39 V2 follow-up* on that branch, restricted to tour files, tests and directly related docs, with only necessary scoped view-only integration adjustments as described.
3. Run checks, inspect the diff, commit **exactly `make phase 5 guided tour interactive`**, then push **only `feature/phase5_walkthrough_redesign`**.
4. Return branch and full implementation SHA/link, changed files, **V201–V216** statuses with evidence, tests/visual checks executed or not run, five-Tool preview results, any safety risks and remaining local verification. **STOP**.

**NOT authorized:** create/delete branches; modify, push or merge `main`; merge/rebase/cherry-pick other phase branches; force-push; execute migrations; modify DB data/schema or secrets; implement other user features; rewrite backend auth/ownership/providers; remove protections for a shortcut; or auto-approve/merge. The user and Main Chat will review and perform real-browser acceptance before integration.
