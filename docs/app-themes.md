# Six account themes

Dashboard → Profile → Appearance offers Midnight Dark (`dark`), Classic Light
(`light`), Espresso & Sandal (`espresso`), Arctic Aqua (`aqua`), Forest & Sage
(`forest`), and Velvet Plum (`plum`). The gallery previews the current document;
Save Theme persists the choice. Restore Default previews `dark` and still requires
Save Theme. Refreshing or leaving discards an unsaved preview.

## Persistence and boundaries

- `users.appearance` is the source of truth. The tracked schema defines it as text
  without an enumeration constraint; this feature requires no new migration.
- Chat and dashboard load the authenticated account and render a validated
  `data-theme` before first paint. Missing/invalid legacy values display `dark`
  without writing a replacement to the database. Existing `light` is preserved.
- The `appearance` profile action accepts only six identifiers, requires the
  existing session CSRF token, and updates only `appearance`, filtered by the
  session user ID. Submitted user IDs and AI preference fields cannot redirect
  this update. AI preference saving no longer writes `appearance`.
- Preview uses document state only, with no browser storage or global account
  setting. Restored back/forward documents reload to recheck the current session.
- Authenticated chat/dashboard responses use `private, no-store`.
- Login/Register do not load theme assets. The shared chat stylesheet retains
  original colors as CSS variable fallbacks, and the auth-specific rules remain
  unchanged. No chat layout, scrolling, Gemini, metric, or PDF logic was changed.

`static/themes.css` owns palettes and semantic tokens. `static/style.css` consumes
them for chat, search, exports, menus, message formatting and composer controls.
`static/dashboard.css` consumes them for the dashboard and theme gallery.
Existing SVG charts already use CSS variables; no chart JavaScript changes are
needed. `static/theme.js` handles previews and restoring cached pages.

## Verification

Run `python -m unittest discover -s tests -v`. Theme route tests use real Flask
sessions and a fake database; SDK constructors and dotenv loading are mocked
before app import. They never require credentials or call live services.

Implementation verification: 41 Python tests passed; Python compilation,
JavaScript syntax checks and `git diff --check` passed. Browser verification used
a disposable local Flask fixture with in-memory accounts, not live Supabase:
all six previews and saved chat palettes, unsaved-preview refresh, Save Theme,
Restore Default, account switching, logout/login, light chat formatting,
expanded fallback composer visibility, themed charts/heatmap, and 390px profile
and chat rendering. Login was also visually inspected.

Live Supabase persistence, production schema restrictions, live Gemini requests,
and full end-to-end search/export flows still need local verification. No SQL
was executed and no secrets were loaded for these checks.

## Short local check before merging

1. Fetch and switch to `feature/app-themes` in your existing local checkout.
   Keep your local `.env` private. Install requirements if needed, then run
   `python app.py` and open http://127.0.0.1:5000.
2. In Profile, preview each theme. Refresh before saving: the old saved theme
   should return. Save a new theme, then visit chat and all dashboard tabs.
3. Save different themes in two accounts. Log out and back in to each and verify
   each theme returns. Saving AI defaults must preserve the saved theme, and
   saving a theme must preserve the AI defaults.
4. Restore Default and save. Check search/jump, export preview, account menu,
   code blocks, fallback expansion, and composer scrolling in light and dark
   themes. Check a narrow browser window and confirm Login/Register look as
   before. Do not merge until local checks are satisfactory.
