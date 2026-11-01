"""Loopback-only disposable fake app for optional browser tests. No real services."""
import argparse
import json
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'tests')]
from support import load_test_app
from test_security import SecurityDatabase
from werkzeug.security import generate_password_hash
from werkzeug.serving import make_server, WSGIRequestHandler


class QuietHandler(WSGIRequestHandler):
    def log(self, *args, **kwargs):
        pass


def create_app():
    module = load_test_app()
    db = SecurityDatabase()
    db.records['users'][0]['password_hash'] = generate_password_hash('offline-browser-only')
    db.records['conversations'] = [dict(id=1,user_id=1,title='Synthetic chat',created_at='2026-10-23T10:00:00Z',
        model_id='gemini-3.6-flash',fallback_mode='off',fallback_models=[])]
    db.records['messages'] = [dict(id=1,conversation_id=1,role='user',content='Synthetic saved prompt',
        status='completed',created_at='2026-10-23T10:00:00Z'),dict(id=2,conversation_id=1,role='ai',
        content='Synthetic saved reply',status=None,created_at='2026-10-23T10:00:01Z')]
    module.supabase = db
    chat = Mock()
    chat.send_message.return_value = SimpleNamespace(text='Synthetic **browser reply**',model_version='offline',usage_metadata=None)
    module.client.chats.create.return_value = chat
    module.client.models.generate_content.return_value = SimpleNamespace(text='Synthetic Browser Chat Title')
    return module.app


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port',type=int,default=0)
    args = parser.parse_args()
    server = make_server('127.0.0.1', args.port, create_app(), threaded=True, request_handler=QuietHandler)
    print(json.dumps({'url':f'http://127.0.0.1:{server.server_port}'}),flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
