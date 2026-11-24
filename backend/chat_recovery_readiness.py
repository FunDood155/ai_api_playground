"""Read-only observations for existing-chat recovery; never a delivery receipt."""
from datetime import datetime, timezone
import re

from flask import jsonify, request, session

from backend.security_controls import valid_csrf


MAX_ID = 9223372036854775807


def _identity(value):
    if type(value) is int:
        return str(value) if 1 <= value <= MAX_ID else None
    if isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{0,18}", value):
        return value if int(value) <= MAX_ID else None
    return None


def _one(query):
    rows = query.limit(1).execute().data
    if not isinstance(rows, list) or len(rows) > 1 or any(not isinstance(row, dict) for row in rows):
        raise ValueError("Invalid recovery read")
    return rows[0] if rows else None


def _owned(database, user_id, conversation_id):
    row = _one(database.table("conversations").select("id,user_id")
               .eq("id", conversation_id).eq("user_id", user_id))
    if row is None:
        return False
    if _identity(row.get("id")) != conversation_id or _identity(row.get("user_id")) != user_id:
        raise ValueError("Invalid recovery identity")
    return True


def _read_blocks(database, user_id, conversation_id):
    message = _one(database.table("messages").select("conversation_id,role,status")
                   .eq("conversation_id", conversation_id).eq("role", "user")
                   .or_("status.is.null,status.not.in.(completed,failed)"))
    if message is not None and (_identity(message.get("conversation_id")) != conversation_id
                                or message.get("role") != "user" or message.get("status") != "pending"):
        raise ValueError("Inconclusive message state")

    operation = _one(database.table("tarvx_regenerations").select("user_id,state")
                     .eq("user_id", user_id).or_("state.is.null,state.not.in.(saved,failed,superseded)"))
    if operation is not None and (_identity(operation.get("user_id")) != user_id
                                  or operation.get("state") not in ("running", "unknown")):
        raise ValueError("Inconclusive operation state")

    # A superseded operation can legitimately retain an unfinished dispatch row.
    # Its parent fences publication and permits. Do not treat that row as a new blocker.
    dispatch = _one(database.table("tarvx_regen_lifecycle")
                    .select("user_id,phase,operation:tarvx_regenerations!inner(user_id,state)")
                    .eq("user_id", user_id).neq("operation.state", "superseded")
                    .or_("phase.is.null,phase.neq.finished"))
    if dispatch is not None:
        parent = dispatch.get("operation")
        if (_identity(dispatch.get("user_id")) != user_id
                or dispatch.get("phase") not in ("ready", "inflight", "returned", "unknown")
                or not isinstance(parent, dict) or _identity(parent.get("user_id")) != user_id
                or parent.get("state") not in ("running", "unknown")):
            raise ValueError("Inconclusive lifecycle state")
    return message is not None, operation is not None or dispatch is not None


def install_chat_recovery_readiness(app, database):
    def respond(status, **payload):
        response = jsonify(payload)
        response.headers["Cache-Control"] = "private, no-store"
        return response, status

    @app.get("/conversation/<int:conversation_id>/recovery-readiness")
    def recovery_readiness(conversation_id):
        user_id = _identity(session.get("user_id"))
        if user_id is None:
            return respond(401, state="unavailable", reason="authentication_required")
        if not valid_csrf(session.get("dashboard_csrf"), request.headers.get("X-CSRF-Token")):
            return respond(403, state="unavailable", reason="invalid_security_token")
        conversation_id = _identity(conversation_id)
        if conversation_id is None:
            return respond(400, state="unavailable", reason="invalid_conversation")

        try:
            db = database()
            if not _owned(db, user_id, conversation_id):
                return respond(404, state="unavailable", reason="conversation_not_found")
            pending, unresolved = _read_blocks(db, user_id, conversation_id)
            if not _owned(db, user_id, conversation_id):
                return respond(404, state="unavailable", reason="conversation_not_found")
        except Exception:
            app.logger.warning("Chat recovery readiness read failed")
            return respond(503, state="unavailable", reason="status_unavailable")

        # Separate SELECTs observe blockers; they do not reserve a slot or prove delivery.
        return respond(
            200, state="blocked" if pending or unresolved else "clear_of_known_blocks",
            user_id=user_id, conversation_id=conversation_id,
            pending_send=pending, unresolved_regeneration=unresolved,
            checked_at=datetime.now(timezone.utc).isoformat(),
        )
