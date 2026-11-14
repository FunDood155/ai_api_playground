"""Conversation-owned Tools configuration; execution remains in the browser."""
from flask import jsonify, request, session
from prompt_assistance import valid_prompt


def default_tools():
    return {'quick_prompts': [], 'auto_repeat': {'prompt': '', 'count': 1, 'retry_once': False}}


def validate_tools(data):
    if not isinstance(data, dict) or set(data) != {'quick_prompts', 'auto_repeat'}:
        raise ValueError('Send valid Tools settings.')
    quick, auto = data['quick_prompts'], data['auto_repeat']
    if not isinstance(quick, list) or len(quick) > 5:
        raise ValueError('Save at most five Quick Prompts.')
    clean = []
    for entry in quick:
        if not isinstance(entry, dict) or set(entry) != {'label', 'prompt'}:
            raise ValueError('Each Quick Prompt needs a label and message.')
        label = entry['label']
        if (not isinstance(label, str) or not label.strip() or len(label) > 40 or
                any(ord(c) < 32 for c in label) or not valid_prompt(label)):
            raise ValueError('Use a label of 1–40 characters.')
        if not valid_prompt(entry['prompt']):
            raise ValueError('Quick Prompt messages must contain 1–32,000 characters.')
        clean.append({'label': label.strip(), 'prompt': entry['prompt'].strip()})
    if not isinstance(auto, dict) or set(auto) != {'prompt', 'count', 'retry_once'}:
        raise ValueError('Send valid Auto Repeat settings.')
    if auto['prompt'] != '' and not valid_prompt(auto['prompt']):
        raise ValueError('Use an Auto Repeat message of at most 32,000 characters.')
    if type(auto['count']) is not int or not 1 <= auto['count'] <= 15 or type(auto['retry_once']) is not bool:
        raise ValueError('Choose 1–15 repetitions and a valid retry preference.')
    return {'quick_prompts': clean, 'auto_repeat': {
        'prompt': auto['prompt'].strip(), 'count': auto['count'], 'retry_once': auto['retry_once']}}


def transient_repeat_failure(error):
    """Only explicit temporary service rejection, never quota/timeout/transport.

    Caller must additionally confirm the original prompt was marked failed and
    that completion was never attempted. Mixed/unknown failures fail closed.
    """
    return (error.reason == 'api_error' and bool(error.attempts) and
            all(a.get('result') == 'error' and a.get('status_code') == 503 for a in error.attempts))


def install_prompt_automation_routes(app, database):
    @app.route('/conversation/<int:conversation_id>/tools', methods=['GET', 'POST'])
    def conversation_tools(conversation_id):
        if 'user_id' not in session:
            return jsonify(error='Please log in again.'), 401
        data = None
        if request.method == 'POST':
            if request.content_length is None or request.content_length > 262144:
                return jsonify(error='Tools settings are too large.'), 413
            try:
                data = validate_tools(request.get_json(silent=True))
            except ValueError as error:
                return jsonify(error=str(error)), 400
        try:
            # Check ownership before selecting configuration (also for missing schema).
            owned = database().table('conversations').select('id').eq('id', conversation_id).eq(
                'user_id', session['user_id']).execute().data
            if not owned:
                return jsonify(error='Conversation not found.'), 404
            if data is None:
                rows = database().table('conversations').select('prompt_tools').eq('id', conversation_id).eq(
                    'user_id', session['user_id']).execute().data
            else:
                rows = database().table('conversations').update({'prompt_tools': data}).eq(
                    'id', conversation_id).eq('user_id', session['user_id']).execute().data
            if not rows:
                return jsonify(error='Conversation not found.'), 404
            if 'prompt_tools' not in rows[0]:
                raise ValueError('Schema unavailable')
            settings = validate_tools(rows[0]['prompt_tools'])
        except Exception:
            return jsonify(error='Tools settings are unavailable. Check the manual Tools migration and database access; your chat and draft are unchanged.'), 503
        return jsonify(settings=settings)
