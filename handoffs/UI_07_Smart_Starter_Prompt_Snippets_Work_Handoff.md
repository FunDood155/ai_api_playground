# TARVX — UI_07 / Feature 4A: Smart Starter Prompt Snippets

**Status:** APPROVED HANDOFF for one focused improvement; implementation only when the user sends the accompanying Work prompt.
**Repository:** FunDood155/ai_api_playground
**Existing authorized branch:** feature/ui_fine_tuning
**Starting inspected HEAD:** 87e46887711f18a0424bc57b7dfec060c5133a23 (polish compact project deletion dialog)
**Implementation commit message:** add smart starter prompt snippets
**Feature scope:** Phase 1, checklist Feature 4A — reusable snippets for the four existing New Chat starter cards. 4B main chat visual polish is explicitly postponed pending user screenshots.

## 1. User goal and baseline

The four existing New Chat starter cards (Explain a topic, Help me code, Compare options, Create a plan) are already visually refined but currently insert narrow, fixed example prompts. The user wants the same familiar cards to insert reusable *editable snippets* with meaningful placeholders. For instance, Compare options should contain slots for two options. When the user supplies both, the selected AI model should compare them immediately, without wasting a turn asking which two options. If a required slot remains unspecified, the inserted prompt should ask the AI to request only missing details instead of inventing subjects. This behavior is encouraged by prompt wording, not guaranteed for every upstream model.

Existing behavior must stay: cards are visible only in the New Chat empty state, clicking fills the existing composer without sending or creating a conversation, a user-written draft is protected by the existing accessible Replace draft? confirmation, and the composer/editor continues to use its normal input event, selection, persistence, Send and scroll logic.

## 2. Verified code to inspect before implementation

- templates/index.html, empty-state starter-prompts section around lines 627–645: four buttons with data-starter-prompt attributes, labels, SVG icons and short subtitles.
- static/onboarding_help.js, starter click handler: existing exact-template Set, Replace draft? confirmation, guard against stale changes, programmatic input event and focus. Preserve and adapt for snippets.
- static/style.css, existing starter-card layout around 2420 and 2762: preserve card geometry and theming, do not redesign these.
- tests/browser/new_chat.cjs: existing extensive starter tests around the scenario “four exact starter prompts fill and preserve drafts without sending”, plus dependent test that expects the old API-explanation prompt in a synthetic network recovery case. Keep test coverage consistent with new snippet text.
- Existing chat composer input logic in static/chat_page.js; do not edit it unless a concrete, narrow compatibility issue is discovered and justified.
- Existing per-chat draft preservation, keyboard shortcut, prompt assistance and voice-input behavior must not be disturbed.
Recheck latest branch HEAD and current file content before editing. The file/line references above were inspected at the starting SHA and can shift.

## 3. Exact four starter snippets and expected semantics (Acceptance A)

Keep all four card names/icons/overall 2-column desktop and 1-column narrow mobile presentation. Replace ONLY the inserted prompt text with four short, generic templates. Suggested canonical wording below; minor copy edits are allowed only if their key behavior is unchanged.

A1 — Explain a topic
> Explain [topic] in clear, simple terms, step by step, with an everyday example. [topic] is an editable placeholder, not a real topic. If the topic is missing, ask which topic I mean; otherwise explain it directly.

A2 — Help me code
> Help me [write/debug/explain] code in [language or framework] for [task, code, or error]. The bracketed parts are editable placeholders, not answers. If essential details are missing, ask only for the missing information, especially the code and error message when debugging. Otherwise help immediately with a useful solution.

A3 — Compare options
> Compare [option A] and [option B] on their features, strengths, weaknesses, trade-offs and best use cases. Recommend which is better depending on needs. These bracketed options are placeholders, not actual choices. If one or both options are missing, ask only for them; if both are filled, compare them immediately without asking their names again.

A4 — Create a plan
> Create a practical [duration] plan to learn or achieve [topic or goal], with milestones, manageable steps and a realistic schedule. The bracketed parts are placeholders. If the duration or goal is missing, ask only for what is missing; otherwise give the plan directly.

Important: Do not use a fixed example such as APIs, Python debugging or four weeks as the default value. Real user input must replace bracketed slots; do not treat literal placeholder labels as real options. When all necessary slots are filled, the model should receive a prompt that can produce a useful first response. Do not add a new model API call or server-side “fill in slots” generator. Do not silently fill missing details with guesses.

## 4. Snippet insertion and editing UX (Acceptance B)

- Clicking a starter card inserts the entire selected snippet into #prompt-input in the New Chat view, not a chat message. No automatic send, model request, conversation creation or page navigation.
- Focus the composer and select the FIRST bracketed placeholder (from opening '[' to closing ']') using the native textarea selection so typing replaces the selected slot. Keep remaining brackets editable through ordinary cursor/touch selection. If selection is unsupported, text remains fully editable and focused; never block insertion.
- The new text must dispatch the same input event so the existing Send enable/disable rules, textarea autosize and unsent draft persistence remain synchronized.
- Do NOT override Tab, Enter, Shift+Enter, global shortcuts, clipboard actions or native selection in an attempt to create a custom snippet editor. No modal/form, badge, tooltips, extra composer row or complex visual markup for slots.
- Avoid accidental deletion of partially filled text. A partially edited template counts as a user-authored draft, not an untouched exact example.

## 5. Existing-draft protection (Acceptance C)

- A blank composer: insert immediately without confirmation.
- Switching between untouched exact inserted snippets: continue existing behavior, without asking unnecessary confirmation.
- If the user has edited a snippet, added text, or entered any independent draft, selecting another card must show the existing Replace draft? confirmation. Cancel leaves ALL draft bytes unchanged.
- If the draft changes while confirmation is open, do not overwrite that newer draft after confirmation closes. Preserve existing stale-change check.
- Clicking a card twice must not duplicate, append or send its prompt. When the same unmodified snippet is selected again, keep it intact; still focus the input and select its first placeholder as appropriate.
- Preserve current conversation draft isolation and reload/navigation persistence for unsent text. Do not introduce separate localStorage/sessionStorage keys or manually rewrite draft storage.

## 6. Prompt behavior and explicit limits (Acceptance D)

- The snippet text must itself instruct the AI to ask concise follow-up questions ONLY for genuinely missing essential placeholders. Example: a comparison with both specific choices filled should yield a comparison; with [option B] still unfilled it should ask which other option.
- No AI request is sent when a user merely clicks a card or edits the template. The normal Send action remains the only API submission.
- Do not add local validation that prevents Send for still-unfilled placeholders. This is a guided prompt experience, not a form: sending an unfinished snippet is allowed so the AI can ask for details.
- Do not claim a deterministic guarantee across Gemini/Groq/OpenRouter models. Validate copy quality with representative filled and unfilled example inputs; any live-model response testing is user-controlled later.

## 7. Preserve UI and other features (Acceptance E)

- Keep the existing cards' four titles, icons, visual density, spacing and responsive layout; no broad card redesign.
- Preserve the New Chat welcome heading, positioning, centered composer, chat message layout, sticky/scroll behavior, seven themes, model selection, fallback, Make Good Prompt, suggestions, voice-input V2, Read Aloud, Help/About and keyboard shortcuts.
- Never change authentication, CSRF, authorization, server/database logic, providers, prompt submission or persistence endpoints, .env, Supabase, SQL or Storage.
- No new dependencies, frameworks or architectural refactors. No unrelated Feature 4B cosmetic work.

## 8. Tests and verification (Acceptance F)

Update the existing tests/browser/new_chat.cjs expectations carefully; some tests currently hardcode the old “Explain how APIs work ...” prompt, including the synthetic network/recovery scenario. Existing tests for keyboard, draft replacement, card accessibility and theme/mobile fit must remain meaningful.

Add or adapt focused browser assertions to verify:
1. Exactly four cards keep names/icons, fill the right distinct snippet, do not send or create a conversation, and focus #prompt-input.
2. The FIRST [placeholder] is selected and typing replaces it; subsequent fields remain available for editing.
3. All four templates contain general-purpose user-replaceable fields and conditional ask-only-if-missing guidance. Filled and partially unfilled comparison snippets have the intended text.
4. Re-click exact template vs switch to another exact template; after any manual edit, the replacement confirmation appears. Cancel preserves draft, confirm replaces, and late confirmation cannot overwrite newer text.
5. Input event updates Send and autosizing/draft-save behavior; no double-submit, no stale text loss after reload/switch.
6. Tab/Shift+Enter/Enter, long snippets, 320px/390px layouts, all seven themes and Help/About dialog behavior retain their existing semantics.
7. The previous synthetic network/error/new-chat regression tests use the new example text without weakening recovery assertions.

Suggested command if browser runtime exists: node tests/browser/new_chat.cjs. Run any directly related keyboard/prompt-assistance test as feasible. JS syntax check for changed JS if Node is present. If browser or runtime unavailable report NOT RUN, never PASS from source review alone. Mocked browser tests do not verify model reasoning or real provider replies; those require user local tests later.

## 9. Authorized files and GitHub actions

Minimal expected files:
- templates/index.html — data-starter-prompt values only (small card subtitle edits only if needed).
- static/onboarding_help.js — minimal native first-placeholder selection and existing protection.
- tests/browser/new_chat.cjs — update hardcoded text and add regression assertions.
- Optional narrow documentation update only if an existing relevant doc is present; avoid unnecessary files. static/style.css and static/chat_page.js are normally OUT OF SCOPE for this change, as layout/persistence are to remain unchanged. If a surprising defect genuinely requires them, stop and report for approval rather than widening scope.

Upon user sending the accompanying Work implementation prompt, Work MAY inspect current HEAD, edit only the authorized files, run available tests, commit with exact message **add smart starter prompt snippets**, and push ONLY to feature/ui_fine_tuning. No new branches, no branch deletion, no merges, no main writes, no force push, no unrelated changes or destructive actions. GitHub document upload is not permission for implementation before the user sends Work the prompt.

## 10. Work completion report

Report starting HEAD and final commit SHA; exact modified paths and why; status of acceptance A–F; actual commands/tests and their results, plus NOT RUN when tooling is unavailable; what remains to verify locally (selection, draft protection, filled vs unfilled model prompts); and confirmation that push targeted only feature/ui_fine_tuning.

Stop after this one change. Feature 4B chat/composer visual polish remains explicitly deferred until the user supplies screenshots and gives separate approval.
