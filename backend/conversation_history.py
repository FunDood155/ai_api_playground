"""Read saved chat history for the chat page and provider context."""


from backend.response_regeneration import effective_query
from backend.dashboard_metrics import PAGE_SIZE
import logging

LOG = logging.getLogger(__name__)


def load_completed_pairs(database, conversation_id, user_id, before_id=None):
    # Check ownership before rebuilding provider history from saved messages.
    conversation = (
        database
        .table("conversations")
        .select("id")
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .execute()
    )

    if not conversation.data:
        raise PermissionError("Conversation not found.")

    def query(table):
        rows = table.select("*").eq("conversation_id", conversation_id)
        if before_id is not None:
            rows = rows.lt("id", before_id)
        return rows.order("id")

    # Page before pairing so a pair spanning two pages remains intact.
    messages = []
    while True:
        start = len(messages)
        batch = effective_query(database, lambda table: query(table).range(start, start + PAGE_SIZE - 1)).data or []
        messages.extend(batch)
        if len(batch) < PAGE_SIZE:
            break
    replies = {row["reply_to_message_id"]: row for row in messages
               if row["role"] == "ai" and row.get("reply_to_message_id") is not None}
    history = []

    def append_pair(prompt, answer):
        history.append((prompt["content"], answer["content"]))

    pending = None
    for row in messages:
        if row["role"] == "user":
            pending = row if row.get("status") == "completed" else None
            if pending and row["id"] in replies:
                append_pair(row, replies[row["id"]])
                pending = None
        elif row["role"] == "ai" and not row.get("reply_to_message_id") and pending:
            append_pair(pending, row)
            pending = None
    return history


def load_provider_history(database, conversation_id, user_id, types, before_id=None):
    history = []
    for prompt, answer in load_completed_pairs(database, conversation_id, user_id, before_id):
        for role, text in (("user", prompt), ("model", answer)):
            history.append(types.Content(role=role, parts=[types.Part.from_text(text=text)]))
    return history


def load_groq_history(database, conversation_id, user_id, before_id=None):
    history = []
    for prompt, answer in load_completed_pairs(database, conversation_id, user_id, before_id):
        history.extend([{"role":"user", "content":prompt}, {"role":"assistant", "content":answer}])
    return history


def load_chat_page_history(database, user_id, conversation_id, filter_messages, archived=False):
    """Read the sidebar and messages after the route has checked ownership."""
    conversations = (
        database
        .table("conversations")
        .select("*")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .execute()
    ).data

    messages = []

    if conversation_id is not None:
        result = effective_query(database, lambda table: table.select("*")
                                 .eq("conversation_id", conversation_id).order("created_at"))
        messages = filter_messages(result.data)

    # The database classifies using physical messages and associations; never
    # infer emptiness from filtered/rendered history. A missing or failed
    # optional migration must not hide intentional or unverified conversations.
    visible = [row for row in conversations if bool(row.get("is_archived")) == archived]
    hidden = set()
    rpc = getattr(database, "rpc", None)
    # No lookup when the only displayed chat is the current one (which is
    # deliberately retained), or this sidebar view contains no chats.
    if callable(rpc) and any(row["id"] != conversation_id for row in visible):
        try:
            rows = rpc("tarvx_abandoned_empty_chat_ids", {"p_uid": user_id}).execute().data
            if isinstance(rows, list) and all(isinstance(row, dict) and type(row.get("conversation_id")) is int for row in rows):
                hidden = {row["conversation_id"] for row in rows}
        except Exception:
            LOG.debug("Abandoned chat classification unavailable; preserving sidebar entries")
    visible = [row for row in visible
               if row["id"] == conversation_id or row["id"] not in hidden]
    return visible, messages
