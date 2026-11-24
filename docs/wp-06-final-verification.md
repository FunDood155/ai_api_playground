# WP-06 release verification

The candidate extends WP-05 `3d21b6c7a9edd75a756143fe742d6ae02170d115` on the existing repository-security branch. WP-02 through WP-04 are ancestors of the baseline. The GitHub repository and reference branches remain private.

## Licensing and provenance

The root MIT license uses the owner's approved year and copyright notice and covers TARVX-owned code. The owner attested that they directed ChatGPT-assisted creation of TARVX code, branding and artwork. OpenAI's terms address rights between the user and OpenAI within applicable law, while copyrightability and any outside claims require their own evidence. The sampled GitHub author records show owner and automation attribution. They provide no comprehensive assignment or consent record.

The checked-in light and dark provider tiles use the same sparkle, waveform and branching-arrow paths within each pair. The separate provider pictograms use the same motifs. No byte-level copy or official-logo provenance was established in these files. The art and README are preserved. Confirm unresolved source rights or potential similarity before public use. The independent-project statement in the notices addresses affiliation only. [OpenAI terms](https://openai.com/policies/row-terms-of-use/) · [Groq marks](https://groq.com/trademark-policy) · [OpenRouter official assets](https://openrouter.ai/brand) · [Google brand guidance](https://about.google/brand-resource-center/) · [Third-party notices](../THIRD_PARTY_NOTICES.md)

## Manual application checklist for a separately approved isolated session

- Register with and without an invite. Log in and out, test password visibility, then change the password and confirm a second session expires.
- Send a new and an existing chat. Switch models, compare preferred versus actual model labels, exhaust a shared route with synthetic counters, and confirm that an eligible personal key or saved fallback continues to work. Reload Tools and check the saved order. Verify failed, canceled and interrupted sends leave the correct drafts and history.
- Use history search, conversation navigation, rename, pin, archive and delete on synthetic conversations. Copy a prompt and response, edit and resend, regenerate, inspect version history, and review Markdown and code output.
- Use Quick Prompt, Auto Repeat and prompt assistance. Record and cancel voice input, transcribe a synthetic recording, and play and stop Read Aloud.
- Create and move synthetic projects and files, check permission and one-send consent, preview and export TXT/PDF, and verify that closing or canceling leaves durable data intact. Tab in both directions through the project deletion dialog and verify focus on close.
- Review dashboard and admin access, personal API keys, themes and preferences, feedback and walkthroughs on desktop and mobile. Use isolated fixtures for writes and provider calls.

## Release gates

1. Browser failures and any unfinished cases need disposition before a release decision. Verify against the accepted baseline and a supported browser before assigning a failure to implementation or fixture behavior.
2. Live catalogs showed the prior receipt column, regeneration lifecycle and linked completion RPC. The prepared v2 RPC was absent, as were WP-02 auth admission and the WP-03 messages index. After separate approval, verify exact prerequisites and completion mode, then apply `20261124000100`, `20261124000200`, `20261124135830` and `20261124135833` in that order. Use the previous rollout guides for verification and rollback.
3. Confirm private invitation configuration, tester re-login, provider account caps, runtime package inventory, and effective Preview isolation. Keep Preview writes disabled and the single existing Supabase project. Verify infrastructure checks against the separately approved Production release.
4. Before publication, settle any third-party rights or historical consent gaps, scan the actual export and use a separately authorized sanitized snapshot. The remote history, hidden refs, Actions artifacts and other historical surfaces were never comprehensively screened. Keep permanent reference branches private.
