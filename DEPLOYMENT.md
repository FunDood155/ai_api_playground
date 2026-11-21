# TARVX deployment notes

## Current target

- Vercel Hobby, Python 3.12, Singapore Function region (`sin1`).
- Existing TARVX Supabase project in Singapore.
- Flask/Jinja2 remains the application runtime; no frontend framework or paid service is introduced.

## Vercel build and static assets

Vercel serves deployable static files from the configured `public/` output directory. Flask continues to use its existing root-level `static/` directory during local development.

The configured build command runs:

```bash
python scripts/prepare_vercel.py
```

It replaces `public/static/` with a fresh copy of `static/`. This preserves existing `url_for('static', filename=...)` URLs (for example, `/static/css/app.css`) without moving or renaming the source assets. Do not edit the generated `public/static/` copy directly; edit `static/` and let the build script mirror it.

Run the preparation and focused tests locally:

```bash
python scripts/prepare_vercel.py
python -m unittest discover -s tests -p 'test_vercel_deployment.py'
```

## Runtime and region

- `.python-version` pins Python 3.12 for a predictable deployment runtime.
- `vercel.json` selects `sin1` and allows up to 300 seconds for the Flask Function.
- The 300-second setting is a ceiling, not a promise that every request can use that duration. Provider timeouts, sequential fallback and the Hobby plan still need Preview verification.

## Environment variables

Use `.env.example` as a names-and-purpose reference only. Configure real values privately in Vercel when the project is created. Never commit a real `.env` file or print secret values.

Required application configuration:
- `FLASK_SECRET_KEY`: generate a long random secret and keep it stable across instances.
- `APP_ENV`: set to `production` in Vercel.
- `SUPABASE_URL` and `SUPABASE_KEY`: use the existing TARVX project and a server-only privileged credential. Never expose this credential to browser code.

Provider keys are optional individually: `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`. Configure the providers intended for testing.

Other feature-specific variables are documented in `.env.example`. Keep workspace and project-delete flags disabled until their existing privileged RPC and private Storage configuration has been revalidated for the deployment.

## Upload and download compatibility — still under Phase A review

Vercel Functions have a 4.5 MB request/response body limit. The existing application accepts voice recordings up to 8 MiB and workspace files up to 5 MiB, so those binary transfers must not be assumed to work through Flask Function request/response bodies.

This initial configuration does not reduce those limits or claim to solve large transfers. Phase A must design and test a private, ownership-checked Supabase Storage transfer flow for workspace files and voice recordings before Preview release. Preserve existing MIME validation, file hashing, consent rules, one-send semantics and private bucket access.

## Local development

The Flask application continues to serve its original `static/` directory locally. The Vercel preparation step only creates the deployment copy under `public/static/`.
