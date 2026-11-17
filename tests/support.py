"""Hermetic application loader for offline unit and browser fixtures."""
import importlib.util
import os
from pathlib import Path
from unittest.mock import patch


def load_test_app(environment=None):
    """Import only with synthetic configuration and mocked SDK constructors.

    Explicit overrides let configuration tests exercise startup validation without
    inheriting a developer's APP_ENV, RPC selector, proxy or credentials.
    """
    path = Path(__file__).resolve().parents[1] / 'app.py'
    spec = importlib.util.spec_from_file_location('theme_test_app', path)
    module = importlib.util.module_from_spec(spec)
    values = {
        'GEMINI_API_KEY': 'offline', 'SUPABASE_URL': 'https://offline.invalid',
        'SUPABASE_KEY': 'offline', 'FLASK_SECRET_KEY': 'offline-test-only',
        'APP_ENV': 'testing', 'AI_COMPLETION_RPC': 'complete_ai_prompt_with_model',
    }
    values.update(environment or {})
    with patch('dotenv.load_dotenv'), patch('google.genai.Client'), \
         patch('supabase.create_client'), patch.dict(os.environ, values, clear=True):
        spec.loader.exec_module(module)
    module.app.template_folder = str(path.parent / 'templates')
    module.app.static_folder = str(path.parent / 'static')
    module.app.config.update(TESTING=True)
    module.key_service.database = lambda: LegacyKeyDatabase()
    module.key_service.environment = dict(values)  # Never consult restored host secrets in offline tests.
    return module

class LegacyKeyDatabase:
    """Old fixture schemas intentionally do not contain the new optional table."""
    def table(self, name):
        if name != 'tarvx_provider_keys':
            raise AssertionError('Unexpected key-service table')
        from postgrest.exceptions import APIError
        raise APIError({'code':'PGRST205','message':'Synthetic optional table absent'})


def routing_fields(module, uid=1, client=None):
    """Explicit current snapshots for intentional sends; negatives still reach the server."""
    if client is not None:
        with client.session_transaction() as session:uid=session['user_id']
    # Fixture preparation is not part of the HTTP request under observation.
    queries=getattr(module.supabase,'queries',None)
    count=len(queries) if queries is not None else 0
    try:
        keys=module.key_service.read(uid)
        try:
            route=module.global_routing.read(uid)
            try:order=module.global_routing.order(route,keys)
            except ValueError:order=[]
            revision=route['revision']
        except ValueError:
            revision=1;order=[]
        return dict(routing_revision=revision,credential_revision=keys.revision,confirmed_models=order)
    finally:
        if queries is not None:del queries[count:]
