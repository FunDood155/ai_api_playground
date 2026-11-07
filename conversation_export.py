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

    filtered = []
    index = 0

    while index < len(messages) - 1:
        current = messages[index]
        following = messages[index + 1]

        valid_pair = (
            current["role"] == "user"
            and current.get("status") in ("completed", None)
            and following["role"] == "ai"
        )

        if valid_pair:
            filtered.extend([current, following])
            index += 2
        else:
            index += 1

    return filtered


def build_export_groups(messages, mode):
    """Filter first, then group matching user/AI exchanges."""

    if mode == "clean":
        visible = filter_duplicate_failed_messages(messages)
    elif mode == "successful":
        visible = filter_successful_messages(messages)
    else:
        visible = messages

    groups = []
    index = 0

    while index < len(visible):
        current = visible[index]

        is_pair = (
            current["role"] == "user"
            and current.get("status") in ("completed", None)
            and index + 1 < len(visible)
            and visible[index + 1]["role"] == "ai"
        )

        size = 2 if is_pair else 1

        groups.append({
            "id": current["id"],
            "kind": "exchange" if is_pair else "message",
            "messages": visible[index:index + size]
        })

        index += size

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
        timestamp = message.get("created_at", "")
        status = message.get("status")

        status_label = ""

        if message["role"] == "user" and status in ("failed", "pending"):
            status_label = f" [{status}]"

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
