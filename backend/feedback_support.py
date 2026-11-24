"""Private, explicit Support submissions. No provider calls or submission read API."""
import re
import uuid

from flask import jsonify, redirect, render_template, request, session
from itsdangerous import URLSafeTimedSerializer, BadData
from postgrest.exceptions import APIError

from backend.dashboard_profile import get_account, safe_preferences
from backend.model_fallback import MODEL_CATALOG

FEATURES = {'chat': 'Chat', 'gemini': 'Gemini response', 'account': 'Login & account',
            'conversations': 'Conversations', 'search': 'Search', 'export': 'Export',
            'dashboard': 'Dashboard', 'appearance': 'Appearance',
            'prompt_assistance': 'Prompt assistance', 'prompt_automation': 'Prompt automation', 'other': 'Other'}
KINDS = {'error', 'feedback', 'suggestion', 'review'}
CODES = {'chat_error', 'outcome_unknown'}
MODEL_FEATURES = {'chat', 'gemini', 'prompt_assistance', 'prompt_automation'}
UNAVAILABLE = 'Support is unavailable. Check the manual Support migration and backend role permissions. Your text has not been cleared; saving was not confirmed.'


def clean_text(value, maximum, label, *, optional=False):
    if not isinstance(value, str) or (not optional and not value.strip()) or len(value) > maximum:
        minimum = 0 if optional else 1
        raise ValueError(f'{label} must contain {minimum}–{maximum} characters.')
    if any(ord(c) < 32 and c not in '\n\r\t' for c in value):
        raise ValueError(f'{label} contains unsupported control characters.')
    try:
        value.encode('utf-8')
    except UnicodeEncodeError:
        raise ValueError(f'{label} contains unsupported characters.') from None
    return value.strip() if optional else value


def browser_info(raw):
    """Keep only a known family and major version, never the raw User-Agent."""
    if not isinstance(raw, str) or len(raw) > 512:
        return {'browser': 'not available', 'os': 'not available', 'build': 'not available'}
    browser = 'not available'
    for pattern, label in [(r'(?:Edg|EdgA|EdgiOS)/(\d{1,4})(?:\.|\s|$)', 'Edge'),
                           (r'(?:OPR)/(\d{1,4})(?:\.|\s|$)', 'Opera'),
                           (r'(?:Firefox|FxiOS)/(\d{1,4})(?:\.|\s|$)', 'Firefox'),
                           (r'(?:Chrome|CriOS)/(\d{1,4})(?:\.|\s|$)', 'Chrome'),
                           (r'Version/(\d{1,4})(?:\.|\s|$).*Safari/', 'Safari')]:
        match = re.search(pattern, raw)
        if match:
            browser = label + ' ' + match.group(1)
            break
    os = 'not available'
    for fragment, family in [('Android', 'Android'), ('iPhone', 'iOS'), ('iPad', 'iPadOS'),
                             ('Windows', 'Windows'), ('Macintosh', 'macOS'), ('CrOS', 'ChromeOS'), ('Linux', 'Linux')]:
        if fragment in raw:
            os = family
            break
    return {'browser': browser, 'os': os, 'build': 'not available'}


def parse_conversation(value):
    if value is None:
        return None
    if not isinstance(value, str) or not value.isascii() or not value.isdecimal() or len(value) > 19:
        raise ValueError('Invalid conversation reference.')
    number = int(value)
    if not 1 <= number <= 9223372036854775807:
        raise ValueError('Invalid conversation reference.')
    return str(number)


def install_support_routes(app, database):
    serializer = URLSafeTimedSerializer(app.secret_key, salt='tarvx-support-submission-v1')

    def owned(cid):
        return bool(database().table('conversations').select('id').eq('id', int(cid)).eq(
            'user_id', session['user_id']).execute().data)

    def token_for(context):
        return serializer.dumps({'user_id': session['user_id'], 'nonce': str(uuid.uuid4()), 'context': context})

    @app.post('/support/context')
    def support_context():
        if 'user_id' not in session:
            return jsonify(error='Please log in again.'), 401
        if request.content_length is None or request.content_length > 2048:
            return jsonify(error='Invalid Support context.'), 400
        if request.is_json:
            data = request.get_json(silent=True)
        elif set(request.form) == {'feature', 'error_code', 'conversation_id', 'model_id', 'csrf_token'}:
            data = {key: request.form.get(key) for key in ('feature', 'error_code', 'conversation_id', 'model_id')}
            data['conversation_id'] = data['conversation_id'] or None
            data['model_id'] = data['model_id'] or None
        else:
            data = None
        if not isinstance(data, dict) or set(data) != {'feature', 'error_code', 'conversation_id', 'model_id'}:
            return jsonify(error='Invalid Support context.'), 400
        try:
            feature, code, model = data['feature'], data['error_code'], data['model_id']
            if not isinstance(feature, str) or feature not in FEATURES or not isinstance(code, str) or code not in CODES:
                raise ValueError('Invalid Support category.')
            cid = parse_conversation(data['conversation_id'])
            if model is not None and (not isinstance(model, str) or model not in MODEL_CATALOG or feature not in MODEL_FEATURES):
                raise ValueError('Invalid model context.')
            if cid and not owned(cid):
                return jsonify(error='Conversation not found. No context was attached.'), 404
        except ValueError as error:
            return jsonify(error=str(error)), 400
        except Exception:
            return jsonify(error='Support context could not be checked. Open Support from the account menu without context.'), 503
        # Render this request's context directly: no shared-session singleton,
        # URL context, storage or cross-tab handoff race.
        context = {**browser_info(request.headers.get('User-Agent', '')), 'feature': feature,
                   'error_code': code, 'conversation_id': cid, 'model_id': model}
        return render_support(context)

    def render_support(context):
        try:
            account = get_account(database(), session['user_id'])
        except Exception:
            return 'Support is unavailable. Your account could not be checked. Please try later.', 503
        if not account:
            return 'Please log in again.', 401
        return render_template('support.html', preferences=safe_preferences(account),
            features=FEATURES, support_config={'context': context, 'userId': session['user_id'],
                'token': token_for(context)})

    @app.get('/support')
    def support_page():
        if 'user_id' not in session:
            return redirect('/login')
        return render_support(browser_info(request.headers.get('User-Agent', '')))

    @app.post('/support/submissions')
    def submit_support():
        if 'user_id' not in session:
            return jsonify(error='Please log in again.'), 401
        if request.content_length is None or request.content_length > 32768:
            return jsonify(error='Support request is too large.'), 413
        data = request.get_json(silent=True)
        required = {'kind', 'title', 'details', 'feature', 'rating', 'include_diagnostics', 'include_conversation', 'submission_token'}
        if not isinstance(data, dict) or set(data) != required:
            return jsonify(error='Send only the supported submission fields.'), 400
        try:
            kind = data['kind']
            if not isinstance(kind, str) or kind not in KINDS:
                raise ValueError('Choose a supported submission category.')
            title = clean_text(data['title'], 120, 'Title')
            details = clean_text(data['details'], 3000, 'Details', optional=True)
            feature, rating = data['feature'], data['rating']
            if kind == 'error':
                if not isinstance(feature, str) or feature not in FEATURES or rating is not None:
                    raise ValueError('Choose the affected feature; error reports cannot include a rating.')
            elif feature is not None:
                raise ValueError('Affected feature is only available for error reports.')
            if kind == 'review':
                if type(rating) is not int or not 1 <= rating <= 5:
                    raise ValueError('Choose an integer rating of 1–5 stars.')
            elif rating is not None:
                raise ValueError('Only app reviews can include a rating.')
            if type(data['include_diagnostics']) is not bool or type(data['include_conversation']) is not bool:
                raise ValueError('Choose valid diagnostic consent options.')
            if kind != 'error' and (data['include_diagnostics'] or data['include_conversation']):
                raise ValueError('Diagnostics are only available for error reports.')
            token = data['submission_token']
            if not isinstance(token, str) or len(token) > 4096:
                raise ValueError('This form is invalid or expired. Open a new Support form.')
            try:
                ticket = serializer.loads(token, max_age=86400)
                if ticket['user_id'] != session['user_id']:
                    raise BadData('Wrong account')
                nonce = str(uuid.UUID(ticket['nonce']))
                context = ticket['context']
            except (BadData, ValueError, KeyError, TypeError):
                raise ValueError('This form is invalid or expired. Open a new Support form.') from None
            diagnostics = None
            if kind == 'error' and data['include_diagnostics']:
                diagnostics = {key: context[key] for key in ('browser', 'os', 'build')}
                diagnostics['feature'] = feature
                if context.get('error_code') in CODES:
                    diagnostics['error_code'] = context['error_code']
                if feature in MODEL_FEATURES and context.get('model_id') in MODEL_CATALOG:
                    diagnostics['model_id'] = context['model_id']
                if data['include_conversation'] and context.get('conversation_id'):
                    cid = parse_conversation(context['conversation_id'])
                    if not owned(cid):
                        return jsonify(error='Conversation not found. Remove its reference or open a new Support form.'), 404
                    diagnostics['conversation_id'] = cid
            elif data['include_conversation']:
                raise ValueError('Enable diagnostics before including a conversation reference.')
        except ValueError as error:
            return jsonify(error=str(error)), 400
        except Exception:
            return jsonify(error=UNAVAILABLE), 503
        try:
            result = database().rpc('tarvx_submit_support', {'p_user_id': session['user_id'], 'p_nonce': nonce,
                'p_kind': kind, 'p_title': title, 'p_details': details, 'p_feature': feature,
                'p_rating': rating, 'p_diagnostics': diagnostics}).execute().data
            if not isinstance(result, dict) or not isinstance(result.get('id'), str):
                raise ValueError('Unconfirmed insert')
            reference = str(uuid.UUID(result['id']))
        except APIError as error:
            if error.code == 'P0001' and error.message == 'tarvx_support_rate_limited':
                response = jsonify(error='You can submit up to five reports or feedback items per hour. Please try later.')
                response.status_code = 429
                response.headers['Retry-After'] = '3600'
                return response
            if error.code == 'P0001' and error.message == 'tarvx_support_user_unavailable':
                return jsonify(error='Please log in again.'), 401
            if error.code == 'P0001' and error.message == 'tarvx_support_nonce_reused':
                return jsonify(error='This form already saved a different submission. Open a new Support form for another item.'), 409
            if error.code == 'P0001' and error.message == 'tarvx_support_conversation_unavailable':
                return jsonify(error='Conversation not found. Remove its reference or open a new Support form.'), 404
            return jsonify(error=UNAVAILABLE), 503
        except Exception:
            return jsonify(error=UNAVAILABLE), 503
        return jsonify(reference=reference, message='Submission saved. This confirms receipt only; no review or response is promised.')
