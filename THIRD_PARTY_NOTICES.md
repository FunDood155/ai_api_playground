# Third-party notices

TARVX’s intended MIT release applies to code the project is authorized to license. Third-party packages, artwork and brand marks retain their applicable terms. See the [MIT license](LICENSE) for TARVX-owned code.

TARVX is an independent educational project. References to third-party services are for descriptive purposes only and do not imply affiliation or endorsement. All respective trademarks belong to their owners.

| Component | Use and license evidence |
| --- | --- |
| Marked 15.0.12 | CDN Markdown parser. Copyright MarkedJS and Christopher Jeffrey. The [upstream package notice](docs/licenses/Marked.txt) includes the MIT text and the separate Markdown notice. |
| DOMPurify 3.4.17 | CDN HTML sanitizer. Copyright Cure53 and other contributors. The upstream distribution offers [Apache-2.0](docs/licenses/DOMPurify-Apache-2.0.txt) and [MPL-2.0](docs/licenses/DOMPurify-MPL-2.0.txt). The pinned bundle also retains its [Babel helper MIT notice](docs/licenses/Babel-helpers-MIT.txt). |
| Runtime Python packages | Installed from package indexes by the runtime or developer. The [local resolved inventory](docs/licenses/python-inventory.json) records distribution metadata. If packaging or redistributing dependencies, retain applicable notices from their actual distributions, including bundled native code and fonts where applicable. |
| README and application graphics | Vendor names and any recognizable marks remain subject to their owners’ terms. See the [asset review](docs/wp-05-repository-security.md#asset-rights). |

The application loads the two browser libraries from versioned jsDelivr paths with matching SHA-384 integrity attributes. If vendoring them, preserve the upstream notices, source/license obligations for the chosen terms, and any embedded notices.
