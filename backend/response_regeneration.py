"""Version reads and the owned HTTP interface for regeneration."""
import os
from time import perf_counter
from uuid import UUID

from backend.abuse_protection import QuotaBlocked, blocked_models, model_dispatch, usage_request
from flask import current_app, g, jsonify, request, session
from postgrest.exceptions import APIError

from backend.dashboard_metrics import attempts_for, fetch_pages, in_window, usage_for
from backend.model_fallback import (
    DEFAULT_GEMINI_MODEL, MODEL_CATALOG, model_provider, FALLBACK_MODES, ModelAttemptsFailed, resolve_model_attempts, run_model_fallback, safe_usage_metadata,
)
from backend.security_controls import valid_csrf
from backend.regeneration_lifetime import RegenerationLifetime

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
        rows = fetch_pages(lambda: database.table(REQUESTS).select(
            "*"
        ).eq("user_id", user_id).eq("conversation_id", conversation_id).eq("state", "saved")
          .order("answer_id").order("version_number"))
        return conversation_versions(rows)
    except APIError as error:
        if not schema_missing(error):
            raise
        return []


def conversation_versions(rows):
    """Keep canceled edits and their children in accounting, outside history."""
    canceled = {(row["answer_id"], row["request_id"]) for row in rows
                if row.get("edit_prompt") is not None and row.get("cancel_result") == "restored"}
    return [row for row in rows if (row["answer_id"], row["request_id"]) not in canceled
            and (row["answer_id"], row.get("revision_id")) not in canceled]


def version_rows(originals, variants):
    """Keep canonical IDs and timestamps for grouping and date filtering."""
    grouped = {}
    for row in conversation_versions(variants):
        if row.get("edit_prompt") is not None or row.get("revision_id") is not None:
            continue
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


def exchange_rows(originals, variants):
    """Project saved edits and per-prompt answers without changing canonical IDs."""
    variants = sorted(conversation_versions(variants), key=lambda row: row["version_number"])
    messages = {row["id"]: row for row in originals}
    by_answer = {}
    for row in variants:
        by_answer.setdefault(row["answer_id"], []).append(row)
    result = {}
    for answer in originals:
        prompt = messages.get(answer.get("reply_to_message_id"))
        if answer["role"] != "ai" or not prompt or prompt["role"] != "user":
            continue
        rows = by_answer.get(answer["id"], [])
        edits = [row for row in rows if row.get("edit_prompt") is not None]
        revisions = []
        for index, edit in enumerate([None, *edits], 1):
            revision_id = edit["request_id"] if edit else None
            alternatives = [row for row in rows if row.get("revision_id") == revision_id
                            and row.get("edit_prompt") is None]
            prompt_row = {**prompt, "content": edit["edit_prompt"] if edit else prompt["content"]}
            base = {**answer, "version_number": 1, "version_id": None,
                    "selected": not any(row["selected"] for row in alternatives)}
            if edit:
                base.update({key: edit.get(key) for key in VERSION_FIELDS},
                            version_created_at=edit["finished_at"])
                prompt_row["version_created_at"] = edit["finished_at"]
            options = [base]
            for number, row in enumerate(alternatives, 2):
                options.append({**base, **{key: row.get(key) for key in VERSION_FIELDS},
                                "version_number": number, "version_id": row["request_id"],
                                "selected": row["selected"], "version_created_at": row["finished_at"]})
            revisions.append({
                "id": revision_id, "number": index,
                "selected": edit["exchange_selected"] if edit else not any(
                    row["exchange_selected"] for row in edits
                ),
                "prompt": prompt_row, "answers": options,
            })
        result[answer["id"]] = {
            "prompt_id": str(prompt["id"]), "frozen": bool(prompt.get("exchange_frozen")),
            "revisions": revisions,
        }
    return result


def selected_exchange(exchange):
    revision = next(row for row in exchange["revisions"] if row["selected"])
    return revision["prompt"], next(row for row in revision["answers"] if row["selected"])


def expand_complete_history(groups, versions, exchanges):
    """Keep each edited prompt immediately before its own answers in exports."""
    result = []
    for group in groups:
        exchange = next((exchanges[m["id"]] for m in group["messages"] if m["id"] in exchanges), None)
        if exchange and len(group["messages"]) == 2:
            for revision in exchange["revisions"]:
                label = {"exchange_revision": revision["number"], "exchange_revision_id": revision["id"],
                         "exchange_effective": revision["selected"]}
                result.append({**revision["prompt"], **label})
                result.extend({**answer, **label} for answer in revision["answers"])
        else:
            for message in group["messages"]:
                result.extend(versions.get(message["id"], [message]))
    return result


def regeneration_usage(database, user_id, window, *, edits=False):
    try:
        rows = fetch_pages(lambda: database.table(REQUESTS).select(
            "*"
        ).eq("user_id", user_id).order("request_id"))
    except APIError as error:
        if not schema_missing(error):
            raise
        return None
    if edits and not any("edit_prompt" in row for row in rows):
        return None
    rows = [row for row in rows if in_window(row["started_at"], window)
            and (row.get("edit_prompt") is not None) == edits]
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


def install_regeneration_routes(app, database, provider_chat, capture_preferences=None, attempt_resolver=resolve_model_attempts):
    # Staged rollout: legacy behavior remains the default until operator review.
    # Enabled + missing/failed contract is fail-closed; never downgrade a claimed v1 operation.
    lifetime_enabled = os.environ.get("TARVX_REGEN_LIFETIME_ENABLED", "0") == "1"

    def rpc(name, **params):
        data = database().rpc("tarvx_regen_" + name, params).execute().data
        if not isinstance(data, dict):
            raise RuntimeError("Unconfirmed regeneration operation")
        return data

    def unavailable():
        return jsonify(error="Could not complete the response operation. Check its status before trying again."), 503

    def reply(result):
        state = result["state"]
        errors = {
            "missing": (404, "Conversation or response version not found."),
            "ineligible": (409, "Only the latest completed reply can be changed. Check status."),
            "busy": (409, "A generation is already active or unresolved. Check its status."),
            "invalid_edit": (400, "Enter a changed prompt of at most 32,000 characters."),
            "duplicate": (409, "This request has already been received. Check status."),
            "changed": (409, "The previous request has changed. Check status before retrying."),
            "unknown": (503, "The outcome is unclear. Check saved status before trying again."),
            "failed": (502, "The selected models could not generate another response. Your saved answer is unchanged."),
            "superseded": (409, "This request was superseded. Check saved status."),
        }
        if state in errors:
            code, error = errors[state]
            return jsonify(**result, error=error), code
        response = jsonify(result)
        response.headers["Cache-Control"] = "private, no-store"
        return response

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
        state = None
        phase = "operation_status"
        try:
            state = rpc("lifetime_status" if lifetime_enabled else "status", uid=uid, cid=conversation_id)
            # Capability is advertised only after the selected database protocol responds.
            state["lifetime_protocol"] = 1 if lifetime_enabled else 0
            if state["state"] != "ready":
                return reply(state)
            phase = "response_history"
            originals = fetch_pages(lambda: database().table("messages").select("*")
                                    .eq("conversation_id", conversation_id).order("id"))
            state["assistant_results"] = [str(row["id"]) for row in originals if row.get("role")=="ai"
                and isinstance(row.get("ai_model_usage"),dict) and row["ai_model_usage"].get("tarvx_assistant") is True]
            state["pending_send"] = any(row["role"] == "user" and row.get("status") == "pending"
                                        for row in originals)
            rows = read_versions(database(), uid, conversation_id)
            state["versions"] = version_rows(originals, rows)
            exchanges = exchange_rows(originals, rows)
            if exchanges:
                state["exchanges"] = exchanges
            state["failed_prompts"] = [str(row["id"]) for row in originals if row["role"] == "user"
                                       and row.get("managed_prompt") and row.get("status") == "failed"]
            active = state.get("active")
            if active and active["conversation_id"] == conversation_id:
                operations = database().table(REQUESTS).select("*").eq("user_id", uid).eq(
                    "conversation_id", conversation_id).eq("request_id", active["id"]).execute().data
                if operations and operations[0].get("edit_prompt") is not None:
                    active["edit_prompt"] = operations[0]["edit_prompt"]
                    active["cancel_result"] = operations[0].get("cancel_result")
            if requested is not None:
                results = database().table(REQUESTS).select("*").eq("user_id", uid).eq(
                    "conversation_id", conversation_id).eq("request_id", requested).execute().data
                state["requested"] = results[0]["state"] if results else "not_found"
                state["requested_cancel"] = results[0].get("cancel_result") if results else None
            for field in ("answer_id", "prompt_id"):
                if state.get(field) is not None:
                    state[field] = str(state[field])
            if state.get("active"):
                for field in ("conversation_id", "answer_id"):
                    state["active"][field] = str(state["active"][field])
            return reply(state)
        except Exception as error:
            missing_contract = isinstance(error, APIError) and schema_missing(error)
            current_app.logger.warning("Regeneration read failed at %s (%s)", phase,
                                       "missing_contract" if missing_contract else type(error).__name__)
            send_safe = (
                requested is None and state is not None and state.get("state") == "ready"
                and "active" in state and state["active"] is None and state.get("pending_send") is False
            )
            # A history read may fail before pending_send is known even when
            # the operation RPC returned clear. Recheck the minimal owned-send
            # prerequisites independently; never downgrade an unresolved receipt.
            operation_clear = (state is not None and state.get("state") == "ready"
                               and "active" in state and state["active"] is None)
            if requested is None and not send_safe and (phase == "operation_status" or operation_clear):
                send_safe = ordinary_send_is_clear(uid, conversation_id, missing_contract)
            response = jsonify(state="unavailable" if missing_contract else "status_unverified",
                               error_code="regeneration_schema_missing" if missing_contract else "regeneration_status_unverified",
                               send_safe=send_safe, error="Could not check response status. Try again.")
            response.headers["Cache-Control"] = "private, no-store"
            return response, 503

    def ordinary_send_is_clear(uid, cid, missing_contract):
        # Independent of the regeneration RPC. The existing message INSERT
        # guard still rejects an operation that starts after these reads.
        try:
            db = database()
            if not db.table("conversations").select("id").eq("id", cid).eq("user_id", uid).limit(1).execute().data:
                return False
            if db.table("messages").select("id").eq("conversation_id", cid).eq("role", "user").eq(
                "status", "pending"
            ).limit(1).execute().data:
                return False
            try:
                for status in ("running", "unknown"):
                    if db.table(REQUESTS).select("request_id").eq("user_id", uid).eq("conversation_id", cid).eq(
                        "state", status
                    ).limit(1).execute().data:
                        return False
            except APIError as error:
                if not (missing_contract and schema_missing(error)):
                    return False
            return True
        except Exception:
            return False

    def owned_prompt_target(uid, cid, pid):
        db = database()
        if not db.table("conversations").select("id").eq("id", cid).eq("user_id", uid).execute().data:
            return None
        prompts = db.table("messages").select("*").eq("conversation_id", cid).eq("id", pid).eq("role", "user").execute().data
        if not prompts:
            return None
        prompt = prompts[0]
        if not prompt.get("verified_prompt") and not prompt.get("managed_prompt"):
            return None
        rows = db.table("messages").select("id").eq("conversation_id", cid).eq("role", "ai").eq(
            "reply_to_message_id", pid).execute().data
        if prompt.get("verified_prompt") and prompt.get("status") == "completed" and len(rows) == 1:
            return {"answer_id": rows[0]["id"]}
        if prompt.get("managed_prompt") and prompt.get("status") == "failed" and not rows:
            return {"answer_id": None}
        return None

    @app.post("/conversation/<int:conversation_id>/regeneration")
    @app.post("/conversation/<int:conversation_id>/regeneration/edit")
    def regenerate_response(conversation_id):
        editing = request.path.endswith("/edit")
        if "user_id" not in session:
            return jsonify(error="Please log in again."), 401
        if request.content_length is None or request.content_length > (400000 if editing else 1024):
            return jsonify(error="Invalid request size."), 400
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify(error="Invalid regeneration request."), 400
        aid = answer_id(data.get("prompt_id" if editing else "answer_id"))
        if aid is None:
            return jsonify(error="Invalid reply ID."), 400
        uid = session["user_id"]
        try:
            owned = database().table("conversations").select("model_id, fallback_mode, fallback_models").eq("id", conversation_id).eq("user_id", uid).execute().data
            if not owned:
                return jsonify(error="Conversation not found."), 404
            target_query=database().table("messages").select("ai_model_usage").eq("conversation_id",conversation_id).eq("role","ai")
            target_rows=(target_query.eq("reply_to_message_id",aid) if editing else target_query.eq("id",aid)).limit(1).execute().data
            if target_rows and isinstance(target_rows[0].get("ai_model_usage"),dict) and target_rows[0]["ai_model_usage"].get("tarvx_assistant") is True:
                return jsonify(error="Saved assistant results cannot be regenerated or edited into a new action. Open Tasks or Memory to review the authoritative receipt.",outcome="rejected",retry_allowed=False),409
            from backend.global_routing import RoutingError
            service=current_app.extensions['global_routing']
            route, route_keys, global_order=service.current(uid)
            if not lifetime_enabled and (any(model_provider(mid) != 'gemini' for mid in global_order)
                                         or (route['mode'] != 'off' and route['max_attempts'] > 3)):
                return jsonify(error='Regeneration lifecycle activation is required for this saved route. Verify UI_12A and enable TARVX_REGEN_LIFETIME_ENABLED privately before retrying.'),409
            if type(data.get('routing_revision')) is not int or data['routing_revision']!=route['revision'] or data.get('credential_revision')!=route_keys.revision:
                return jsonify(error='Global model or key settings changed. Reload and review before regenerating.'),409
            if data.get('confirmed_models') != global_order:
                return jsonify(error='Review the exact saved recipient order before regenerating or resending.'),409
            if data.get('workspace_grant') or data.get('workspace_expected'):
                return jsonify(error='One-send Dropbox files cannot be reused by Regenerate or Save & Resend. Select and consent to the file in a new manual send.'),409
            g.routing_snapshot,g.routing_key_revision=route,route_keys.revision
        except Exception:
            return unavailable()
        try:
            rid = request_uuid(data.get("request_id"))
            replace = data.get("replace")
            if replace is not None:
                replace = request_uuid(replace)
                if data.get("acknowledged") is not True:
                    raise ValueError
        except ValueError:
            return jsonify(error="Invalid request ID or missing recovery acknowledgment."), 400

        edited = data.get("prompt") if editing else None
        if editing:
            if not isinstance(edited, str) or not edited.strip() or len(edited.strip()) > 32000 or "\x00" in edited:
                return reply({"state": "invalid_edit"})
            edited = edited.strip()
        try:
            revision = None if data.get("revision_id") is None else request_uuid(data["revision_id"])
        except ValueError:
            return jsonify(error="Invalid revision ID."), 400
        lifetime = RegenerationLifetime(rpc, uid, conversation_id, aid, rid, route, route_keys.revision) if lifetime_enabled else None
        try:
            if capture_preferences is not None:
                capture_preferences()
            if editing:
                target = owned_prompt_target(uid, conversation_id, aid)
                aid = target and target["answer_id"]
                if aid is None:
                    return reply({"state": "missing"})
            params = dict(uid=uid, cid=conversation_id, aid=aid, rid=rid, replace_id=replace)
            if lifetime:
                lifetime.identity['aid'] = aid
                result = lifetime.claim(params, global_order, edited=edited, revision=revision,
                                        check_revision=editing or "revision_id" in data)
            elif editing or "revision_id" in data:
                result = rpc("exchange_claim", **params, edited=edited,
                             expected_revision=revision, check_revision=True)
            else:
                result = rpc("claim", **params)
        except Exception:
            return unavailable()
        if result["state"] != "claimed":
            return reply(result)

        payload = {}
        observed = []
        skipped = []
        quota_error = None
        usage = usage_request(uid, f"regenerate:{conversation_id}:{rid}")
        try:
            prompt = result.get("prompt")
            if prompt is None:  # Pre-upgrade Feature 6 RPC
                prompt = database().table("messages").select("content").eq(
                    "id", result["prompt_id"]).eq("conversation_id", conversation_id).execute().data[0]["content"]
            order = global_order
            payload["ai_preferred_model_id"] = order[0]

            def invoke(model):
                if not lifetime:
                    chat = provider_chat(conversation_id, uid, model, before_id=result["prompt_id"])
                start = perf_counter()
                dispatched = False
                try:
                    service.verify(uid,route,route_keys.revision)
                    if lifetime:
                        blocked = blocked_models(usage, route_keys, [model])
                        if blocked:
                            lifetime.skip(model)
                            raise blocked[model]
                        chat = provider_chat(conversation_id, uid, model, before_id=result["prompt_id"])
                        service.verify(uid,route,route_keys.revision)
                        lifetime.begin(model)
                    with model_dispatch(usage, route_keys, model):
                        dispatched = True
                        response = chat.send_message(prompt)
                except QuotaBlocked:
                    if lifetime and lifetime.ticket is not None:
                        lifetime.returned(undispatched=True)
                    raise
                except Exception as error:
                    code = getattr(error, "code", None)
                    if not lifetime or dispatched:
                        observed.append({"model_id": model, "result": "error" if isinstance(code, int) else "unknown",
                                         "status_code": code if isinstance(code, int) else None,
                                         "elapsed_ms": round((perf_counter() - start) * 1000)})
                    if lifetime and lifetime.ticket is not None:
                        lifetime.returned(uncertain=not isinstance(code, int))
                    raise
                payload["ai_model_id"] = model
                payload["ai_model_usage"] = safe_usage_metadata(response)
                version = getattr(response, "model_version", None)
                payload["ai_model_version"] = str(version) if version is not None else None
                if lifetime:
                    observed.append({"model_id": model, "result": "success", "status_code": None,
                                     "elapsed_ms": round((perf_counter() - start) * 1000)})
                    lifetime.returned()
                return response

            response, _, attempts = run_model_fallback(order, invoke, route['max_attempts'], skipped=skipped)
            payload.update(content=response.text, ai_model_attempts=attempts)
            outcome = "saved"
        except QuotaBlocked as error:
            quota_error = error
            outcome = "failed"
        except ModelAttemptsFailed as error:
            payload["ai_model_attempts"] = error.attempts
            outcome = "failed"
        except Exception:
            if observed:
                payload["ai_model_attempts"] = observed
            outcome = "unknown" if observed else "failed"

        def finish():
            result = lifetime.finish(outcome, payload) if lifetime else rpc("finish", uid=uid, rid=rid, outcome=outcome, payload=payload)
            if quota_error is not None and result.get("state") == "failed":
                return quota_error.response(state="failed")
            return reply(result)

        try:
            return finish()
        except Exception:
            # Only retry the idempotent database finalization, never the provider.
            try:
                return finish()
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
            expected = None if data.get("revision_id") is None else request_uuid(data["revision_id"])
        except ValueError:
            return jsonify(error="Invalid revision ID."), 400
        try:
            params = dict(uid=session["user_id"], cid=conversation_id, aid=aid, rid=rid)
            if "revision_id" in data or data.get("pick_revision") is True:
                return reply(rpc("exchange_select", **params, expected_revision=expected,
                                 pick_revision=data.get("pick_revision") is True, check_revision=True))
            return reply(rpc("select", **params))
        except Exception:
            return unavailable()

    @app.post("/conversation/<int:conversation_id>/regeneration/edit/cancel")
    def cancel_edited_generation(conversation_id):
        if "user_id" not in session:
            return jsonify(error="Please log in again."), 401
        if not valid_csrf(session.get("dashboard_csrf"), request.headers.get("X-CSRF-Token")):
            return jsonify(error="Invalid security token."), 403
        if request.content_length is None or request.content_length > 1024:
            return jsonify(error="Invalid request size."), 400
        data = request.get_json(silent=True)
        aid = answer_id(data.get("answer_id")) if isinstance(data, dict) else None
        if aid is None:
            return jsonify(error="Invalid reply ID."), 400
        try:
            rid = request_uuid(data.get("request_id"))
        except ValueError:
            return jsonify(error="Invalid request ID."), 400
        try:
            return reply(rpc("cancel_edit", uid=session["user_id"], cid=conversation_id, aid=aid, rid=rid))
        except APIError as error:
            if schema_missing(error):
                return jsonify(error="Install the edit cancellation migration before using Cancel generation."), 503
            return unavailable()
        except Exception:
            return unavailable()

    @app.post("/conversation/<int:conversation_id>/regeneration/delete")
    def delete_exchange(conversation_id):
        if "user_id" not in session:
            return jsonify(error="Please log in again."), 401
        if request.content_length is None or request.content_length > 1024:
            return jsonify(error="Invalid request size."), 400
        data = request.get_json(silent=True)
        pid = answer_id(data.get("prompt_id")) if isinstance(data, dict) else None
        if pid is None:
            return jsonify(error="Invalid prompt ID."), 400
        uid = session["user_id"]
        try:
            if owned_prompt_target(uid, conversation_id, pid) is None:
                return reply({"state": "missing"})
            return reply(rpc("delete_exchange", uid=uid, cid=conversation_id, pid=pid))
        except Exception:
            return unavailable()
