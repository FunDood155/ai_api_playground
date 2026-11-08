"""Read saved chat history for the chat page and provider context."""


from response_regeneration import effective_query


def load_provider_history(database, conversation_id, user_id, types, before_id=None):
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

    # Load only this conversation's saved messages
    def query(table):
        rows = table.select("role, content, status").eq("conversation_id", conversation_id)
        if before_id is not None:
            rows = rows.lt("id", before_id)
        return rows.order("id")

    result = effective_query(database, query)

    history = []
    pending_user_message = None

    for message in result.data:
        if message["role"] == "user":
            if message["status"] == "completed":
                pending_user_message = message["content"]
            else:
                pending_user_message = None

        elif message["role"] == "ai":
            # Add only complete user/AI turns.
            if pending_user_message is not None:
                history.append(
                    types.Content(
                        role="user",
                        parts=[
                            types.Part.from_text(
                                text=pending_user_message
                            )
                        ]
                    )
                )

                history.append(
                    types.Content(
                        role="model",
                        parts=[
                            types.Part.from_text(
                                text=message["content"]
                            )
                        ]
                    )
                )

                pending_user_message = None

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

    visible = [row for row in conversations if bool(row.get("is_archived")) == archived]
    return visible, messages
