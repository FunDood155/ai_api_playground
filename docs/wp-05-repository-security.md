# WP-05 repository security and licensing

Verified base `7a27899d5abaeaa3b9911cc09e5e97dd722720fd` contains WP-04, WP-03 `d87da4f47127ec94053a8ec8d4f36355ffc2f146` and WP-02 `5972277abe33446c3d05b64d6873e68a4e153997`. WP-05 changes CI and release documentation. The approved README and visual assets are unchanged.

## Dependencies

On 24 November 2026, pip-audit 2.10.1 checked the Python manifest and 53 distributions from the isolated Python 3.12 environment, including transitive and tooling packages. No known advisories matched the 52 non-pip distributions in that inventory. The file records exact versions and metadata declarations, which require upstream verification when redistributing packages. npm audit checked Marked 15.0.12, DOMPurify 3.4.17 and optional @types/trusted-types 2.0.7 in a throwaway lockfile and reported zero findings. SHA-384 checks of the two npm distribution files matched the CDN SRI attributes used by the template. The CI checkout action retains its pinned SHA. No runtime dependency version changed.

The isolated environment’s pip 25.0.1 matched six unique advisories, with duplicate feed entries. PYSEC-2026-1795 concerns the older-Python tar extraction fallback, which is outside Python 3.12. PYSEC-2026-1796, PYSEC-2026-2875, PYSEC-2026-2876, PYSEC-2026-196 and PYSEC-2026-3721 concern package processing. The reported fixed versions range from 25.3 through 26.2. CI installs pip 26.3 before resolving application dependencies. Treat Production’s installed build tooling and dependency inventory as unverified. [Python advisory index](https://osv.dev/list?ecosystem=PyPI) · [pip release notes](https://pip.pypa.io/en/stable/news/)

## Privacy and history

GitHub metadata showed a private repository with six branch heads before WP-05, no tag refs or releases, and two PR records in the issues listing. The latest WP-03 and WP-04 runs each listed zero artifacts. Repository-wide artifacts, PR bodies/comments, all historical Actions logs, hidden refs, forks, and unreachable objects remain outside verified coverage. Authenticated Git transport was unavailable. The local worktree represents the checked remote tip tree plus the four stacked work commits, with the older base materialized as a single snapshot.

Gitleaks 8.30.1 scanned the tracked tip and the local reconstructed commit chain with fully redacted output. The two pattern matches came from synthetic browser fixtures. WP-01 previously screened 1,708 unique historical blobs, 1,746 path/blob pairs and 379 commit messages. Those historical results supplement the targeted scan and do not clear remote history. Source review identified private reference documentation, rollout details, and README links to historic private refs. Keep the current repository private so the permanent handoff/archive branches and historic Actions records remain private. No credential was validated against any provider.

## Asset rights

| Scope | Verified evidence and outstanding decision |
| --- | --- |
| README diagrams, cards, tiles and text badges | Files are checked-in vectors with embedded text and system fonts. Repository inclusion establishes provenance within TARVX, and approval is still needed for their underlying artwork and text. |
| Gemini, Groq and OpenRouter pictograms under `.github/assets/readme/providers/` and provider tiles | SVG geometry is checked in. Source grants and reproduction permission were not found in the stack. Confirm exact sources, permitted uses and attribution against each provider’s current brand materials or replace unresolved marks with plain text before publishing. Attribution alone does not establish permission. |
| Flask, Python, JavaScript, Supabase and Vercel badges | Reviewed badge files are text-based labels. Keep use descriptive and avoid suggesting endorsement. |
| `static/tarvx-landscape.webp` | 1536 × 1024 raster with no ownership-bearing EXIF or XMP surfaced by the image decoder. The owner reports ChatGPT-assisted artwork. The original generation inputs and any independent third-party claims were not verified. |
| TARVX mark, wordmark, frame, CSS themes, UI icons and text | Checked-in vectors, inline SVG and CSS. No tracked font binaries were found. Commit presence, appearance and possible AI assistance are insufficient proof of copyright authority. Confirm original or licensed-source provenance for reuse. |
| Python, CDN packages and CI tooling | Review actual redistributable artifacts, corresponding notices and any bundled font/native asset terms when constructing the approved export. See [third-party notices](../THIRD_PARTY_NOTICES.md). |

## MIT and publication plan

The owner confirmed the copyright notice, described directing the creation of TARVX code and artwork using ChatGPT, and authorized MIT for material they control. The [root license](../LICENSE) covers TARVX-owned code. [OpenAI’s terms](https://openai.com/policies/row-terms-of-use/) address rights between the user and OpenAI, subject to applicable law and third-party rights. They do not establish copyrightability, exclusivity, or permission for third-party material. The sampled Git history includes owner and automation attribution, which does not establish rights for every historical contribution. Public-release provenance review remains open. [SPDX MIT](https://spdx.org/licenses/MIT.html)

1. Use a separately authorized, clean public snapshot with new history. Publishing the existing private repository would expose repository history and Actions records, including the permanent reference branches. [GitHub visibility consequences](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility)
2. Start with an explicit allowlist from an approved reviewed tip. Exclude handoffs, archive/technical documents, private operational notes, archived recordings or screenshots, credentials and local outputs. Keep reviewed synthetic fixtures only. Preserve third-party notices and any legally required history/attribution in the form appropriate to the source terms. Replace private reference URLs in the approved README layout in the release snapshot.
3. Re-run local credential, metadata and dependency scans against the actual staged public tree, including binary provenance and sample configuration. Verify all public docs/URLs, CI inputs and exported assets before publishing. Validate independently authorized Production inventory and Preview isolation under the existing release gates.
