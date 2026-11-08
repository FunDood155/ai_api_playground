"""Version reads and the owned HTTP interface for regeneration."""
from time import perf_counter
from uuid import UUID

from flask import jsonify, request, session
from postgrest.exceptions import APIError

from dashboard_metrics import attempts_for, fetch_pages, in_window, usage_for
from model_fallback import (
    DEFAULT_GEMINI_MODEL, MODEL_CATALOG, FALLBACK_MODES, ModelAttemptsFailed, resolve_model_attempts, run_model_fallback, safe_usage_metadata,
)
from security_controls import valid_csrf

EFFECTIVE_MESSAGES = "tarvx_effective_messages"
REQUESTS = "tarvx_regenerations"
VERSION_FIELDS = ("content", "ai_model_id", "ai_preferred_model_id", "ai_model_version",
                  "ai_model_attempts", "ai_model_usage")


def schema_missing(error):
    return str(error.code) in {"PGRST202", "PGRST205", "42P01"}


def effective_query(database, query):
    """Fall back only for an absent migration, never for a failed version read."""
    try:
        return query(database.table(EFFECTIVE_MESSAGES)).execute()
    except APIError as error:
        if not schema_missing(error):
            raise
        return query(database.table("messages")).execute()


def read_versions(database, user_id, conversation_id):
    try:
        return fetch_pages(lambda: database.table(REQUESTS).select(
            "request_id,answer_id,version_number,selected,finished_at," + ",".join(VERSION_FIELDS)
        ).eq("user_id", user_id).eq("conversation_id", conversation_id).eq("state", "saved")
          .order("answer_id").order("version_number"))
    except APIError as error:
        if not schema_missing(error):
            raise
        return []


def version_rows(originals, variants):
    """Keep canonical IDs and timestamps for grouping and date filtering."""
    grouped = {}
    for row in variants:
        grouped.setdefault(row["answer_id"], []).append(row)
    result = {}
    for message in originals:
        rows = grouped.get(message["id"], [])
        if message["role"] != "ai" or not rows:
            continue
        options = [{**message, "version_number": 1, "version_id": None,
                    "selected": not any(row["selected"] for row in rows)}]
        for row in sorted(rows, key=lambda item: item["version_number"]):
            options.append({
                **message, **{key: row.get(key) for key in VERSION_FIELDS},
                "version_number": row["version_number"], "version_id": row["request_id"],
                "selected": row["selected"], "version_created_at": row["finished_at"],
            })
        result[message["id"]] = options
    return result


def regeneration_usage(database, user_id, window):
    try:
        rows = fetch_pages(lambda: database.table(REQUESTS).select(
            "request_id,state,started_at,ai_model_attempts,ai_model_usage"
        ).eq("user_id", user_id).order("request_id"))
    except APIError as error:
        if not schema_missing(error):
            raise
        return None
    rows = [row for row in rows if in_window(row["started_at"], window)]
    return {
        "requests": len(rows), "saved": sum(row["state"] == "saved" for row in rows),
        "known_attempts": sum(len(attempts_for(row)) for row in rows),
        "known_tokens": sum(usage_for(row).get("total") or 0 for row in rows),
        "without_token_totals": sum(usage_for(row).get("total") is None for row in rows),
    }


def answer_id(value):
    if isinstance(value, str) and value.isascii() and value.isdecimal() and len(value) <= 19:
        value = int(value)
    return value if type(value) is int and 0 < value < 2**63 else None


def request_uuid(value):
    if not isinstance(value, str) or len(value) != 36:
        raise ValueError
    return str(UUID(value))


def install_regeneration_routes(app, database, provider_chat):
    def rpc(name, **params):
        data = database().rpc("tarvx_regen_" + name, params).execute().data
        if not isinstance(data, dict):
            raise RuntimeError("Unconfirmed regeneration operation")
        return data

    def unavailable():
        return jsonify(error="Regeneration is unavailable. Check the migration or try checking status again."), 503

    def reply(result):
        state = result["state"]
        errors = {
            "missing": (404, "Conversation or response version not found."),
            "ineligible": (409, "Only the latest completed reply can be changed. Check status."),
            "busy": (409, "A regeneration is already active or unresolved. Check its status."),
            "duplicate": (409, "This request has already been received. Check status."),
            "changed": (409, "The previous request has changed. Check status before retrying."),
            "unknown": (503, "The outcome is unclear. Check saved status before trying again."),
            "failed": (502, "Gemini could not generate another response. Your saved answer is unchanged."),
            "superseded": (409, "This request was superseded. Check saved status."),
        }
        if state in errors:
            code, error = errors[state]
            return jsonify(**result, error=error), code
        return jsonify(result)

    @app.get("/conversation/<int:conversation_id>/regeneration")
    def regeneration_status(conversation_id):
        if "user_id" not in session:
            return jsonify(error="Please log in again."), 401
        if not valid_csrf(session.get("dashboard_csrf"), request.headers.get("X-CSRF-Token")):
            return jsonify(error="Invalid security token."), 403
        uid = session["user_id"]
        requested = request.args.get("request_id")
        try:
            requested = request_uuid(requested) if requested is not None else None
        except ValueError:
            return jsonify(error="Invalid request ID."), 400
        try:
            state = rpc("status", uid=uid, cid=conversation_id)
            if state["state"] != "ready":
                return reply(state)
            rows = read_versions(database(), uid, conversation_id)
            originals = []
            if rows:
                ids = sorted({row["answer_id"] for row in rows})
                for offset in range(0, len(ids), 80):
                    group = ids[offset:offset + 80]
                    originals.extend(fetch_pages(lambda: database().table("messages").select(
                        "id,role,created_at," + ",".join(VERSION_FIELDS)
                    ).eq("conversation_id", conversation_id).in_("id", group).order("id")))
            state["versions"] = version_rows(originals, rows)
            if requested is not None:
                results = database().table(REQUESTS).select("request_id,state").eq("user_id", uid).eq(
                    "conversation_id", conversation_id).eq("request_id", requested).execute().data
                state["requested"] = results[0]["state"] if results else "not_found"
            for field in ("answer_id", "prompt_id"):
                if state.get(field) is not None:
                    state[field] = str(state[field])
            if state.get("active"):
                for field in ("conversation_id", "answer_id"):
                    state["active"][field] = str(state["active"][field])
            return reply(state)
        except APIError as error:
            if schema_missing(error):
                return jsonify(state="unavailable", error="The regeneration migration is not installed."), 503
            return unavailable()
        except Exception:
            return unavailable()

    @app.post("/conversation/<int:conversation_id>/regeneration")
    def regenerate_response(conversation_id):
        if "user_id" not in session:
            return jsonify(error="Please log in again."), 401
        if request.content_length is None or request.content_length > 1024:
            return jsonify(error="Invalid request size."), 400
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify(error="Invalid regeneration request."), 400
        aid = answer_id(data.get("answer_id"))
        if aid is None:
            return jsonify(error="Invalid reply ID."), 400
        uid = session["user_id"]
        try:
            rid = request_uuid(data.get("request_id"))
            replace = data.get("replace")
            if replace is not None:
                replace = request_uuid(replace)
                if data.get("acknowledged") is not True:
                    raise ValueError
        except ValueError:
            return jsonify(error="Invalid request ID or missing recovery acknowledgment."), 400

        try:
            result = rpc("claim", uid=uid, cid=conversation_id, aid=aid, rid=rid, replace_id=replace)
        except Exception:
            return unavailable()
        if result["state"] != "claimed":
            return reply(result)

        payload = {}
        observed = []
        try:
            config = database().table("conversations").select("model_id,fallback_mode,fallback_models").eq(
                "id", conversation_id).eq("user_id", uid).execute().data[0]
            prompt = database().table("messages").select("content").eq(
                "id", result["prompt_id"]).eq("conversation_id", conversation_id).execute().data[0]["content"]
            preferred = config.get("model_id")
            mode = config.get("fallback_mode")
            order = resolve_model_attempts(
                preferred if preferred in MODEL_CATALOG else DEFAULT_GEMINI_MODEL,
                mode if mode in FALLBACK_MODES else "auto", config.get("fallback_models"),
            )
            payload["ai_preferred_model_id"] = order[0]

            def invoke(model):
                chat = provider_chat(conversation_id, uid, model, before_id=result["prompt_id"])
                start = perf_counter()
                try:
                    response = chat.send_message(prompt)
                except Exception as error:
                    code = getattr(error, "code", None)
                    observed.append({"model_id": model, "result": "error" if isinstance(code, int) else "unknown",
                                     "status_code": code if isinstance(code, int) else None,
                                     "elapsed_ms": round((perf_counter() - start) * 1000)})
                    raise
                payload["ai_model_id"] = model
                payload["ai_model_usage"] = safe_usage_metadata(response)
                version = getattr(response, "model_version", None)
                payload["ai_model_version"] = str(version) if version is not None else None
                return response

            response, _, attempts = run_model_fallback(order, invoke)
            payload.update(content=response.text, ai_model_attempts=attempts)
            outcome = "saved"
        except ModelAttemptsFailed as error:
            payload["ai_model_attempts"] = error.attempts
            outcome = "failed"
        except Exception:
            if observed:
                payload["ai_model_attempts"] = observed
            outcome = "unknown" if observed else "failed"

        try:
            return reply(rpc("finish", uid=uid, rid=rid, outcome=outcome, payload=payload))
        except Exception:
            # Only retry the idempotent database finalization, never the provider.
            try:
                return reply(rpc("finish", uid=uid, rid=rid, outcome=outcome, payload=payload))
            except Exception:
                return reply({"state": "unknown"})

    @app.post("/conversation/<int:conversation_id>/regeneration/selection")
    def select_response_version(conversation_id):
        if "user_id" not in session:
            return jsonify(error="Please log in again."), 401
        if request.content_length is None or request.content_length > 1024:
            return jsonify(error="Invalid request size."), 400
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or "version_id" not in data:
            return jsonify(error="Invalid version selection."), 400
        aid = answer_id(data.get("answer_id"))
        try:
            rid = None if data["version_id"] is None else request_uuid(data["version_id"])
        except ValueError:
            return jsonify(error="Invalid version ID."), 400
        if aid is None:
            return jsonify(error="Invalid reply ID."), 400
        try:
            return reply(rpc("select", uid=session["user_id"], cid=conversation_id, aid=aid, rid=rid))
        except Exception:
            return unavailable()
