"""Private, owner-scoped first-send receipts. Status reads never perform recovery writes."""
from uuid import UUID


class ReceiptUnavailable(ValueError):
    pass


def positive(value):
    return type(value) is int and 0 < value <= 9223372036854775807


def receipt_id(raw):
    if not isinstance(raw, str):
        raise ValueError('Invalid request identifier')
    value = UUID(raw)
    if value.version != 4 or str(value) != raw:
        raise ValueError('Invalid request identifier')
    return raw


def find_receipt(db, uid, rid):
    if not positive(uid):
        raise ReceiptUnavailable('Request status unavailable')
    try:
        rows = db.table('conversations').select(
            'id,is_archived,new_chat_request_id,new_chat_request_prompt_id'
        ).eq('user_id', uid).eq('new_chat_request_id', receipt_id(rid)).limit(2).execute().data
        if not isinstance(rows, list) or len(rows) > 1 or any(
            not positive(r.get('id')) or r.get('new_chat_request_id') != rid for r in rows
        ):
            raise ValueError()
        return rows[0] if rows else None
    except Exception:
        raise ReceiptUnavailable('New Chat recovery setup is unavailable. Keep your draft and ask the operator to verify the request-receipt migration.') from None


def bind_prompt(db, uid, cid, rid, pid):
    """Bind the original pending prompt before any provider call; never retry this write."""
    if not all(positive(v) for v in (uid, cid, pid)):
        raise ReceiptUnavailable('Request could not be confirmed')
    rows = db.table('messages').select('id,role,status').eq('conversation_id', cid).eq('id', pid).execute().data
    if len(rows) != 1 or rows[0].get('role') != 'user' or rows[0].get('status') != 'pending':
        raise ReceiptUnavailable('Request could not be confirmed')
    rows = db.table('conversations').update({'new_chat_request_prompt_id': pid}).eq(
        'id', cid).eq('user_id', uid).eq('new_chat_request_id', rid).execute().data
    if not isinstance(rows, list) or len(rows) != 1 or rows[0].get('new_chat_request_prompt_id') != pid:
        raise ReceiptUnavailable('Request could not be confirmed')


def status(db, uid, rid):
    try:
        row = find_receipt(db, uid, rid)
        if row is None:
            return {'state': 'not_found'}
        cid, pid = row['id'], row.get('new_chat_request_prompt_id')
        if not positive(pid):
            return {'state': 'unknown'}
        prompts = db.table('messages').select('id,role,status').eq('conversation_id', cid).eq('id', pid).limit(2).execute().data
        answers = db.table('messages').select('id,status,reply_to_message_id').eq(
            'conversation_id', cid).eq('role', 'ai').eq('reply_to_message_id', pid).neq('content', '').limit(2).execute().data
        if find_receipt(db, uid, rid) != row or len(prompts) != 1 or prompts[0].get('role') != 'user':
            return {'state': 'unknown'}
        state = prompts[0].get('status')
        if state == 'completed' and len(answers) == 1 and positive(answers[0].get('id')) and answers[0].get('status') in (None, 'completed'):
            return dict(state='saved', conversation_id=str(cid), prompt_id=str(pid), view='archived' if row.get('is_archived') is True else 'active')
        if state == 'failed' and not answers:
            return dict(state='failed', conversation_id=str(cid), prompt_id=str(pid), view='archived' if row.get('is_archived') is True else 'active')
        return {'state': 'pending' if state == 'pending' and not answers else 'unknown'}
    except Exception:
        return {'state': 'unknown'}
