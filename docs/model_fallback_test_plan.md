# Model fallback and per-message model tracking — local review

Status: feature branch implementation; local Flask, Supabase and Gemini testing required.
Scope: First six model enhancements only. No usage dashboard.

## 1. Apply database migration manually

Review and execute the contents of:

    migrations/20261019_model_fallback_tracking.sql

in the Supabase SQL Editor for the "ai api playground" project.

It adds columns on conversations and messages, and adds a new RPC named
complete_ai_prompt_with_model. It does NOT replace the old complete_ai_prompt
function or delete any data. Earlier AI replies have no model attribution.
The feature branch requires this migration before loading an existing chat.

## 2. Offline tests (no API calls)

    python -m py_compile app.py model_fallback.py
    python -m unittest discover -s tests -v

The tests simulate model API errors, fallback policy, and model usage
without contacting Gemini or Supabase. PDF smoke tests also verify that
ReportLab can build exports with a backup-model badge and with older
unattributed messages.

## 3. In-app tests (live Gemini API requests)

1. Confirm existing chats restore their preferred model.
2. Open Fallback settings: default should be Automatic.
3. In a new chat choose a model, send a prompt, and reopen that chat.
4. In an existing chat select Custom and set one or two ordered backups.
5. Save the custom fallback list; revisit the chat. Confirm persistence.
6. Switch to another conversation: its own model and fallback list must remain.
7. Turn fallback Off and confirm only one model is in the previewed attempt order.
8. Check model availability. Listed means visible in Gemini metadata, NOT
   guaranteed generation quota or free access for your account.
9. Switch the preferred model to one already in the custom backups and confirm
   the custom list is reconciled rather than retrying the same model.
10. Send a real prompt using each model to check actual response handling.
11. When an AI response arrives, confirm the model label and hover title
    (Gemini-reported model version when available).
12. Use the offline tests to simulate a 503 and 429 fallback: live errors
    cannot be safely forced on your production API key.
13. Confirm chat isolation, retry button, timestamps, Markdown/code blocks,
    search, and export formats still work.
14. Export JSON. New AI messages include model ID, preferred model ID,
    version, attempt history and token metadata. Legacy entries may be null.
15. Confirm that the old main-branch app still works with the additive SQL.

## 4. Five follow-up acceptance checks

These were agreed after the initial 15 checks.

16. Check desktop and narrow-window layout: the model selector and fallback
    button align cleanly; saving or fallback feedback appears below the row,
    not beside the controls.
17. Change fallback settings in an existing conversation and close the
    panel without clicking Save. Confirm one save occurs, the panel closes,
    Send becomes available, and the choice remains after reopening.
    Try invalid custom settings or a simulated save failure: the panel must
    remain open, with a visible explanation. The manual Save button still works.
    In a new chat, closing the panel stores valid settings in the browser,
    to be persisted together with the first prompt.
18. Click Check model availability. The result should say "Model found —
    quota not checked" when the Gemini metadata endpoint finds the model.
    That does not mean a generation will succeed or free quota remains.
19. In an offline simulated all-models-failed case, confirm the FAILED
    USER prompt keeps its nonempty content and has an ai_model_attempts
    array (one entry if fallback is Off, up to three otherwise). No empty
    AI message is inserted. In Complete History JSON export, attempts
    appear on that failed user message. Clean and Successful Only behavior
    should remain unchanged.
20. Export PDF with fresh responses: each AI reply with tracked model
    metadata should have a small model label below its date. Fallback
    replies should also say "Backup response". Older replies lacking
    model IDs get no artificial badge; no model badges on user prompts.
    TXT and Markdown export formats remain unchanged.

21. Scrolling regression: open a long existing conversation and a new chat.
    Each page should show the prompt composer without manual scrolling.
    Open Fallback settings near the bottom of a long conversation; the page
    should scroll just enough to reveal the expanded panel. Close settings:
    the composer should remain accessible. Confirm that changing dropdowns
    does not repeatedly jump the page. Repeat on a narrow screen.
    Finally, click a sidebar keyword search result and verify that its
    specific message is still centered and highlighted, not scrolled away
    to the composer.

Manual visual review remains important: automated PDF tests check that a
PDF can be built, not whether every badge aligns perfectly on a page.

## Fallback policy

- User's preferred model is attempted first and never changed by fallback.
- Automatic mode uses a deterministic reviewed list of standard free-tier
  text-chat models, omitting the preferred model.
- Custom mode uses the user's order with no auto extension.
- Off means only one model.
- Three application-level attempts maximum per prompt, including primary.
  SDK internal HTTP retries are disabled to make this cap meaningful.
- Eligible errors: 404, 429, 500, 502, 503, 504.
- No fallback for invalid input, auth, network ambiguity, or blocked/no-text
  output. A request may still fail if all allowed models are unavailable.
- Each successful AI message and its model attribution are saved atomically.
- Token counts are stored if available, but the dashboard is deferred.

Billing caveat: model availability metadata and a documented free-tier option
do not prove your specific API key has free quota or is in a free-billing
project. Attempts could consume quota or incur charges on paid projects.

Do not merge before review and local tests pass.
