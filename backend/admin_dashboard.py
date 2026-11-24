"""Read-only admin authorization and bounded, metadata-only reporting.

No credential, message content, conversation title or private-file query belongs
here. Call load_admin only after authoritative per-request authorization.
"""
from collections import Counter
from datetime import datetime, timedelta, timezone
import re

from backend.dashboard_metrics import utc_datetime
from backend.feedback_support import FEATURES, CODES
from backend.model_fallback import MODEL_CATALOG

PAGE_SIZE = 20
FETCH_SIZE = 500
MAX_ROWS = 20000  # Per metadata table; exceed it => unavailable, never a partial total.
USER_COLUMNS = 'id,username,display_name,created_at'
SUPPORT_META = 'id,user_id,kind,rating,status,created_at'
SUPPORT_COLUMNS = SUPPORT_META + ',title,details,feature,diagnostics'
KINDS = {'error': 'Error report', 'feedback': 'General feedback',
         'suggestion': 'Feature suggestion', 'review': 'App review'}


class AdminUnavailable(Exception):
    """Safe public error; upstream exceptions are neither rendered nor logged."""


def positive_id(value):
    if type(value) is int:
        return value if 0 < value <= 9223372036854775807 else None
    if isinstance(value, str) and re.fullmatch(r'[1-9][0-9]{0,18}', value):
        parsed = int(value)
        return parsed if parsed <= 9223372036854775807 else None
    return None


def admin_allowlist(value):
    if not isinstance(value, str):
        return set()
    ids = set()
    for token in value.split(','):
        token = token.strip()
        if not token.isascii() or not token.isdecimal():
            return set()
        user_id = positive_id(token.lstrip('0'))
        if user_id is None:
            return set()
        ids.add(user_id)
    return ids


def authorized_account(db, session_id, configured_id, configured_ids=None):
    """Check private configuration and the current database identity."""
    if type(session_id) is not int:
        return None
    legacy = configured_ids is None
    if legacy:
        if session_id != positive_id(configured_id):
            return None
    elif session_id not in admin_allowlist(configured_ids):
        return None
    try:
        rows = db.table('users').select(
            'id,username,display_name,created_at,appearance'
        ).eq('id', session_id).limit(2).execute().data
        if (not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict) or
                type(rows[0].get('id')) is not int or rows[0]['id'] != session_id or
                (legacy and rows[0].get('username') != 'dk')):
            return None
        return rows[0]
    except Exception:
        return None


def _count(response):
    count = response.count
    if type(count) is not int or count < 0:
        raise AdminUnavailable()
    return count


def read_metadata(db, table, columns):
    """Stable ID pages, exact counts, hard budget and no silent server row cap.

    These independent SELECTs are not an MVCC snapshot. Reject detectable changes
    (count, duplicate IDs, incomplete pages); describe reports as stored records,
    never as an audit ledger or live presence.
    """
    rows, total, seen = [], None, set()
    while total is None or len(rows) < total:
        response = db.table(table).select(columns, count='exact').order('id').range(
            len(rows), len(rows) + FETCH_SIZE - 1).execute()
        count = _count(response)
        if count > MAX_ROWS or (total is not None and count != total):
            raise AdminUnavailable()
        total = count
        page = response.data
        if not isinstance(page, list) or len(page) != min(FETCH_SIZE, total - len(rows)):
            raise AdminUnavailable()
        for row in page:
            if not isinstance(row, dict) or row.get('id') is None or row['id'] in seen:
                raise AdminUnavailable()
            seen.add(row['id'])
        rows.extend(page)
    return rows


def page_number(value, total):
    # Bound both parsing and offsets; invalid or oversized pages safely use page 1.
    page = int(value) if isinstance(value, str) and re.fullmatch(r'[1-9][0-9]{0,5}', value) else 1
    pages = max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE)
    return min(page, pages), pages


def stamp(value):
    dt = utc_datetime(value)
    return dt.strftime('%Y-%m-%d %H:%M:%S UTC') if dt else 'Unknown / unavailable'


def safe_diagnostics(raw):
    """Project only recognized consent-limited values, never arbitrary JSON/UA."""
    if not isinstance(raw, dict):
        return {}
    result = {}
    browser = raw.get('browser')
    if isinstance(browser, str) and re.fullmatch(r'(Chrome|Edge|Firefox|Opera|Safari) [0-9]{1,4}|not available', browser):
        result['Browser'] = browser
    if raw.get('os') in ('Android', 'iOS', 'iPadOS', 'Windows', 'macOS', 'ChromeOS', 'Linux', 'not available'):
        result['OS'] = raw['os']
    if raw.get('build') == 'not available':
        result['Build'] = 'not available'
    if isinstance(raw.get('feature'), str) and raw['feature'] in FEATURES:
        result['Affected feature'] = FEATURES[raw['feature']]
    if isinstance(raw.get('error_code'), str) and raw['error_code'] in CODES:
        result['Category'] = raw['error_code']
    if isinstance(raw.get('model_id'), str) and raw['model_id'] in MODEL_CATALOG:
        result['Selected model (not proof of responder)'] = MODEL_CATALOG[raw['model_id']]['label']
    if isinstance(raw.get('conversation_id'), str) and positive_id(raw['conversation_id']):
        result['Opted-in conversation reference'] = raw['conversation_id']
    return result


def activity_rows(users, conversations, messages, now, days):
    owners = {c['id']: c['user_id'] for c in conversations if c.get('user_id') in users}
    monday = now.date() - timedelta(days=now.weekday())
    start = now.date() - timedelta(days=days - 1)
    daily, weekly = {}, {}
    def bucket():
        return dict(prompts=0, responses=0, failed=0, pending=0, new_users=0, active=set())
    for age in range(days):
        daily[start + timedelta(days=age)] = bucket()
    for age in range(7, -1, -1):
        weekly[monday - timedelta(weeks=age)] = bucket()
    unknown_times = 0
    for message in messages:
        owner = owners.get(message.get('conversation_id'))
        role = message.get('role')
        if owner is None or role not in ('user', 'ai'):
            continue
        dt = utc_datetime(message.get('created_at'))
        if dt is None:
            unknown_times += 1
            continue
        if dt > now:
            continue
        day = dt.date()
        week = day - timedelta(days=day.weekday())
        for target in (daily.get(day), weekly.get(week)):
            if target is None:
                continue
            if role == 'user':
                target['prompts'] += 1
                target['active'].add(owner)
                target['failed'] += message.get('status') == 'failed'
                target['pending'] += message.get('status') == 'pending'
            else:
                target['responses'] += 1
    unknown_registrations = 0
    for user in users.values():
        dt = utc_datetime(user.get('created_at'))
        if dt is None:
            unknown_registrations += 1
            continue
        if dt > now:
            continue
        day = dt.date()
        week = day - timedelta(days=day.weekday())
        for target in (daily.get(day), weekly.get(week)):
            if target is not None:
                target['new_users'] += 1
    def finish(items, weekly=False):
        result = []
        for day, data in reversed(list(items.items())):
            result.append({**data, 'active': len(data['active']), 'date': day.isoformat(),
                           'end': (day + timedelta(days=6)).isoformat() if weekly else None})
        return result
    active = set().union(*(d['active'] for d in daily.values()))
    summary = {key: sum(d[key] for d in daily.values())
               for key in ('prompts', 'responses', 'failed', 'pending', 'new_users')}
    summary['active'] = len(active)
    return dict(daily=finish(daily), weekly=finish(weekly, True), summary=summary,
                unknown_times=unknown_times, unknown_registrations=unknown_registrations,
                start=start.isoformat(), end=now.date().isoformat(), days=days)


MAX_ACTIVITY_MONTHS = 600  # Bound calendar expansion as well as metadata reads.


def lifetime_activity(users, conversations, messages, now):
    """Exact saved-record totals; UTC monthly buckets only for usable dates.

    Undated/future-dated saved prompts still count in lifetime totals, but never
    invent a date for them. The independent eight-week report stays unchanged.
    """
    activity = activity_rows(users, conversations, messages, now, 30)
    owners = {c['id']: c['user_id'] for c in conversations if c.get('user_id') in users}
    summary = dict(prompts=0, responses=0, failed=0, pending=0, new_users=0)
    active, months, known_dates = set(), {}, []
    future_times = 0
    def month_bucket(dt):
        key = dt.year * 12 + dt.month - 1
        known_dates.append(dt.date())
        return months.setdefault(key, dict(prompts=0, responses=0, failed=0, pending=0, new_users=0, active=set()))
    for row in messages:
        owner = owners.get(row.get('conversation_id'))
        if owner is None or row.get('role') not in ('user', 'ai'):
            continue
        prompt = row['role'] == 'user'
        summary['prompts' if prompt else 'responses'] += 1
        if prompt:
            active.add(owner)
            summary['failed'] += row.get('status') == 'failed'
            summary['pending'] += row.get('status') == 'pending'
        dt = utc_datetime(row.get('created_at'))
        if dt is None:
            continue
        if dt > now:
            future_times += 1
            continue
        target = month_bucket(dt)
        target['prompts' if prompt else 'responses'] += 1
        if prompt:
            target['active'].add(owner)
            target['failed'] += row.get('status') == 'failed'
            target['pending'] += row.get('status') == 'pending'
    for user in users.values():
        dt = utc_datetime(user.get('created_at'))
        if dt is not None and dt <= now:
            month_bucket(dt)['new_users'] += 1
            summary['new_users'] += 1
    summary['active'] = len(active)
    rows = []
    start = min(known_dates) if known_dates else None
    if start is not None:
        first = start.year * 12 + start.month - 1
        last = now.year * 12 + now.month - 1
        if last - first + 1 > MAX_ACTIVITY_MONTHS:
            raise AdminUnavailable()
        for key in range(last, first - 1, -1):
            values = months.get(key, dict(prompts=0, responses=0, failed=0, pending=0, new_users=0, active=set()))
            rows.append(dict(values, active=len(values['active']), date=f'{key // 12:04d}-{key % 12 + 1:02d}-01', end=None))
    activity.update(summary=summary, daily=[], monthly=rows, days=None,
                    start=start.isoformat() if start else None, future_times=future_times)
    return activity


def _submission_page(db, metadata, users, requested_page):
    ordered = sorted(metadata, key=lambda r: (r.get('created_at') or '', r['id']), reverse=True)
    page, pages = page_number(requested_page, len(ordered))
    selected = ordered[(page - 1) * PAGE_SIZE:page * PAGE_SIZE]
    records = []
    if selected:
        response = db.table('support_submissions').select(SUPPORT_COLUMNS, count='exact').in_(
            'id', [r['id'] for r in selected]).order('id').range(0, PAGE_SIZE - 1).execute()
        if _count(response) != len(selected) or not isinstance(response.data, list) or len(response.data) != len(selected):
            raise AdminUnavailable()
        by_id = {r['id']: r for r in response.data}
        if len(by_id) != len(selected):
            raise AdminUnavailable()
        for meta in selected:
            row = by_id.get(meta['id'])
            if row is None or any(row.get(k) != meta.get(k) for k in SUPPORT_META.split(',')):
                raise AdminUnavailable()
            user = users.get(row.get('user_id'), {})
            records.append({k: row.get(k) for k in ('id', 'user_id', 'kind', 'title', 'details', 'rating', 'status')} | {
                'username': user.get('username', 'Unavailable account'), 'created': stamp(row.get('created_at')),
                'feature': FEATURES.get(row.get('feature'), 'Unknown / unavailable') if row.get('kind') == 'error' else None,
                'diagnostics': safe_diagnostics(row.get('diagnostics')) if row.get('kind') == 'error' else {}})
    return dict(rows=records, page=page, pages=pages, total=len(ordered))


def load_admin(db, args, now=None):
    """All-or-unavailable result: SELECT privileges/schema failures reveal no raw errors.

    This internal helper is used only by the guarded dashboard route; no read API
    or mutating endpoint is installed.
    """
    try:
        now = now or datetime.now(timezone.utc)
        user_rows = read_metadata(db, 'users', USER_COLUMNS)
        users = {r['id']: r for r in user_rows}
        conversations = read_metadata(db, 'conversations', 'id,user_id')
        messages = read_metadata(db, 'messages', 'id,conversation_id,role,status,created_at')
        submissions = read_metadata(db, 'support_submissions', SUPPORT_META)
        lifetime = args.get('admin_range') == 'all'
        days = 7 if args.get('admin_range') == '7' else 30
        activity = lifetime_activity(users, conversations, messages, now) if lifetime else activity_rows(users, conversations, messages, now, days)
        activity.update(lifetime=lifetime, range_key='all' if lifetime else str(days))
        conversation_counts = Counter(c.get('user_id') for c in conversations)
        owners = {c['id']: c.get('user_id') for c in conversations}
        prompt_counts, last_prompt = Counter(), {}
        for message in messages:
            uid = owners.get(message.get('conversation_id'))
            if uid not in users or message.get('role') != 'user':
                continue
            prompt_counts[uid] += 1
            dt = utc_datetime(message.get('created_at'))
            if dt is not None and (uid not in last_prompt or dt > last_prompt[uid]):
                last_prompt[uid] = dt
        page, pages = page_number(args.get('users_page'), len(users))
        directory = []
        for uid in sorted(users)[(page - 1) * PAGE_SIZE:page * PAGE_SIZE]:
            row = users[uid]
            directory.append(dict(id=uid, username=row.get('username'), display_name=row.get('display_name'),
                created=stamp(row.get('created_at')), conversations=conversation_counts[uid], prompts=prompt_counts[uid],
                last_prompt=stamp(last_prompt[uid]) if uid in last_prompt else
                    ('Timestamp unavailable' if prompt_counts[uid] else 'No recorded prompts')))
        kind = args.get('support_kind')
        if kind not in ('error', 'feedback', 'suggestion'):
            kind = 'all'
        support = [r for r in submissions if r.get('kind') in ('error', 'feedback', 'suggestion') and
                   (kind == 'all' or r['kind'] == kind)]
        reviews = [r for r in submissions if r.get('kind') == 'review']
        ratings = Counter(r.get('rating') for r in reviews if type(r.get('rating')) is int and 1 <= r['rating'] <= 5)
        valid_ratings = sum(ratings.values())
        return dict(available=True, generated=stamp(now), activity=activity,
            total_users=len(users), total_conversations=sum(conversation_counts[u] for u in users),
            users=dict(rows=directory, total=len(users), page=page, pages=pages),
            support=_submission_page(db, support, users, args.get('support_page')), support_kind=kind,
            support_counts={k: sum(r.get('kind') == k for r in submissions) for k in KINDS},
            reviews=_submission_page(db, reviews, users, args.get('reviews_page')),
            ratings={n: ratings[n] for n in range(5, 0, -1)}, valid_ratings=valid_ratings,
            unrated=len(reviews) - valid_ratings,
            average=round(sum(n * v for n, v in ratings.items()) / valid_ratings, 2) if valid_ratings else None)
    except Exception:
        return dict(available=False)
