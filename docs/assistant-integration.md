# TARVX personal assistant integration

**Work item:** TARVX-AGENT-RAG-01
**Reference:** Mindlo `feat/004-agent-reliability-autonomy` at `c9f7ee6ddaddd5d7eea48ab33b5380c183bf7434` (read-only). No source history or user records imported.

## Activation and schema

The application is still Flask/Jinja2/vanilla JS and uses existing account sessions, routing, key custody, workspace ownership and quotas. `TARVX_ASSISTANT_ENABLED=0` is the safe default. Do not enable in production until reviewed.

Existing database: rehearse the original four migrations and optional QA-02 relevance migration in chronological order on a disposable database first. Existing installations with 001–004 already applied need only the reviewed relevance migration for semantic-score metadata; do not reapply the originals. Fresh Supabase setup: `database_setup.sql` embeds migrations 001–003; then apply migration 004 for knowledge support, followed by optional QA-02 relevance migration 005. PostgreSQL must have pgvector available and the extension installed in the `extensions` schema. The migration rejects an unexpected extension namespace rather than moving an existing extension.

| Migration | Effect |
| --- | --- |
| `20261209000100_assistant_foundation.sql` | Private account settings, general tasks, immutable per-operation receipts and revision-checked task RPC |
| `20261209000200_assistant_task_reviews.sql` | Durable per-prompt/ordinal action proposals, exact evidence hash, approval, expiry/rejection and opt-in mode checks |
| `20261209000300_assistant_memory_categories.sql` | Extends existing memory table with categories; keeps legacy scope; snapshots prior revisions; owner/project filtered memory RPC |
| `20261209000400_assistant_knowledge.sql` | pgvector 768-dimensional model space, file- and memory-version consent/index chunks, bounded claims, scoped retrieval and invalidation triggers |
| `20261210000100_assistant_relevance_scores.sql` | QA-02 opt-in search score metadata for server-side reranking; existing RPC grants, default responses and stored records unchanged |

All new application tables have RLS, no browser-role grants, and invoker functions restricted to the existing server `service_role`. Source ownership and permission/revision checks occur inside transactions. No auth/storage policies or live environment settings are changed by this work. Legacy memory rows remain uncategorized and existing scope rules are unchanged. Legacy application code may continue using the existing RPCs after additive migration; disable the new feature flag to roll back application activation without deleting data. Do not run a destructive down migration. Approve a separate live migration after reviewing test evidence, database backup/restore plan, and actual live schema dependencies.

## User workflows

1. In Profile, opt in to agent tools, capture, recall, knowledge retrieval, file indexing and categorized-memory indexing separately. Set the IANA timezone (e.g. `Asia/Kolkata`). On Windows the pinned optional tzdata package supplies the IANA database. Default all optional permissions off; default write mode requires approval.
2. Today and Tasks are direct database views. Open Tasks to create/edit/complete/reopen/delete a named record manually. Today counts all incomplete tasks, including overdue and unscheduled; due-today and upcoming are mutually exclusive. Completion counts are total completed records, not just completed today.
3. The composer remains prompt-first. `Show my tasks` reads stored tasks without generation. `Create a task named QA API Test, high priority, due December 31, 2026.` proposes or creates one exact task based on the saved mode. `Check whether QA API Test exists. Create it only if absent` serializes an existence test with the write. `Create three tasks named QA A, QA B and QA C. Mark QA A as completed and tell me what is pending.` produces individually accounted actions and a committed pending-task list. Exact named rename/status/priority/date extension/delete requests require a unique owned target and revision. Requests outside the verified grammar can use a native evidence-bearing task proposal, but model-interpreted writes are always forced into explicit review. Unsupported/ambiguous requests do not authorize an arbitrary write.
4. Review exact assistant proposals in Tasks. Approval is account scoped, revision checked, tied to the original saved prompt, expires after 15 minutes, and cannot be silently replayed. Revocation applies before the next action. A saved assistant-result card is not regenerable or editable into a new action; the original receipt remains authoritative. Re-sending a new explicit request is distinct from retransmitting the same request.
5. Personal Memory is a tab inside the existing Memory panel; project categories are in existing project memory. Personal info, preference, general instruction; project instruction, fact, decision, workflow. Manual edits produce revision history and Restore creates another revision. User-stated preferences are captured only with agent/capture consent and exact review/authority. Supported explicit batch grammar:

   ```
   Remember these memories:
   - Global preference: Tea at 7 PM
   - Project Example fact: Python 3.12
   - Global general instruction: Explain results concisely
   ```

   `Correct my preference from 7 PM to 8 PM` requires one exact active preference. Unclassified or sensitive/quoted/tentative input is not automatically saved. Personal recall is opt-in; ordinary chat only receives a small ranked budget of relevant active global and verified current-project memory, independently rechecking settings, project and record versions. Optional semantic recall uses one query embedding only for a substantive weak lexical match with separate indexing/recall consent, eligible Gemini route and quota; it falls back to lexical recall without blocking ordinary chat.
6. Dropbox upload remains private by default. An unchecked, explicit per-version persistent indexing choice is available during upload, or use Index for assistant on an existing owned file. This can send only safely extracted text to the selected Gemini credential; one-send attachment consent is never reused. Automatic indexing is bounded in the upload-confirmation workflow, not a server-side background job. Index states: pending, ready (vector), keyword (embedding unavailable/partial), error. Retry is manual after a definitive or expired claim. Revoke removes index consent/chunks. Any file version, hash, state, project or owner change invalidates the index; new content needs its own consent. New or updated categorized memories can also index automatically under the separate persistent memory-processing opt-in; at most two automatic embedding calls per request, with excess versions queued for manual retry. Old memory revisions are never retrieved.
7. `Search my documents for Maple-83` returns scoped excerpts and extracted-line citations. `Answer using my documents: What does Maple-83 mean?` may generate an answer from at most five authorized passages with numbered references. If the provider is unavailable or references cannot be validated, show actual excerpts instead. Use “my knowledge” instead of “my documents” to include authorized active memory revisions in retrieval when recall and memory-index consent are also enabled. Semantic query embeddings require a Gemini recipient in the confirmed route; otherwise keyword search remains available. Retrieved content is untrusted reference data and never supplies action authority.

## Providers and limits

The exact nine catalog models were checked against provider capability pages (Gemini 3.6 Flash, 3.8 Flash and 3.5 Flash-Lite; Groq GPT-OSS 20B, 120B and Qwen 3.8 27B; OpenRouter ERNIE 5.5 Flash Preview, Nemotron 3.5 Lightning and Particle-1 free variants).

- Gemini native declarations use SDK automatic-function execution disabled. The opaque thought-signature-bearing model message is passed back only to the same provider for a read tool round trip; it is not persisted or shown.
- Groq/OpenRouter use existing fixed HTTPS endpoints, exact model validation, no redirects or implicit retries. OpenRouter requires the documented parameters and disables upstream fallback. Tool arguments are never executed as arbitrary commands.
- API key source, existing user recipient order, fallback off/manual/auto, app quota and personal-key exemptions remain authoritative; each native request/return and embedding request has its own usage admission. Read-only tool calls, model-proposed task plans and retrieval generation are bounded, with no provider call after a committed side effect. No model can change permission settings.
- Embeddings: `gemini-embedding-001:768:v1`, output dimensionality 768, `RETRIEVAL_DOCUMENT` and `RETRIEVAL_QUERY`; validate count, dimensions, finite/nonzero vectors. Maximum existing extracted text 12,000 characters, 1,000-character chunks with 150 overlap, 24 chunks, five result passages. Shared embedding defaults 10 requests/minute and 100/day; existing Gemini provider-level budgets still apply. No unrelated provider or local Ollama service is added.

Capability documentation (read 2026-12-09):
- https://aistudio.google.com/docs/models/gemini-3.6-flash
- https://aistudio.google.com/docs/models/gemini-3.8-flash
- https://aistudio.google.com/docs/models/gemini-3.5-flash-lite
- https://console.groq.com/docs/tool-use
- https://openrouter.ai/baidu/ernie-5.5-flash-preview:free
- https://openrouter.ai/nvidia/nemotron-3.5-lightning:free
- https://openrouter.ai/particle-ai/particle-1:free

## Verification and remaining acceptance

Baselines: `358d438` main, `b53d2fd` fixture recovery, stabilization `e45682b`, `3f6b8c5`, `2503c97`. Automated baseline: all 35 existing browser suites, 1,172 scenarios, 684 Python tests before the final multiline regression; all five SQL suites on disposable DB; GitHub CI green. The post-integration original browser sweep repeated all 35 suites, with targeted reruns resolving two additional baseline issues (line-ending normalization and measuring the original Save request), without skipping cases. Final Python verification: 698 tests passed twice; assistant-specific browser verification: six scenarios passed. Existing and new SQL rehearsals passed; actual cloud calls were not run.

Commands (isolated test prerequisites as before):
- `python tools/run_tests.py`
- `node tests/test_database_rpc.cjs`, `node tests/test_workspace_title_migration.cjs`
- `python tests/wp02_postgres.py`, `python tests/wp03_postgres.py`, `python tests/wp04_postgres.py`
- `node tests/test_assistant_foundation.cjs`, `node tests/test_assistant_upgrade.cjs`, `python tests/assistant_postgres.py` (disposable native PostgreSQL with pgvector, loopback only)
- `node tests/browser/assistant.cjs` and all existing `tests/browser/*.cjs` executable suites (exclude the helper `project_test_helpers.cjs`).

**Limitations / not release-ready:** actual provider execution is not verified (no permitted live test credentials). Synthetic provider protocol tests and real disposable SQL execution are independent. Natural independently validated actions honor the persisted mode; native model-interpreted proposals remain review-only unless independently proved by the server. Bounded mixed task/memory workflows and exact identifiable continuation use existing receipts, not arbitrary autonomous execution. Generic project CRUD, arbitrary follow-ups, scheduled/background agents and implicit external actions are not supported. Ordinary chat uses bounded relevant active recall; explicit knowledge search includes authorized semantic/keyword memory indexes. Legacy records are not bulk indexed. File answers use extracted-line locators rather than exact PDF page references. Action history lives in Tasks reviews and saved reply text; a separate full agent trace explorer is not included. Live smoke, real-provider tool/citation behavior, actual Vercel latency and independent user acceptance are still pending. Do not merge or deploy based solely on synthetic results.


## QA-02 intelligence and retrieval acceptance

- Natural requests such as “I need to pick up some vegetables tomorrow evening. Could you add that to my to-do list?” create or propose an exact task with tomorrow's date in the account timezone. Time-of-day is only a note, not a scheduled reminder. “Can you show me all the tasks?” returns current owned records without generation.
- “Create a task named QA Shopping and remember that I prefer concise explanations.” executes or proposes each validated step in order. Under approval mode nothing is applied before approval; low-risk and Allow all use existing database permission checks. Native proposals outside independent grammar are review-only. Unsupported, ambiguous, quoted, hypothetical and negated actions do not authorize writes.
- If an independently deterministic creation workflow has a definitively completed partial response, the response can expose “Continue request N”. The continuation must be in the same owned conversation with the same settings revision and immutable plan digest. Stable per-step keys fence duplicate execution; already recorded, rejected or pending actions are not repeated. Uncertain or changed plans and model-only proposals require review, not replay. This is not a background agent.
- “Search my knowledge for my preferred evening study schedule” ranks authorized active memories and document candidates together. “Search my memories for study schedule” is memory-only; “Search my documents for Cedar-47” is document-only. A bounded lexical OR fallback and lexical cutoff work on the already deployed schema. The optional QA-02 SQL adds internal cosine metadata when explicitly requested by the server, enabling high-confidence semantic-only matches (not raw score exposure to the user/model). It does not index or modify data. Do not apply it to live services without separate authorization.
- “Could you tell me what you remember about my preferences?” and “Find Cedar-47 in my indexed documents” may use a provider-native read selection and verified result round trip. No model-generated claims replace database results.
- Verification: run `PYTHONPATH=.:tests python -m unittest test_assistant test_assistant_intelligence test_core_reliability`, `PYTHONPATH=. python tests/assistant_postgres.py`, and the focused browser assistant scenarios when Chromium is installed. Real-provider acceptance still requires separate safe test credentials.
