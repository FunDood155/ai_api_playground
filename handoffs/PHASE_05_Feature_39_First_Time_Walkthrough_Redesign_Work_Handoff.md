# TARVX — Phase 5, Feature 39: First-Time Walkthrough / Discover TARVX — Work Handoff

**Priority:** P1 — user-defined first-impression experience.
**Status:** User explicitly approved **creation of this handoff**. Implementation begins only when the user submits the accompanying Work prompt.
**Repository:** `FunDood155/ai_api_playground`
**Verified base branch/commit:** `main` at `41be4079959e7b2a5efe0d0d74633129e355bf9d` (`merge phase 3 dropbox attachment`; verified on 20 Nov 2026).
**Dedicated feature branch:** `feature/phase5_walkthrough_redesign` — contains this document; Work must use this exact existing branch.
**Exact implementation commit message:** `redesign phase 5 guided walkthrough`
**Delivery:** One dedicated Feature 39 implementation, focused tests, one authorized commit and push on the feature branch. Stop and report. No merge.

## 1. Product intent and approved direction

This is **not** a basic tutorial explaining where "New Chat" or "Send" is. TARVX aims at users who want high-output, configurable, automation-oriented AI workflows, including intermediate and advanced users. First impressions should highlight TARVX's **distinctive features and what makes the product worth exploring**, with only minimal orientation to common chat controls.

The user explicitly loved and approved the **nine-stage product-showcase concept**, a combination of *safe spotlights around real controls* and *compact illustrative previews where the feature requires existing content*. Keep this design, stage order and feature focus. This is **Priority 1** and must be a **standalone Work task** rather than bundled with Features 36–38 or other Phase 5 items.

Success means a first-time user thinks "this isn't just another AI chatbot; TARVX can help me work smarter" while remaining fully in control. Avoid marketing claims not grounded in actual features. The tour should be polished and discoverable but **never require the user to perform a real AI request, set up a project, configure credentials, send a prompt or grant permission**.

### Approved nine showcases — exact stage sequence

1. **Your AI, Your Rules** — multiple eligible text models/providers, select a model, global Models & Fallback controls, personal API keys (account menu).
2. **Turn Ideas Into Better Prompts** — Improve Prompt, suggestions and undo/edit draft; explain auxiliary requests can consume quota, but tour never sends one.
3. **Let TARVX Handle Repetition** — Quick Prompts and browser-managed Auto Repeat, with an explicit-start/stop focus.
4. **Give Conversations Memory** — Chat Memory, Project Memory, project organization and correct scoped boundaries.
5. **Work With Your Files** — Common/Project Dropbox, explicit user selection and fresh one-send consent; not automatic broad file access.
6. **Stay in Control of Responses** — copy, regenerate, response versions, edit/delete sent prompts and retained history/record protections.
7. **Navigate Without Losing Context** — conversation search including result jump/highlight, prompt navigation, preserved drafts and keyboard shortcuts.
8. **Speak, Listen, Continue** — Voice Input (60-second capture → editable draft, never auto-send) and Read Aloud where eligible.
9. **Make TARVX Yours** — themes, response tone, welcome messages, Dashboard → Profile and Settings; accurately distinguish live vs pending interfaces.

Do **not** add a dedicated stage for obvious New Chat or typing into the composer. Support and feedback can be briefly included on the last card or Done/closing message; no tenth stage. Titles above are user-approved and should appear in the tour unless tiny wording adjustment is necessary for responsive fit. Navigation derives from **9** stages.

## 2. The approved first-time invitation

Keep existing new-account invitation eligibility and server state lifecycle, but change the visual copy and emphasis.

**Approved invitation content direction:**
- Logo/brand: **Welcome to TARVX**
- Headline: **Make AI work your way.**
- Short explanation: **Discover smarter prompting, automation, memory, flexible AI models and more—all in one workspace.**
- Reassurance: **Take a quick look at what makes TARVX different. You can skip anytime and revisit the tour later.**
- Primary call to action: **Explore TARVX** (starts the same explicit `start` transition before stages).
- Secondary: **Skip for now** (opens the **existing explicit confirmation**, never silently skips).

Keep invite compact, centered, visually aligned with TARVX (subtle accent/progress style, no giant images or loud animations), mobile-safe and accessible. Avoid overpromising tour duration or suggesting a prerequisite such as creating a conversation.

## 3. Stage/card visuals and interaction model

### Tour card and navigation

- Refine the existing spotlight and guidance card into a premium **Discover TARVX** experience: compact top label, `03 / 09`-style stage counter, unobtrusive 9-part progress indicator, strong feature title, concise 1–3 sentence description, and a small illustrated workflow preview ONLY when necessary.
- Stable controls **Back**, **Next / Done**, **Skip tour**. Skip must still open existing confirmation with **Cancel** / **Proceed with Skip**; Escape must not accidentally skip. Keep progress truthful after Back or from manual relaunch.
- The progress bar's fill reflects steps already reached/current step; update accessibly without relying on color alone. Avoid animated progress that misleads on failed save.
- Preserve real target spotlight when feasible, but avoid covering the control with the card. Small callout and restrained outline/glow are sufficient. Position beside/below/above subject as available, clamp to viewport, keep the title and navigation accessible for 320/390px and short heights; prefer internal scroll of text when needed. Follow reduced-motion preferences; don't add distracting float/slide animations.
- Preserve all **seven** existing theme variables and correct accent contrast, light theme included. No new UI library, giant image asset, custom font or heavy framework.
- Static preview content should be **truthful and clearly illustrative** (e.g., mini diagram "Prompt → Better draft → Undo", "Chat Memory ↔ project", "Choose file → Review consent → One send", "AI reply ↔ versions"); do not fabricate personal account statistics, real generated text, messages, files or responses. Prefer small native HTML/CSS preview components instead of images; they require **no interactive network behavior**.

### Two safe showcase types

**Type A — actual interface spotlight.** Use when a relevant stable control is present/visible and safe to inspect without side effects. Potential controls already in `main` include `#model-selector`, `#tools-toggle`, `#improve-prompt`, `#account-trigger`, `#conversation-search`, `#voice-start` and Memory/Projects UI. An inactive/disabled control can still be *highlighted for explanation*, but do not claim users can run it in the empty-account fixture.

**Type B — preview inside card.** Use when a feature needs a saved chat/AI reply, project, file, configured API key, activation or permission. Common examples: regeneration/edit versions, memory and Dropbox attachments, Read Aloud and automation. Show a small **read-only explanation** and indicate the relevant real entry point. Do not create demonstration records or fake successful results.

Use either type within each of the 9 stages as appropriate; one safe spotlight anchor may represent a group. If the target does not exist or is hidden (especially across viewport sizes), render a **clean centered card with appropriate preview text**, not the current "This control isn't visible" dead-end. Missing-target fallback must retain Back/Next/Skip and safe cleanup. **Do not automatically expand/activate nested modal settings, auto-start Auto Repeat, open microphone permission, submit tools forms, alter account preferences or navigate** merely to make a demonstration appear. If an optional read-only look inside a UI control is feasible, it must be explicitly reversible and guarded.

## 4. Walkthrough-only UX details and grounded contents

**Stage 1 — model control**: Spotlight model selector or Tools entry; give a concise distinction between model selection and account-wide fallback. Mention personal API keys through account settings as *user-configured* and optional; never show real keys or attempt provider requests.

**Stage 2 — improve a draft**: Spotlight composer assistance controls where present; if no draft means disabled, use a small preview rather than inserting a sample draft. Explicitly warn Improve Prompt starts a real model operation only when user later chooses it *outside the tour*. Preserve any pre-existing unsent draft, history and Undo state.

**Stage 3 — productivity**: Spotlight Tools entry with a read-only callout; explain Quick Prompts and Auto Repeat. Auto Repeat remains browser/session-managed and starts only by deliberate action; no automation is activated in the tour. Do not imply it continues server-side when the tab is closed.

**Stage 4 — scoped memory**: Anchor sidebar Projects or Memory entry, explain Chat Memory vs Project Memory. If user has no projects, display preview rather than creating one. Do not imply all chats share memory automatically. Preserve all existing project assignment/ownership safeguards.

**Stage 5 — user-controlled files**: Explain Common/Project Dropbox and file-to-next-send consent, including that Dropbox is not auto-attached; no upload/download/selection, fake file record, consent token, retrieval or account-side effect. Avoid implying every model/provider supports all attachment paths.

**Stage 6 — message controls**: On new empty chat, demonstrate via mini read-only preview: Regenerate → switch version, edit sent prompts, copy, delete with safeguards. Never inject fabricated AI replies into actual conversation DOM or trigger regeneration; no provider or backend call.

**Stage 7 — navigation & drafts**: Safe spotlight around conversation search or sidebar when visible, otherwise preview. Explain search jump/highlight, navigation and drafts. Actual browser-tab draft preservation is scoped and not cross-device sync. Mention the full keyboard guide entry under Tools (and `Alt + /` when available); do not duplicate the entire shortcut table.

**Stage 8 — audio**: Highlight microphone without activating recording, show voice-recording 60-second max and "transcribes to editable draft" semantics. Read Aloud is an eligible existing response action, so in an empty chat preview only. On `main`, prior Read Aloud max is **1,200** while the unmerged Phase 4 branch proposes **3,000**; tour copy should **avoid fixed TTS character counts**, using "for eligible replies" instead. No permission prompt, audio, API call or playback during the tour.

**Stage 9 — user preferences**: Spotlight account Settings/Dashboard entry or show a tasteful theme/personality preview; never change theme/tone/greetings. On current `main`, Dashboard/Profile owns theme, response tone and welcome management, while Settings has Voice Input; separate unmerged Feature 35 will add three compact Settings sections. Thus tour copy must **not claim the new Settings tabs are already live on this branch**. Prefer copy like "Personalize themes, responses, and greetings in Dashboard → Profile; explore Settings for controls available in your version." Stage remains conceptually accurate after integration. May mention Feedback & Support in one short sentence on the final stage.

### Content character and accuracy

- Each card should spotlight **one benefit** with **one concise example** and **one short safety/capability note** where material. Avoid technical code jargon, long backup counts, database terminology, unsupported provider promises and broad claims that every feature works in every account without setup.
- This is a discovery tour for mid/expert users, but remain understandable on first use. No "Click New Chat to create a chat" or giant documentation prose.
- All explanations must match source code on the target branch and accurately describe unavailable/conditional features. User-approved custom workflows should remain visible as read-only previews when they're built but not yet populated with content; don't present *unimplemented* controls as active UI.
- At the end of stage 9, **Done** completes through the existing server state transition and returns to normal chat. Optional tiny closing sentence is fine, but **no new tenth stage**.

## 5. Preserve authoritative account lifecycle and zero-side-effect guarantees

Existing code architecture:
- `static/walkthrough_steps.js`: currently seven editable step objects; nav count derives from that array.
- `static/walkthrough.js`: existing invite, confirmation, nonmodal spotlight, overlay, focus/access guards, temporary safe inspect, cleanup, positioning and server save/restore.
- `templates/_walkthrough.html` and `static/walkthrough.css`: current dialog/card/spotlight.
- `walkthrough.py`: signed-in account-owned `GET/POST /walkthrough`, with `pending` / `started` / `skipped` / `completed`, conditional update/CSRF guards, no-store and unknown-outcome caution.
- `migrations/20261113180926_first_time_walkthrough.sql`: historical manual migration. **Never apply or edit it here**; its presence in Git does not prove it was applied.

**Do not change backend tour lifecycle/schema**:
- New eligible account may be invited on a suitable empty chat; any user may Skip with confirmation. `Start` persists `started` before steps. Existing skipped/completed/legacy `NULL` records are never reset or backfilled.
- Manual relaunch from Help & About and Dashboard Profile stays available; it does not overwrite completion/skipped status, and it does not duplicate an invitation. Help/About launch still correctly moves from existing chat as current behavior demands.
- If the database/migration is unavailable, automatically prompting must safely degrade, while eligible manual exploration can remain available with honest notification; never silently execute migration. Do not automatically retry uncertain start/skip/complete writes or claim "saved" after ambiguous outcomes.
- Preserve session auth, CSRF, ownership, concurrent-tab conditional status updates, busy-chat guards, pending generation/recovery blocking, correct focus and tab-trap behavior and Escape/Skip confirmation. No browser-only shadow "tour completed" flag.
- Existing unsent drafts, model/backup selections, sidebar open/scroll, search state, workspace state, account menu, active modal and keyboard shortcut behavior must be **exactly restored** on leaving a step, exiting, navigation, tab hide or cancel. Avoid mutating real project/Dropbox/memory/personalization storage.
- **Hard stop on side effects:** During any stage/invitation/skip confirmation, **zero** chat/provider/submission/automation POSTs, no file uploads/downloads, no microphone permission or recording, no speech generation, no project/memory writes, no prompt sends, no theme/tone/welcome changes, no logout/navigation, no real deletion, no background paid requests. Only the existing explicitly authorized walkthrough status POSTs (`start`, `skip`, `complete`) may occur. Read-only status GET permitted.
- The existing capture-phase guards prevent accidental actions outside spotlight; retain and adapt for new preview content. Don't make a "tour only" control that actually triggers real feature handlers behind the scenes. All illustrative controls must be inert/nonfunctional except Back/Next/Skip and optional read-only panel navigation. Avoid saving an example draft into actual compose state.

## 6. Technical implementation boundaries & integration

**Preferred:** Retain current pure JS/Jinja/CSS stack. Refactor tour internals only as necessary to support nine showcase objects, small per-step preview content and meaningful target fallback. Separate step content from engine where possible; preserve existing public IDs/launchers. No new package/toolchain/DB API/UI framework.

Likely touched paths:
- `static/walkthrough_steps.js` — replace 7 generic steps with approved 9 descriptors, targets and preview/safe behavior metadata.
- `static/walkthrough.js` — scoped renderer, positioning and access-policy updates for new showcase structure; preserve lifecycle/save/guard code.
- `templates/_walkthrough.html` — minimal semantic card header, counter/progress, safe preview area, navigation composition if necessary.
- `static/walkthrough.css` — premium compact theme-aware styling and mobile/short-height behavior; preferably no alterations to global chat CSS.
- `tests/browser/walkthrough.cjs`, `tests/test_walkthrough.py` as appropriate for step count, fallback, responsive, focus/access guards, lifecycle; related docs `docs/walkthrough.md`.
- A tiny related adjustment to `static/onboarding_help.js` or Help launch wiring is allowed **only** if required to preserve the launcher contract, and should be called out. No generic account/help redesign.

**Off limits:** `walkthrough.py` status semantics, manual migration SQL, AI provider clients, model fallback server, automation engine, chat sends/regeneration, project and Dropbox server routes, user-profile/settings backend, theme maps, unrelated page CSS/JS, auth routes, billing/usage logic.

**Branch integration:** At verified preflight `main` is `41be4079959e7b2a5efe0d0d74633129e355bf9d`; Phase 4 `feature/phase4_audio_productivity` and Phase 5 Feature 32/33/35/36–38 changes are on **separate, unmerged branches**. This tour starts from stable `main`; **do not merge, rebase, cherry-pick or copy unmerged branch implementations**. The approved tour must work against actual current controls, and be resilient when other features later integrate. If dependency conflict prevents safe implementation, report it instead of broadening scope. If a small harmless Help wording mismatch arises, report it; don't undo concurrent Feature 38 work.

## 7. Acceptance criteria — verify EACH, not just feature presence

| ID | Required behavior |
| --- | --- |
| D01 | First-time invite reads like **Discover TARVX**, strong headline + explicit Explore TARVX / Skip for now, compact and readable |
| D02 | Exactly **9** stages, user-approved order/titles and meaningful custom-feature demonstrations; no dedicated basic New Chat/Send step |
| D03 | Each stage has truthful, concise product benefit + discoverable UI destination; current account-with-no-data sees a useful tour |
| D04 | Real controls are spotlighted when safe; otherwise a clean read-only illustrative preview appears, with no "control isn't visible" dead end |
| D05 | Card has clear 01/09-style count and compact progress, coherent Back/Next/Done/Skip, layout polished in all seven themes |
| D06 | 320px/390px/desktop and short-height / 200% zoom stay usable; no clipped navigation, overflow, overlay leaks, focus loss or distracting motion |
| D07 | First-login invitation start/skip flows and existing statuses remain authoritative; legacy/exempt accounts and concurrent tabs unchanged |
| D08 | Manual relaunch from Help/About and Dashboard works without changing skipped/completed history; no duplicate auto-invite |
| D09 | Escape, Skip → Cancel/Confirm and outside click protections work from invite, every stage, and confirmation |
| D10 | Traversing, reversing and exiting all 9 steps restores draft, search, sidebar, menu, model/backup/workspace state and focus |
| D11 | Zero unauthorized operations: no model calls, prompts, Auto Repeat, voice capture, TTS, file/memory/project writes, changes to settings or real navigation |
| D12 | Unavailable/disabled UI and missing-schema/migration cases show truthful, graceful fallback and no false completion claim |
| D13 | No false claim that unmerged Phase 4 (3,000-char Read Aloud / mic timer / shortcuts) or Feature 35 Settings is already live |
| D14 | Relevant Python/browser regression tests and visual screenshots are supplied or explicitly marked NOT RUN; no changes to unrelated phase behavior |

## 8. Required checks and completion report

1. Read target branch/HEAD and current relevant files; map the nine stages to actual selectors, safe spotlight vs preview and expected compact text. Stop if branch has drifted materially.
2. Add/update **focused browser assertions** in `tests/browser/walkthrough.cjs` for nine stages, correct progress/Back/Next/Skip, read-only preview, absent targets, empty saved account, disabled controls, zero non-tour POSTs, responsive short/mobile geometry, seven themes, keyboard and restoration after every exit path.
3. Preserve existing **Python** `tests/test_walkthrough.py` auth, CSRF, concurrency/status and legacy-account coverage; run targeted suite and `python tools/run_tests.py` when available. Run relevant `node tests/browser/walkthrough.cjs` plus minimal adjacent suites as useful (new-chat, keyboard shortcuts, prompt assistance, automation, workspace).
4. Capture and inspect rendered desktop, mobile and short-height screenshots **when environment supports it**: invitation, confirmation, Stage 1, Stage 3, Stage 5 (preview), Stage 6 (preview) and Stage 9; ensure no card hides controls or navigation. CSS-only inspection does **not** count as rendered visual verification. If runtime lacks Chromium/Playwright, mark **NOT RUN** and require user local testing.
5. Manually check that lifecycle persists only existing tour status transitions, never creates demo chat/provider operations; no genuine Gemini/Groq/Supabase calls or real secrets used in tests.
6. Record **D01–D14: PASS / FAIL / NOT RUN** with evidence; mention pending-branch copy/selector caveats and any real local-browser tests still necessary.

## 9. GitHub permissions after the Work prompt

**Authorized, only after the user sends the matching short Work message:**
1. Read full document and inspect latest target branch.
2. Implement **Feature 39 only** on **existing** `feature/phase5_walkthrough_redesign` branch within the above allowed file scope.
3. Run relevant tests and honest visual checks; review diff.
4. **Commit exactly `redesign phase 5 guided walkthrough`**, then **push only `feature/phase5_walkthrough_redesign`**.
5. Return full implementation commit SHA/link, changed file list, D01–D14 outcomes, test counts/results/not run, screenshot evidence, caveats, and concise local verification steps. **STOP**.

**NOT authorized:** touching/merging/pushing `main`; creating/deleting branches; force-push/rewrite; merging unrelated Phase 4/5 branches; executing database migrations or modifying schema/production data; changing backend auth, provider, quota, automation, memory/Dropbox security or tool behavior; introducing dependencies or unrelated UI redesigns. Handoff preparation commit is not implementation. Main Chat reviews; the user controls real local acceptance and any later merge.
