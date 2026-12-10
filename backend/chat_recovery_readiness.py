"""Read-only observations for existing-chat recovery; never a delivery receipt."""
from datetime import datetime, timezone
import re
from backend.new_chat_recovery import receipt_id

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


def _exact_one(query):
    rows = query.limit(2).execute().data
    if not isinstance(rows,list) or len(rows)>1 or any(not isinstance(row,dict) for row in rows):
        raise ValueError("Ambiguous recovery identity")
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

    @app.get("/conversation/<int:conversation_id>/dispatch-status")
    def dispatch_status(conversation_id):
        uid, cid = _identity(session.get("user_id")), _identity(conversation_id)
        if uid is None:
            return respond(401, state="unavailable")
        if not valid_csrf(session.get("dashboard_csrf"), request.headers.get("X-CSRF-Token")):
            return respond(403, state="unavailable")
        try:
            dispatch = receipt_id(request.args.get("dispatch_id", ""))
        except (ValueError, TypeError):
            return respond(400, state="unavailable")
        if cid is None:
            return respond(400, state="unavailable")
        try:
            db = database()
            if not _owned(db, uid, cid):
                return respond(404, state="unavailable")
            prompt = _exact_one(db.table("messages").select("id,conversation_id,role,status,tarvx_chat_dispatch_id")
                          .eq("conversation_id", cid).eq("role", "user").eq("tarvx_chat_dispatch_id", dispatch))
            state = "unknown"
            committed_actions = 0
            if prompt:
                pid = _identity(prompt.get("id"))
                if not pid or _identity(prompt.get("conversation_id")) != cid or prompt.get("role") != "user" or prompt.get("tarvx_chat_dispatch_id") != dispatch:
                    raise ValueError("Invalid dispatch identity")
                if prompt.get("status") == "completed":
                    answer = _exact_one(db.table("messages").select("id,conversation_id,role,reply_to_message_id")
                                  .eq("conversation_id", cid).eq("role", "ai").eq("reply_to_message_id", pid))
                    if answer and _identity(answer.get("conversation_id")) == cid and answer.get("role") == "ai" and _identity(answer.get("reply_to_message_id")) == pid:
                        state = "saved"
                elif prompt.get("status") in ("pending", "failed"):
                    state = prompt["status"]
                # A completed prompt without a linked reply may still have
                # committed assistant receipts. Report them, never infer success.
                if state != "saved" and app.config.get("TARVX_ASSISTANT_ENABLED"):
                    receipts = db.table("tarvx_assistant_task_reviews").select("id,user_id,conversation_id,prompt_id,state").eq(
                        "user_id", uid).eq("conversation_id", cid).eq("prompt_id", pid).limit(17).execute().data
                    if not isinstance(receipts, list) or len(receipts) > 16 or any(
                        _identity(row.get("user_id")) != uid or _identity(row.get("conversation_id")) != cid or
                        _identity(row.get("prompt_id")) != pid for row in receipts):
                        raise ValueError("Invalid assistant receipt identity")
                    committed_actions = sum(row.get("state") == "applied" for row in receipts)
                    if state == "failed" and any(row.get("state") not in ("rejected","expired") for row in receipts):
                        state = "unknown"  # Failed chat is not proof of failed mutation.
            if not _owned(db, uid, cid):
                return respond(404, state="unavailable")
            return respond(200, state=state, user_id=uid, conversation_id=cid, dispatch_id=dispatch,
                           committed_actions=committed_actions)
        except Exception:
            app.logger.warning("Chat dispatch reconciliation unavailable")
            return respond(503, state="unavailable")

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
