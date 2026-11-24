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

## Upload and download compatibility

Vercel Functions have a 4.5 MB request/response body limit. The existing application accepts voice recordings up to 8 MiB and workspace files up to 5 MiB, so those binary transfers must not be assumed to work through Flask Function request/response bodies.

Workspace file uploads now use short-lived signed upload URLs to send the bytes directly from the browser to the private `tarvx-workspaces` bucket. Flask verifies the stored bytes, size, filename, MIME/signature, ownership and hash before creating the existing workspace metadata. Downloads use short-lived signed URLs after the normal server-side ownership check; previews remain bounded through Flask. The 5 MiB workspace cap and existing 16,000-character memory cap remain in place.

Voice recordings use the private `tarvx-voice-temp` bucket and a signed browser upload. Flask retrieves the recording server-to-server, validates its audio container, transcribes it, and removes the temporary object after processing. The 8 MiB recording cap, 60-second capture limit, provider selection and explicit fallback flow remain in place. Browser cancellation also requests temporary-object cleanup.

Set `SUPABASE_PUBLISHABLE_KEY` to the project's public publishable key in local development and Vercel. This key is intended for browser use; never use `SUPABASE_KEY` in browser code. The existing server-only `SUPABASE_KEY` remains backend-only.

Abandoned uploads caused by a browser or network disappearing before the cleanup request may remain in the private temporary paths. Periodic orphan cleanup remains a follow-up operational check; no bucket lifecycle policy or scheduled cleanup job has been configured.

These flows are implemented in the feature branch but still require integration tests against a deployed Preview before release.

## Local development

The Flask application continues to serve its original `static/` directory locally. The Vercel preparation step only creates the deployment copy under `public/static/`.
