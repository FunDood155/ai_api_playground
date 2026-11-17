# AI API Playground documentation

| Document | How to use it |
| --- | --- |
| [Testing infrastructure](testing-infrastructure.md) | Current offline and browser test instructions, final local acceptance, and historical Phase 4 evidence. Includes the model/fallback checks from the retired test plan. |
| [Voice Input](voice-input.md) | Explicit Whisper recording, safe draft insertion, upload/privacy limits and local acceptance. |
| [Read Aloud](read-aloud.md) | User-triggered Orpheus speech, owned selections, chunk limits, playback and local acceptance. |
| [Memory & Projects](memory-projects.md) | Dedicated default-Off workspaces, memory scopes, private Dropboxes, one-send consent and review-only activation. |
| [User-managed API keys](user-api-keys.md) | Encrypted personal keys, provider modes, unified priority, audio safeguards and review-only activation. |
| [Custom model fallback](model-fallback.md) | Eligible priority-based Automatic and explicit Custom backups across nine models, privacy and safe stopping. |
| [OpenRouter free models](openrouter-models.md) | Three allowlisted free text endpoints, optional configuration, privacy and local acceptance. |
| [Groq provider](groq-provider.md) | Three Groq text models, production/preview boundaries, optional configuration and local acceptance. |
| [Prompt assistance](prompt-assistance.md) | Gemini draft rewriting, safe Undo, six static suggestions and verification limits. |
| [Feedback & Support](feedback-support.md) | Private reports, feedback/reviews, diagnostic consent, rate limits and manual activation. |
| [Prompt automation](prompt-automation.md) | Right Tools, conversation Quick Prompts, browser Auto Repeat and manual migration. |
| [User prompt navigation](user-prompt-navigation.md) | Previous/Next prompt controls, viewport tracking, responsive suspension and verification limits. |
| [First-time guided tour](walkthrough.md) | Account eligibility, manual relaunch, migration activation and local acceptance. |
| [Welcome messages and tones](welcome-tones.md) | Account personalization, manual migration, verification and local acceptance. |
| [Account themes](app-themes.md) | Current theme behavior and local checks; historical test results are labeled. |
| [Automatic chat titles](ai-chat-titles.md) | Current naming behavior and its limits, earlier experiments, and live checks still needed. |
| [Development terminal output](terminal-logging.md) | Current developer logging and privacy behavior. |
| [Reliability and recovery](reliability-error-recovery.md) | Historical Phase 3 evidence and recovery safeguards; use the testing guide for current acceptance. |
| [Security review](security-review.md) | Dated findings, fixes and verification history. |
| [Database hardening proposal](database-security-proposal.md) | Stage 6 preparation and rollout gates. Review only; the proposed migration was not applied in this work. |
| [Database concurrency verification](database-concurrency-verification.md) | Historical test blocker, independent-session test protocol, and missing rollout evidence. |
| [October 30 dependency audit](archive/dependency-audit-2026-10-30.json) | Historical snapshot with 39 advisory records and Pillow 12.3.0. Current requirements pin Pillow 13.0.0; this snapshot is not a fresh audit. |

## Manual database scripts

The application does not run migrations. The repository does not establish
whether the first three scripts have been applied to any specific database.

| Script | Purpose and status |
| --- | --- |
| [Conversation model](../migrations/20261019_add_conversation_model.sql) | Adds the stored preferred model. Applied status unverified. |
| [Fallback tracking](../migrations/20261019_model_fallback_tracking.sql) | Adds fallback preferences, message model metadata and the additive `complete_ai_prompt_with_model` RPC. Applied status unverified. |
| [Dashboard profile](../migrations/20261020_dashboard_profile.sql) | Adds profile preferences, theme and account creation time fields. Applied status unverified. |
| [Owner-checked completion](../migrations/20261030180938_prepare_owner_checked_completion.sql) | **Review only / not applied.** Prepares v2 completion and tightens database privileges behind preflight gates. Runtime role, independent-session verification and rollout approval are still required. |
| [Guided tour state](../migrations/20261113180926_first_time_walkthrough.sql) | Additive status field. **Not applied by Work.** Historical accounts remain exempt. |
| [Feedback & Support](../migrations/20261114181413_feedback_support.sql) | Private submissions and atomic rate-limit/duplicate guard. **Not executed by Work; backend role verification required.** |
| [Tools configuration](../migrations/20261114103140_user_prompt_automation.sql) | Additive per-conversation configuration. **Not executed by Work.** |
| [Welcome and tone preferences](../migrations/20261113174650_welcome_tones.sql) | Additive account preferences. **Not applied by Work.** |

Memory & Projects uses the [workspace migration](../migrations/20261115165135_memory_projects.sql). **Applied under separate user authorization** as `20261115184419_memory_projects`; do not reapply. The UI enhancement changes no SQL or live resources. Private bucket setup and activation remain separately controlled; see its guide.

## UI_08 message presentation

User prompts are borderless, right-aligned groups in all seven themes. Copy/Edit/Delete
stay beneath the text in normal flow. The AI row uses icon-only Copy, Regenerate
Response, Save response to… and Read Aloud controls with native tooltips and accessible
names. Disabled regeneration reasons remain available; response versions stay textual
beneath the icon row, and speech Pause/Stop/status controls are unchanged. The existing
sticky toolbar has an opaque theme surface and bounded top-gap coverage.

MODEL_01 routing, consent, persistence, Markdown rendering and backend behavior are
unchanged. Local verification: run `node tests/browser/message_appearance.cjs` plus
`regeneration.cjs`, `workspaces.cjs`, `read_aloud.cjs`, `new_chat.cjs` and
`user_prompt_navigation.cjs` under `tests/browser/`. The focused appearance suite covers
seven themes at 320/390/1366/1648px, saved/new prompts, icon geometry, labels, Save,
Copy, version controls, disabled reasons and scrolling. Browser/visual approval is
pending whenever Chromium cannot launch; source/syntax checks do not establish it.
