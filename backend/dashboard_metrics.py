"""User-scoped dashboard data retrieval and pure analytics.

Dashboard reports do not store prompt/response text or make Gemini calls.
Attempt durations are model-call milliseconds, NOT complete browser latency.
"""
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone

def activity_date(value):
    """Display the stored UTC day or ISO week without changing report data."""
    try:
        if "-W" not in value:
            return date.fromisoformat(value).strftime("%a, %d %b %Y")
        year, week = value.split("-W")
        monday = date.fromisocalendar(int(year), int(week), 1)
        sunday = monday + timedelta(days=6)
        start_format = ("%d %b %Y" if monday.year != sunday.year else
                        "%d %b" if monday.month != sunday.month else "%d")
        return monday.strftime(start_format) + "–" + sunday.strftime("%d %b %Y")
    except (TypeError, ValueError, OverflowError):
        return "Unavailable"


PAGE_SIZE = 500
MESSAGE_COLUMNS = (
    "id,conversation_id,role,status,created_at,"
    "ai_model_id,ai_preferred_model_id,ai_model_attempts,ai_model_usage"
)
CONVERSATION_COLUMNS = "id,title,created_at,model_id"


def utc_datetime(value):
    if not value:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        try:
            dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def window_from_args(args, now=None):
    """A half-open UTC window, with an equally long preceding period."""
    now = now or datetime.now(timezone.utc)
    today = now.date()
    preset = args.get("range", "30")
    if preset in ("7", "30", "90"):
        days = int(preset)
        start_date = today - timedelta(days=days - 1)
        end_exclusive = today + timedelta(days=1)
        label = "Last " + preset + " days"
    elif preset == "all":
        return {"key": "all", "start": None, "end": None, "previous_start": None,
                "label": "All time", "from": "", "to": ""}
    elif preset == "custom":
        try:
            start_date = date.fromisoformat(args.get("from", ""))
            end_date = date.fromisoformat(args.get("to", ""))
        except ValueError as exc:
            raise ValueError("Choose valid From and To dates.") from exc
        if end_date < start_date or end_date > today or (end_date - start_date).days > 3650:
            raise ValueError("Choose a valid range within the last ten years.")
        end_exclusive = end_date + timedelta(days=1)
        label = start_date.isoformat() + " – " + end_date.isoformat()
    else:
        raise ValueError("Unsupported dashboard date filter.")
    start = datetime.combine(start_date, time.min, tzinfo=timezone.utc)
    end = datetime.combine(end_exclusive, time.min, tzinfo=timezone.utc)
    return {"key": preset, "start": start, "end": end,
            "previous_start": start - (end - start), "label": label,
            "from": start_date.isoformat(), "to": (end_exclusive - timedelta(days=1)).isoformat()}


def in_window(value, window):
    dt = utc_datetime(value)
    return dt is not None and (window["start"] is None or window["start"] <= dt < window["end"])


def fetch_pages(make_query):
    """Paginate beyond the Supabase/PostgREST default row limit."""
    rows = []
    start = 0
    while True:
        page = make_query().range(start, start + PAGE_SIZE - 1).execute().data or []
        rows.extend(page)
        if len(page) < PAGE_SIZE:
            return rows
        start += PAGE_SIZE


def load_user_history(db, user_id):
    # Scope conversations first; every message read is restricted to those IDs.
    conversations = fetch_pages(
        lambda: db.table("conversations").select(CONVERSATION_COLUMNS)
        .eq("user_id", user_id).order("id")
    )
    messages = []
    ids = [row["id"] for row in conversations]
    for offset in range(0, len(ids), 80):
        group = ids[offset:offset + 80]
        messages.extend(fetch_pages(
            lambda group=group: db.table("messages").select(MESSAGE_COLUMNS)
            .in_("conversation_id", group).order("id")
        ))
    return conversations, messages


def number(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0 else None


def usage_for(message):
    raw = message.get("ai_model_usage")
    raw = raw if isinstance(raw, dict) else {}
    return {
        "input": number(raw.get("prompt_token_count")),
        "output": number(raw.get("candidates_token_count")),
        "thoughts": number(raw.get("thoughts_token_count")),
        "total": number(raw.get("total_token_count")),
    }


def attempts_for(message):
    attempts = message.get("ai_model_attempts")
    if not isinstance(attempts, list):
        return []
    return [a for a in attempts if isinstance(a, dict)]


def request_elapsed(attempts):
    values = [number(a.get("elapsed_ms")) for a in attempts]
    return sum(values) if values and all(v is not None for v in values) else None


def avg(values):
    vals = [v for v in values if v is not None]
    return round(sum(vals) / len(vals), 1) if vals else None


def iso_date(value):
    dt = utc_datetime(value)
    return dt.date().isoformat() if dt else None


def period_comparison(current, previous):
    if previous == 0:
        return None
    return round((current - previous) * 100 / previous, 1)


def build_dashboard(conversations, messages, window, model_labels, now=None):
    """Generate account activity, model/usage analytics, and safe export rows."""
    now = now or datetime.now(timezone.utc)
    selected = [m for m in messages if in_window(m.get("created_at"), window)]
    selected_conversations = [c for c in conversations if in_window(c.get("created_at"), window)]
    users = [m for m in selected if m.get("role") == "user"]
    ai = [m for m in selected if m.get("role") == "ai"]
    failed = [m for m in users if m.get("status") == "failed"]
    pending = [m for m in users if m.get("status") == "pending"]

    model_counts, preferred_counts = Counter(), Counter()
    model_elapsed = defaultdict(list)
    request_durations, all_attempt_durations = [], []
    backup_counts = Counter()
    total_attempts = failed_attempts = multi_attempt = rescued = fallback_switches = 0
    token_totals = defaultdict(int)
    token_coverage = Counter()
    model_tokens = defaultdict(lambda: defaultdict(int))
    model_token_coverage = Counter()
    daily_requests = Counter(iso_date(m["created_at"]) for m in users if iso_date(m.get("created_at")))
    daily_tokens = Counter()
    daily_token_known = Counter()
    daily_ai_count = Counter(iso_date(m.get("created_at")) for m in ai)
    daily_response = defaultdict(list)
    day_conversations = Counter(iso_date(c["created_at"]) for c in selected_conversations if iso_date(c.get("created_at")))
    report_rows = []
    attempt_rows = []

    # AI replies have attempt/usage metadata; failed user prompts can have attempts.
    tracked = [(m, True) for m in ai] + [(m, False) for m in failed]
    for m, succeeded in tracked:
        attempts = attempts_for(m)
        request_ms = request_elapsed(attempts)
        model_id = m.get("ai_model_id") if succeeded else None
        preferred = m.get("ai_preferred_model_id")
        if succeeded:
            model_counts[model_id or "unknown"] += 1
            if preferred:
                preferred_counts[preferred] += 1
            if request_ms is not None:
                request_durations.append(request_ms)
                key = iso_date(m.get("created_at"))
                if key:
                    daily_response[key].append(request_ms)
        elif preferred:
            preferred_counts[preferred] += 1

        if attempts:
            total_attempts += len(attempts)
            multi_attempt += int(len(attempts) > 1)
            rescued += int(succeeded and len(attempts) > 1)
            for index, attempt in enumerate(attempts):
                # Count real model switches; repeated attempts on one model are not fallback.
                if index:
                    previous_model = attempts[index - 1].get("model_id")
                    attempt_model = attempt.get("model_id")
                    if previous_model and attempt_model and previous_model != attempt_model:
                        fallback_switches += 1
                        backup_counts[attempt_model] += 1
                attempt_rows.append({
                    "date_utc": m.get("created_at"),
                    "conversation_id": m.get("conversation_id"),
                    "model": model_labels.get(attempt.get("model_id"), attempt.get("model_id") or "Unknown"),
                    "outcome": attempt.get("result") or "Unknown",
                    "status_code": attempt.get("status_code"),
                    "elapsed_ms": number(attempt.get("elapsed_ms")),
                })
                duration = number(attempt.get("elapsed_ms"))
                if duration is not None:
                    all_attempt_durations.append(duration)
                    if attempt.get("result") == "success" and attempt.get("model_id"):
                        model_elapsed[attempt["model_id"]].append(duration)
                if attempt.get("result") != "success":
                    failed_attempts += 1
        usage = usage_for(m) if succeeded else {}
        if succeeded:
            for category, value in usage.items():
                if value is not None:
                    token_totals[category] += value
                    token_coverage[category] += 1
                    if model_id:
                        model_tokens[model_id][category] += value
                        model_token_coverage[(model_id, category)] += 1
                    if category == "total":
                        day = iso_date(m.get("created_at"))
                        if day:
                            daily_tokens[day] += value
                            daily_token_known[day] += 1
        report_rows.append({
            "date_utc": m.get("created_at"), "conversation_id": m.get("conversation_id"),
            "message_id": m.get("id"), "outcome": "success" if succeeded else "failed",
            "preferred_model": preferred, "actual_model": model_id,
            "attempt_count": len(attempts) if attempts else None,
            "model_attempt_ms": request_ms,
            "input_tokens": usage.get("input"), "output_tokens": usage.get("output"),
            "thinking_tokens": usage.get("thoughts"), "total_tokens": usage.get("total"),
        })

    model_summary = []
    for model_id, count in model_counts.most_common():
        model_summary.append({
            "id": model_id, "label": model_labels.get(model_id, "Unknown / historic"),
            "count": count, "percentage": round(count * 100 / len(ai), 1) if ai else 0,
            "avg_ms": avg(model_elapsed[model_id]),
            "tokens": model_tokens[model_id].get("total")
            if model_token_coverage[(model_id, "total")] else None,
            "input_tokens": model_tokens[model_id].get("input")
            if model_token_coverage[(model_id, "input")] else None,
            "output_tokens": model_tokens[model_id].get("output")
            if model_token_coverage[(model_id, "output")] else None,
        })

    daily_chart = []
    # A readable, bounded chart; all-time uses the last 90 UTC days.
    if window["start"]:
        chart_end = min((window["end"] - timedelta(days=1)).date(), now.date())
        chart_start = max(window["start"].date(), chart_end - timedelta(days=89))
    else:
        chart_start, chart_end = now.date() - timedelta(days=89), now.date()
    if chart_end >= chart_start:
        for offset in range((chart_end - chart_start).days + 1):
            day = (chart_start + timedelta(days=offset)).isoformat()
            daily_chart.append({
                "date": day, "requests": daily_requests[day],
                "tokens": (daily_tokens[day] if daily_token_known[day] else
                           None if daily_ai_count[day] else 0),
                "avg_ms": avg(daily_response[day]),
            })

    # Weekly token trend uses the last twelve weeks within the selected period.
    weekly_token_totals = Counter()
    weekly_token_known = Counter()
    weekly_ai_counts = Counter()
    for message in ai:
        dt = utc_datetime(message.get("created_at"))
        if dt is None:
            continue
        week = (dt.date() - timedelta(days=dt.weekday())).isoformat()
        weekly_ai_counts[week] += 1
        total = usage_for(message)["total"]
        if total is not None:
            weekly_token_totals[week] += total
            weekly_token_known[week] += 1
    weeks = []
    last_date = min((window["end"] - timedelta(days=1)).date(), now.date()) if window["end"] else now.date()
    last_week = last_date - timedelta(days=last_date.weekday())
    if window["start"]:
        first_week = window["start"].date() - timedelta(days=window["start"].weekday())
    else:
        first_week = last_week - timedelta(weeks=11)
    first_week = max(first_week, last_week - timedelta(weeks=11))
    for offset in range(0, (last_week - first_week).days + 1, 7):
        week = (first_week + timedelta(days=offset)).isoformat()
        weeks.append({
            "date": week,
            "tokens": (weekly_token_totals[week] if weekly_token_known[week] else
                       None if weekly_ai_counts[week] else 0),
        })

    # Heatmap deliberately shows the most recent 365 days, regardless of date filter.
    history_users = [m for m in messages if m.get("role") == "user"]
    year_requests = Counter(iso_date(m.get("created_at")) for m in history_users)
    # An active conversation is one with any stored message that UTC day.
    year_conversations = defaultdict(set)
    for message in messages:
        day = iso_date(message.get("created_at"))
        conversation_id = message.get("conversation_id")
        if day and conversation_id is not None:
            year_conversations[day].add(conversation_id)
    heatmap = []
    for age in range(364, -1, -1):
        day = (now.date() - timedelta(days=age)).isoformat()
        heatmap.append({"date": day, "count": year_requests[day],
                        "conversations": len(year_conversations[day])})
    busiest = max((v for v in year_requests.items() if v[0]), key=lambda p: (p[1], p[0]), default=None)
    weekly = Counter()
    for day, count in year_requests.items():
        if day:
            d = date.fromisoformat(day)
            weekly[d.strftime("%G-W%V")] += count
    busy_week = max(weekly.items(), key=lambda p: (p[1], p[0]), default=None)

    msg_per_conversation = Counter(m.get("conversation_id") for m in messages)
    last_per_conversation = {}
    for m in messages:
        cid = m.get("conversation_id")
        timestamp = m.get("created_at")
        if timestamp and (cid not in last_per_conversation or timestamp > last_per_conversation[cid]):
            last_per_conversation[cid] = timestamp
    recent = sorted((
        {"id": c["id"], "title": c.get("title") or "Untitled conversation",
         "created_at": c.get("created_at"), "last_active": last_per_conversation.get(c["id"], c.get("created_at")),
         "messages": msg_per_conversation[c["id"]]}
        for c in conversations
    ), key=lambda c: c["last_active"] or "", reverse=True)

    lifetime_model_counts = Counter(
        m.get("ai_model_id") for m in messages
        if m.get("role") == "ai" and m.get("ai_model_id")
    )
    lifetime_most_model = None
    if lifetime_model_counts:
        most_used_model_id = lifetime_model_counts.most_common(1)[0][0]
        lifetime_most_model = model_labels.get(most_used_model_id, most_used_model_id)
    lifetime_tokens = Counter()
    for m in messages:
        if m.get("role") == "ai":
            val = usage_for(m)["total"]
            if val is not None:
                day = iso_date(m.get("created_at"))
                if day:
                    lifetime_tokens[day] += val
    peak_tokens = max(lifetime_tokens.items(), key=lambda x: x[1], default=None)

    previous_count = previous_responses = previous_tokens = None
    if window["start"]:
        prior = [m for m in messages
                 if (d := utc_datetime(m.get("created_at"))) is not None and
                 window["previous_start"] <= d < window["start"]]
        previous_count = sum(m.get("role") == "user" for m in prior)
        previous_responses = sum(m.get("role") == "ai" for m in prior)
        token_values = [usage_for(m)["total"] for m in prior if m.get("role") == "ai"]
        known_values = [v for v in token_values if v is not None]
        previous_tokens = sum(known_values) if known_values else None

    return {
        "summary": {
            "conversations": len(conversations), "new_conversations": len(selected_conversations),
            "messages": len(selected), "requests": len(users), "responses": len(ai),
            "failed_requests": len(failed), "pending_requests": len(pending),
            "tokens": token_totals["total"] if token_coverage["total"] else None,
            "input_tokens": token_totals["input"] if token_coverage["input"] else None,
            "output_tokens": token_totals["output"] if token_coverage["output"] else None,
            "thinking_tokens": token_totals["thoughts"] if token_coverage["thoughts"] else None,
            "avg_ms": avg(request_durations),
            "fastest_ms": min(request_durations) if request_durations else None,
            "slowest_ms": max(request_durations) if request_durations else None,
            "most_used": next((m["label"] for m in model_summary if m["id"] != "unknown"), None),
            "request_change": period_comparison(len(users), previous_count) if previous_count is not None else None,
            "response_change": period_comparison(len(ai), previous_responses) if previous_responses is not None else None,
            "token_change": period_comparison(token_totals["total"], previous_tokens)
            if token_coverage["total"] and previous_tokens is not None else None,
        },
        "models": model_summary,
        "preferred_models": [
            {"id": mid, "label": model_labels.get(mid, "Unknown model"), "count": count}
            for mid, count in preferred_counts.most_common()
        ],
        "fallback": {
            "attempts": total_attempts, "events": fallback_switches,
            "failed_attempts": failed_attempts,
            "multi_attempt_requests": multi_attempt, "rescued": rescued,
            "success_rate": round(100 * rescued / multi_attempt, 1) if multi_attempt else None,
            "backups": [{"id": mid, "label": model_labels.get(mid, mid), "count": count}
                        for mid, count in backup_counts.most_common()],
        },
        "coverage": {
            "model": sum(v for k, v in model_counts.items() if k != "unknown"),
            "model_total": len(ai),
            "tokens": token_coverage["total"], "latency": len(request_durations),
            "responses": len(ai),
        },
        "chart": daily_chart,
        "weekly_chart": weeks,
        "heatmap": heatmap,
        "records": {
            "active_days": sum(day["count"] > 0 for day in heatmap),
            "busiest_day": {"date": busiest[0], "requests": busiest[1]} if busiest else None,
            "busiest_week": {"week": busy_week[0], "requests": busy_week[1]} if busy_week else None,
            "longest_conversation": max(recent, key=lambda x: x["messages"], default=None),
            "highest_token_day": {"date": peak_tokens[0], "tokens": peak_tokens[1]} if peak_tokens else None,
            "all_time_most_used": lifetime_most_model,
            "all_time_responses": sum(m.get("role") == "ai" for m in messages),
        },
        "recent": recent[:12],
        "attempt_rows": sorted(attempt_rows, key=lambda r: r["date_utc"] or "", reverse=True)[:50],
        "report_rows": sorted(report_rows, key=lambda r: (r["date_utc"] or "", r["message_id"] or 0)),
    }
