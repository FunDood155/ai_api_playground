"""Grouping, date filters and text formatting for conversation exports."""

import re
import unicodedata
from datetime import datetime, timezone


def filter_duplicate_failed_messages(messages):
    """Keep only the latest consecutive identical failed prompt."""

    filtered = []

    for message in messages:
        if (
            filtered
            and message["role"] == "user"
            and message.get("status") == "failed"
            and filtered[-1]["role"] == "user"
            and filtered[-1].get("status") == "failed"
            and message["content"] == filtered[-1]["content"]
        ):
            # Replace the previous failed attempt with the latest one
            filtered[-1] = message
        else:
            filtered.append(message)

    return filtered


def filter_successful_messages(messages):
    """Keep completed user/AI pairs, including successful retries."""

    return [m for group in build_export_groups(messages, "complete") if group["kind"] == "exchange"
            for m in group["messages"]]


def build_export_groups(messages, mode):
    """Pair verified turns by link, preserving the read-only legacy grouping."""
    visible = filter_duplicate_failed_messages(messages) if mode == "clean" else messages
    linked = {row["reply_to_message_id"]: row for row in visible
              if row["role"] == "ai" and row.get("reply_to_message_id") is not None}
    consumed = set()
    groups = []
    for index, current in enumerate(visible):
        if current["id"] in consumed or current.get("reply_to_message_id") in linked:
            continue
        following = visible[index+1] if index+1 < len(visible) else None
        reply = None
        if current["role"] == "user" and current.get("status") in ("completed", None):
            reply = linked.get(current["id"])
            if not reply and following and following["role"] == "ai" and not following.get("reply_to_message_id"):
                reply = following
        if reply:
            consumed.add(reply["id"])
        if reply or mode != "successful":
            groups.append({"id": current["id"], "kind": "exchange" if reply else "message",
                           "messages": [current, reply] if reply else [current]})
    return groups


def parse_date_range(start_utc, end_utc):
    """Read optional UTC date boundaries from the supplied strings."""

    def parse_boundary(value):
        if not value:
            return None

        if len(value) > 40:
            raise ValueError("Invalid date range.")

        try:
            parsed = datetime.fromisoformat(
                value.replace("Z", "+00:00")
            )
        except ValueError:
            raise ValueError("Invalid date range.")

        if parsed.tzinfo is None:
            raise ValueError("Date range must include a timezone.")

        return parsed.astimezone(timezone.utc)

    start = parse_boundary(start_utc)
    end = parse_boundary(end_utc)

    if start and end and start >= end:
        raise ValueError("Start date must be before end date.")

    return start, end


def build_dated_export_groups(messages, mode, start, end):
    """Filter by exchange start time, then apply export mode."""

    if start is None and end is None:
        return build_export_groups(messages, mode)

    # Group full history first so completed exchanges stay together.
    original_groups = build_export_groups(messages, "complete")

    dated_messages = []

    for group in original_groups:
        first_message = group["messages"][0]
        timestamp = first_message.get("created_at")

        if not timestamp:
            continue

        created_at = datetime.fromisoformat(
            timestamp.replace("Z", "+00:00")
        ).astimezone(timezone.utc)

        if start and created_at < start:
            continue

        if end and created_at >= end:
            continue

        dated_messages.extend(group["messages"])

    # Apply Clean / Complete / Successful Only after date filtering.
    return build_export_groups(dated_messages, mode)


def build_export_filename(title, conversation_id, mode, selected=False):
    """Create a safe and readable filename for conversation exports."""

    # Normalize accented characters, e.g. café -> cafe
    slug = unicodedata.normalize("NFKD", title or "")
    slug = slug.encode("ascii", "ignore").decode("ascii")
    slug = slug.lower()

    # Replace spaces and punctuation with hyphens
    slug = re.sub(r"[^a-z0-9]+", "-", slug).strip("-")

    # Keep filenames reasonably short
    slug = slug[:55].rstrip("-") or "conversation"

    filename = f"{slug}-{conversation_id}-{mode}"

    if selected:
        filename += "-selected"

    return filename


def format_export_transcript(title, messages, export_format):
    """Render authorized messages as Markdown or plain text."""
    # Construct the exported transcript
    lines = []

    if export_format == "md":
        lines.append(f"# {title}")
        lines.append("")
        lines.append("Exported from AI API Playground")
        lines.append("")
    else:
        lines.append(title)
        lines.append("=" * 50)
        lines.append("Exported from AI API Playground")
        lines.append("")

    for message in messages:
        role = "You" if message["role"] == "user" else "AI"
        timestamp = message.get("version_created_at") or message.get("created_at", "")
        status = message.get("status")

        status_label = ""

        if message["role"] == "user" and status in ("failed", "pending"):
            status_label = f" [{status}]"

        if message.get("exchange_revision"):
            status_label += f" [Exchange revision {message['exchange_revision']}]"

        if message.get("version_number"):
            status_label += f" [Version {message['version_number']}]"
            if message.get("ai_model_id"):
                status_label += f" [{message['ai_model_id']}]"

        if export_format == "md":
            lines.append(f"## {role}{status_label} — {timestamp}")
            lines.append("")
            lines.append(message["content"] or "")
            lines.append("")
            lines.append("---")
            lines.append("")
        else:
            lines.append(f"{role}{status_label} — {timestamp}")
            lines.append(message["content"] or "")
            lines.append("")
            lines.append("-" * 50)
            lines.append("")

    return "\n".join(lines)


def load_export_messages(database, conversation_id, columns):
    """Page through messages after the caller has checked conversation ownership."""
    messages = []
    page_size = 500
    offset = 0

    while True:
        result = (
            database.table("messages")
            .select(columns)
            .eq("conversation_id", conversation_id)
            .order("id")
            .range(offset, offset + page_size - 1)
            .execute()
        )

        batch = result.data
        messages.extend(batch)

        if len(batch) < page_size:
            break

        offset += page_size
    return messages


def build_export_previews(groups):
    """Build compact previews from groups already filtered for this export."""
    items = []

    for group in groups:
        previews = []

        for message in group["messages"]:
            content = message.get("content") or ""

            previews.append({
                "id": message["id"],
                "role": message["role"],
                "status": message.get("status"),
                "created_at": message.get("created_at"),
                "preview": " ".join(content.split())[:150]
            })

        items.append({
            "id": group["id"],
            "kind": group["kind"],
            "messages": previews
        })
    return items


class InvalidExportSelection(ValueError):
    """A selected export cannot be fulfilled with the supplied IDs."""


def select_export_groups(groups, raw_ids):
    """Select from the authorized, filtered groups while retaining history order."""
    if not raw_ids or len(raw_ids) > 5000:
        raise InvalidExportSelection("Invalid number of selected entries.")

    if any(
        not value.isascii()
        or not value.isdigit()
        or len(value) > 18
        for value in raw_ids
    ):
        raise InvalidExportSelection("Invalid selection IDs.")

    selected_ids = {int(value) for value in raw_ids}

    if len(selected_ids) != len(raw_ids):
        raise InvalidExportSelection("Duplicate selection IDs.")

    # Only IDs from the filtered, authorized conversation
    # are permitted.
    allowed_ids = {group["id"] for group in groups}

    if not selected_ids.issubset(allowed_ids):
        raise InvalidExportSelection("Invalid message selection.")

    return [
        group
        for group in groups
        if group["id"] in selected_ids
    ]


def build_export_payload(conversation_id, title, export_mode, selected, start, end, messages):
    """Shape a JSON download without changing missing historical metadata."""
    return {
        "conversation_id": conversation_id,
        "title": title,
        "export_mode": export_mode,
        "selected_messages_only": selected,
        "date_range_utc": {
            "start": start.isoformat() if start else None,
            "end_exclusive": end.isoformat() if end else None
        },
        "messages": [
            {
                "id": message["id"],
                "role": message["role"],
                "content": message.get("content") or "",
                "status": message.get("status"),
                "created_at": message.get("created_at"),
                "ai_model_id": message.get("ai_model_id"),
                "ai_preferred_model_id": message.get("ai_preferred_model_id"),
                "ai_model_version": message.get("ai_model_version"),
                "ai_model_attempts": message.get("ai_model_attempts"),
                "ai_model_usage": message.get("ai_model_usage"),
                **({key: message[key] for key in ("exchange_revision", "exchange_revision_id", "exchange_effective")}
                   if "exchange_revision" in message else {}),
                **({"version_number": message["version_number"], "version_id": message["version_id"],
                    "version_created_at": message.get("version_created_at") or message.get("created_at"),
                    "effective": message["selected"]} if "version_number" in message else {}),
            }
            for message in messages
        ]
    }
