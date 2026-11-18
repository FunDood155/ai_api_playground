# Sidebar UI fine-tuning — four refinements

This focused code-only change continues `feature/ui_fine_tuning` from
`ec1056c724cf71c1c89f25a8f654b20350f9ddaa`. No backend, database, model,
account-menu, project-management or conversation-action behavior is changed.

| Requirement | Implementation | Code review evidence |
| --- | --- | --- |
| 1/4 Discreet scrollbar | Transparent native thumb normally; visible on sidebar hover, keyboard focus or recent scrolling/pointer interaction. | Sidebar-only rules in `static/scrollbars.css`; passive listeners in `static/sidebar_scroll.js`. |
| 2/4 Archived Conversations | The existing archive/back navigation link is directly after New Chat and before Search. | One unchanged Jinja route/label/icon block moved in `templates/index.html`; old bottom placement removed. |
| 3/4 Projects spacing | Reset inherited button margins, tighten heading/toolbar gaps and keep project row margins at zero. | Scoped sidebar CSS in `static/style.css`; nested conversation spacing and coarse-pointer minimum targets preserved. |
| 4/4 Section headings | Explicit bold theme text with a flexible, low-contrast divider beside each label. | Existing disclosure buttons/ARIA controls preserved; decorative divider spans are aria-hidden. |

The scrollbar keeps native overflow and dragging; its width never changes between
idle/reveal states. A stable gutter prevents reveal-driven layout shifts.
WebKit/Blink pseudo-elements and the existing standard-property fallback cover
the two scrollbar styling paths. Forced-colors mode retains browser-native
scrollbar behavior. The short-lived reveal class has no application state or
network writes and is removed after inactivity, blur or page exit. No event is
cancelled, and no scrollbar is replaced with a custom drag implementation.

Only existing theme tokens are used, so all seven theme definitions are retained.
Pinned, Projects and Recent remain independent disclosures. Folder toggles,
search's direct adjacency to the scroll list, project membership, archive route,
account menu and conversation action forms are unchanged. Major sections retain
separation while the Projects toolbar and folders use compact internal spacing.

## Verification status

Per the user's revised execution instructions, this cycle is code-only.

- Automated tests: **NOT RUN / PENDING LOCAL VERIFICATION**.
- Browser tests: **NOT RUN / PENDING LOCAL VERIFICATION**.
- Visual verification: **NOT RUN / PENDING LOCAL VERIFICATION**.

Code/diff review is not evidence of browser or cross-browser test success.
No new dependency or migration is required.

## Local acceptance

Check all four rows of the table in Midnight Dark, Classic Light, Espresso &
Sandal, Arctic Aqua, Forest & Sage, Velvet Plum and TARVX Stealth, on desktop and
mobile. Verify the thumb is discreet at rest and revealed on hover, focus and
wheel/touch/keyboard scrolling; drag it and confirm no layout shift. Check native
scrollbars with forced-colors enabled and both Chromium and Firefox when available.

Confirm Archived Conversations is immediately below New Chat, opens the archive,
and Back to conversations, unarchive and archived conversation actions still work.
Expand/collapse each section and multiple project folders; check compact toolbar
spacing, aligned nested rows, divider contrast and visible keyboard focus.
Regress search/reveal/clear, sidebar scroll restoration, project operations,
conversation actions, account menu and protected drafts.

Run the relevant existing Python/sidebar browser regressions locally before
accepting the change. The prior success-popup work remains intact and its pending
browser verification is not resolved by this change.


## UI_11 — conversation search presentation and one-shot scroll

Search now uses a quiet transparent field, theme hover fill and an inset accent
focus ring, aligned with New Chat/Archived icons and text. The native search
input/clear control, All/You/AI filters, preview cards and search API are unchanged.

The existing account-scoped, 20-second sidebar action-scroll bridge also accepts
same-tab search preview and title clicks. Search snapshots are explicitly marked
and bind the normalized query, role, view, account and exact destination, with a
matching source referrer. They are written only on page departure and consumed
once. Reload, Back/Forward, unrelated destinations and mismatched search contexts
cannot replay a snapshot. Modified/new-tab clicks are not intercepted.

Search publishes layout-only rendering/settled signals; no request or matching
logic changes. Navigation restores after current results and project grouping
settle, clamped to the available list. An 11-second deadline abandons a slow
restoration. Wheel/touch/pointer/key input cancels it. Live result rebuilds retain
the current sidebar offset where possible; clearing/changing the search context
retires the old target. No page scroll, focus, composer or message-jump changes
are made, and no list-loading mask is added. Storage denial falls back to normal
navigation; background request failure still shows the existing search message.

Focused browser cases cover seven themes and 1648/1366/390/320px, delayed uncached
preview/title navigation, exact keyword jumps, sender roles, archives and project
grouping. Native clear-button behavior, canceled draft navigation, slow/failing
results, storage denial and manual scrolling require local verification when the
browser runtime cannot launch. No database/backend/migration changes are included.
