"""Account- and conversation-owned Tools settings. Execution stays in the browser."""
from flask import jsonify, request, session
from backend.prompt_assistance import valid_prompt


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
    global_table = 'tarvx_global_prompt_tools'

    @app.after_request
    def private_tools_response(response):
        if request.endpoint in {'conversation_tools', 'global_prompt_tools'}:
            response.headers['Cache-Control'] = 'private, no-store'
        return response

    def settings_request(conversation_id=None):
        uid = session.get('user_id')
        if type(uid) is not int or not 1 <= uid <= 9223372036854775807:
            return jsonify(error='Please log in again.'), 401

        data = None
        if request.method == 'POST':
            if request.content_length is None or request.content_length > 262144:
                return jsonify(error='Tools settings are too large.'), 413
            try:
                data = validate_tools(request.get_json(silent=True))
            except ValueError as error:
                return jsonify(error=str(error)), 400

        local = conversation_id is not None
        try:
            db = database()
            if local:
                authorized = db.table('conversations').select('id').eq(
                    'id', conversation_id).eq('user_id', uid).limit(1).execute().data
                if not isinstance(authorized, list):
                    raise ValueError('Unconfirmed conversation ownership')
                if not authorized:
                    return jsonify(error='Conversation not found.'), 404
                if data is None:
                    rows = db.table('conversations').select('prompt_tools').eq(
                        'id', conversation_id).eq('user_id', uid).limit(1).execute().data
                else:
                    rows = db.table('conversations').update({'prompt_tools': data}).eq(
                        'id', conversation_id).eq('user_id', uid).execute().data
                if rows == []:
                    return jsonify(error='Conversation not found.'), 404
            else:
                rows = db.table(global_table).select('prompt_tools').eq('user_id', uid).limit(1).execute().data
                if rows == []:
                    if data is None:
                        return jsonify(settings=default_tools())
                    # An insert racing another tab can fail. Never retry an uncertain write.
                    rows = db.table(global_table).insert({'user_id': uid, 'prompt_tools': data}).execute().data
                elif data is not None:
                    if not isinstance(rows, list) or len(rows) != 1:
                        raise ValueError('Unconfirmed Global settings')
                    validate_tools(rows[0]['prompt_tools'])
                    rows = db.table(global_table).update({'prompt_tools': data}).eq('user_id', uid).execute().data

            if not isinstance(rows, list) or len(rows) != 1:
                raise ValueError('Unconfirmed settings')
            settings = validate_tools(rows[0]['prompt_tools'])
            if data is not None and settings != data:
                raise ValueError('Unconfirmed save')
        except Exception:
            scope = 'This Chat' if local else 'Global'
            if data is not None:
                return jsonify(error=f'{scope} save could not be confirmed. Check the manual Tools migration and reload settings before trying again.'), 503
            return jsonify(error=f'{scope} settings are unavailable. Check the manual Tools migration and database access.'), 503
        return jsonify(settings=settings)

    @app.route('/conversation/<int:conversation_id>/tools', methods=['GET', 'POST'])
    def conversation_tools(conversation_id):
        return settings_request(conversation_id)

    @app.route('/account/prompt-tools', methods=['GET', 'POST'])
    def global_prompt_tools():
        return settings_request()
