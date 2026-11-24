# WP-04 infrastructure security

WP-04 stacks on WP-03 `d87da4f47127ec94053a8ec8d4f36355ffc2f146`, which contains WP-02 `5972277abe33446c3d05b64d6873e68a4e153997`. Supabase and Vercel were inspected read-only.

## Environment and resource boundaries

- Production deployment metadata points to `main` at `c709f10c8d13305fbd1ddbb0390390ac6181ca20`. Vercel Authentication scopes protection to deployment URLs apart from custom domains. Git deployment configuration enables `main` and disables other branches. The app retains its own authentication, CSRF, ownership and shared-quota controls. [Deployment Protection](https://vercel.com/docs/deployment-protection) · [Git configuration](https://vercel.com/docs/project-configuration/git-configuration)
- Production and Preview each have separately scoped sensitive entries for the Flask signing secret, Supabase URL and keys, provider keys and completion mode. Effective values, backend credential identity, database equivalence, live cookie flags and Preview isolation remain unverified. The existing TARVX Supabase project has zero development branches.
- Hosted startup uses platform variables and requires `FLASK_SECRET_KEY`, `SUPABASE_URL` and `SUPABASE_KEY`. The Supabase URL must be an HTTPS origin. Hosted Flask uses Production controls even if `APP_ENV` requests development. WP-02 secure, HttpOnly, SameSite=Lax session cookies and invitation defaults apply. Other variables keep their feature-specific defaults.
- Vercel Preview protection stays enabled. A worker identified by `VERCEL_ENV=preview` serves a private, uncached 503 on Flask application routes before session verification or backend work. Static assets remain available. Keep system variables exposed to the runtime and automatic Preview deployment disabled. Use local fixtures for flows that write. Older Preview builds remain subject to the same no-write policy.
- Keep Vercel Hobby and the single TARVX Supabase Free project with its two private buckets. No services, log drains, schedules or database resources are added. Expected incremental hosting cost is zero.

## Firewall proposal

Active configuration showed default protection and zero custom rules. Hobby permits up to three custom rules per project and supports log actions. The following optional monitor-only rule is for a separately authorized evaluation. Capture the prior configuration first. [WAF limits](https://vercel.com/docs/vercel-firewall/vercel-waf) · [Custom rules](https://vercel.com/docs/vercel-firewall/vercel-waf/custom-rules) · [Pricing](https://vercel.com/docs/vercel-firewall/vercel-waf/usage-and-pricing)

| Parameter | Proposed value |
| --- | --- |
| Name | Auth form POST without Content-Type |
| Groups | Two OR groups, one for path exactly `/login` and one for exactly `/register`. |
| AND conditions in each group | Environment is Production, method equals POST, and request header `Content-Type` is missing. |
| Action and order | Log only. First custom rule if the current list is still empty. Preserve previously reviewed higher-priority rules. |

Normal HTML forms send a Content-Type. Unusual clients or intermediaries can omit it. Matched requests keep the ordinary app response. Review aggregate match counts in a short window before considering any change. Verify ordinary forms, Preview, GET, chat, and uploads are outside the match. A live rule check awaits separate authorization. Disable the rule or restore the prior configuration version for rollback. Shared NAT and retries make IP-based edge enforcement inappropriate here.

## Headers and diagnostics

HTML responses enforce same-origin scripts, a per-response nonce for the search-restoration bootstrap, and the two pinned jsDelivr script URLs with existing SRI. The policy blocks inline event attributes, plugins and base overrides. Same-origin framing and form submissions remain available. Nosniff, SAMEORIGIN, same-origin referrer policy, HTTPS Production HSTS and private/no-store remain in use. Permissions-Policy permits same-origin microphone access while disabling camera and geolocation.

The wider CSP is report-only. It describes the configured Supabase HTTPS origin for fetch, blob audio and PDF frames, self-hosted styles and fonts, and local/data/blob images. Existing dashboard style attributes and remote Markdown images can generate local browser diagnostics and remain usable. There is no report destination or collector. Validate those paths and older browsers before enforcing additional directives.

Hosted Python diagnostics use fixed allowlisted events and bounded status and exception labels. The formatter discards raw SDK payloads, message arguments, traceback text, request details and unknown exception labels. Transport access logs are suppressed. Vercel request metadata and browser Console output remain separate. The metadata connector did not provide a usable aggregate log response during this review. Review short aggregate windows by status or fixed category and release SHA. Keep raw URLs, headers, bodies, cookies and identifiers out of support reports. Hobby runtime logs retain up to one hour and 4,000 rows. [Hobby limits](https://vercel.com/docs/plans/hobby) · [Runtime logs](https://vercel.com/docs/logs/runtime)

## Temporary upload lifecycle

| Path | Behavior |
| --- | --- |
| `tarvx-voice-temp/<account>/<uuid>` | The backend derives the key from the authenticated account. The browser can request discard before submission. After submission the admitted request handles deletion on success or terminal failure. A rejected claim cannot delete an active recording. Same-instance discard and transcription serialize. Ambiguous transfers, multiple instances or an abandoned personal-key fallback can still leave a temporary object. |
| `tarvx-workspaces/<account>/_pending/<uuid>` | The browser can request owner-scoped abort before submission. Once it hands off to completion it stops sending competing aborts. The existing completion finalizer removes the temporary object and now logs an unconfirmed removal as a fixed event. |
| Durable workspace files, response snapshots and attachments | Existing retention and ownership apply. The dry run excludes these paths and their records. |

Supabase documents a two-hour signed upload lifetime. The [read-only dry run](../tools/wp04_temporary_upload_counts.sql) returns counts for exact temporary key shapes created and last updated over 24 hours ago. It caps output at 1,000 per bucket with a cap flag and uses a five-second query timeout. It returns no keys or identifiers. Age identifies review candidates only. [Supabase signed uploads](https://supabase.com/docs/reference/javascript/file-buckets-createsigneduploadurl)

No automatic deletion or schedule is configured. A later cleanup requires approval, a quiet window with signer and worker activity verified, exact bucket/key and owner checks, a fresh age/version check, and confirmation through Storage after each bounded batch. A missing object can be treated as settled. Check uncertain results before retrying. Exclude durable records and uncertain durable metadata throughout.

## Release and rollback

1. With separate release authorization, verify the target and completion mode. Follow the earlier guides to apply the two WP-02 migrations, then WP-03 permissions/search path and indexes. WP-04 adds no application migration or required variable.
2. Release only after database verification. Review the CSP and browser behavior with local synthetic fixtures. Verify Production alias, response headers and static asset delivery with authorized read-only checks. Actual signed transfers, live cookie flags, and Preview database isolation remain release checks. Keep Preview application writes paused.
3. Evaluate the optional log-only rule independently after authorization. Keep the temporary count query read-only. Restore a known compatible app build if headers, uploads, or diagnostic changes regress, preserving WP-02 sessions and WP-03 database grants. If firewall settings were separately changed, roll those back independently.
