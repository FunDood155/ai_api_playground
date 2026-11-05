import os
import json
import re
import unicodedata
import csv
import secrets
from security_controls import configure_security, ensure_csrf_token, LoginThrottle, RegistrationThrottle
from dashboard_metrics import load_user_history, window_from_args, build_dashboard
from dashboard_activity import activity_months
from conversation_titles import (
    fallback_title, generate_title, issue_title_ticket,
    read_title_ticket, TitleAttempts, TITLE_LOG,
)
from dashboard_profile import (
    PRESET_AVATARS, get_account, profile_ready, safe_preferences,
    validate_preferences, process_avatar, avatar_updates, profile_save_message, THEMES, validate_appearance,
)
from datetime import datetime, timezone
from io import BytesIO
from pdf_export import create_conversation_pdf
from model_fallback import (
    DEFAULT_GEMINI_MODEL, MODEL_CATALOG, AUTO_BACKUP_ORDER, FALLBACK_MODES,
    normalize_backup_models, resolve_model_attempts,
    run_model_fallback, ModelAttemptsFailed,
    safe_usage_metadata, friendly_model_error,
)
#Passwd hashing
from werkzeug.security import generate_password_hash, check_password_hash

#Load env stuff
from dotenv import load_dotenv
load_dotenv()

#Gemini api key and model
from google import genai
from google.genai import errors, types
api_key = os.getenv("GEMINI_API_KEY")
client = genai.Client(
    api_key=api_key,
    # Exactly one SDK request per model: fallback has its own 3-attempt cap.
    http_options=types.HttpOptions(
        timeout=90000,
        retry_options=types.HttpRetryOptions(attempts=1)
    )
)
#Supabase Postgre SQL database
from supabase import create_client
from postgrest.exceptions import APIError as PostgrestAPIError
supabase_url = os.getenv("SUPABASE_URL")
supabase_key = os.getenv("SUPABASE_KEY")
supabase = create_client(supabase_url, supabase_key)

#Flask app
from flask import Flask, render_template, request, session, redirect, jsonify, url_for, send_file, make_response, flash
app = Flask(__name__)
app.secret_key = os.getenv("FLASK_SECRET_KEY")
if not app.secret_key:
    raise RuntimeError("FLASK_SECRET_KEY is missing from the environment.")
configure_security(app, os.getenv("APP_ENV", "development"))
# Keep the deployed RPC until the separately approved migration is verified.
app.config["AI_COMPLETION_RPC"] = os.getenv("AI_COMPLETION_RPC", "complete_ai_prompt_with_model")
if app.config["AI_COMPLETION_RPC"] not in {
    "complete_ai_prompt_with_model", "complete_ai_prompt_with_model_v2"
}:
    raise RuntimeError("AI_COMPLETION_RPC must name the legacy or prepared v2 completion RPC.")
login_throttle = LoginThrottle()
registration_throttle = RegistrationThrottle()
# Verify a password hash for unknown users too, without real credentials.
unknown_user_hash = generate_password_hash(secrets.token_urlsafe(32))
title_attempts = TitleAttempts()

@app.after_request
def private_authenticated_pages(response):
    if request.endpoint in {
        "home", "select_conversation", "new_chat", "search_messages",
        "generate_conversation_title", "get_export_messages", "export_conversation",
        "dashboard", "dashboard_export", "dashboard_profile_update",
        "set_conversation_model", "set_conversation_fallback", "model_availability",
        "rename_conversation", "delete_conversation", "login", "register", "logout",
    }:
        response.headers["Cache-Control"] = "private, no-store"
    return response


GEMINI_MODELS = {
    model_id: info["label"] for model_id, info in MODEL_CATALOG.items()
}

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

def require_owned_conversation(conversation_id, user_id):
    rows = supabase.table("conversations").select("id").eq(
        "id", conversation_id
    ).eq("user_id", user_id).execute().data
    if not rows:
        raise PermissionError("Conversation not found.")


def fail_owned_prompt(message_id, conversation_id, user_id, **metadata):
    # A delayed failure must not touch a deleted or no-longer-owned chat.
    try:
        require_owned_conversation(conversation_id, user_id)
        result = supabase.table("messages").update({"status": "failed", **metadata}).eq(
            "id", message_id
        ).eq("conversation_id", conversation_id).eq("role", "user").eq(
            "status", "pending"
        ).execute()
        return bool(result.data)
    except Exception:
        # Cleanup is best effort; never replace the safe original response with
        # database exception text (which can contain private request details).
        app.logger.warning("Prompt failure cleanup unavailable")
        return False


def unknown_chat_outcome(conversation_id, title, is_new):
    return jsonify({
        "conversation_id": conversation_id, "conversation_title": title,
        "is_new_conversation": is_new, "outcome": "unknown", "retry_allowed": False,
        "error_code": "outcome_unknown",
        "error": "The request outcome could not be confirmed. Review saved history before sending again.",
    }), 503


def create_conversation_chat(conversation_id, user_id, model_id):
    # Confirm that this conversation belongs to the logged-in user
    conversation = (
        supabase
        .table("conversations")
        .select("id")
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .execute()
    )

    if not conversation.data:
        raise PermissionError("Conversation not found.")

    # Load only this conversation's saved messages
    result = (
        supabase
        .table("messages")
        .select("role, content, status")
        .eq("conversation_id", conversation_id)
        .order("id")
        .execute()
    )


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

    return client.chats.create(
        model=model_id,
        history=history
    )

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

@app.route("/", methods=["GET", "POST"])
def home():
    if "user_id" not in session:
        if request.method == "POST":
            return jsonify({"error": "Please log in again."}), 401
        return redirect("/login")

    # Each browser tab identifies its own conversation.
    # GET reads the URL; POST reads the submitted form.
    raw_conversation_id = (
        request.form.get("conversation_id", "")
        if request.method == "POST"
        else request.args.get("conversation_id", "")
    )

    try:
        conversation_id = (
            int(raw_conversation_id)
            if raw_conversation_id
            else None
        )

        if conversation_id is not None and not 1 <= conversation_id <= 9223372036854775807:
            raise ValueError

    except (ValueError, TypeError):
        if request.method == "POST":
            return jsonify({
                "error": "Invalid conversation ID."
            }), 400

        return "Conversation not found.", 404

    # Load profile for chat avatar and new-conversation default preferences.
    user_account = None
    if request.method == "GET" or conversation_id is None:
        user_account = get_account(supabase, session["user_id"])

    # Conversation-specific settings always take precedence over profile defaults.
    preferences = safe_preferences(user_account)
    conversation_model = preferences["model"] if conversation_id is None else DEFAULT_GEMINI_MODEL
    fallback_mode = preferences["mode"] if conversation_id is None else "auto"
    fallback_models = preferences["backups"][:] if conversation_id is None else []
    conversation_title = None
    if conversation_id is not None:
        ownership = (
            supabase.table("conversations")
            .select("id, title, model_id, fallback_mode, fallback_models")
            .eq("id", conversation_id)
            .eq("user_id", session["user_id"])
            .execute()
        )

        if not ownership.data:
            if request.method == "POST":
                return jsonify({
                    "error": "Conversation not found."
                }), 404

            return "Conversation not found.", 404

        saved_settings = ownership.data[0]
        conversation_title = saved_settings.get("title")
        saved_model = saved_settings.get("model_id")
        if saved_model in GEMINI_MODELS:
            conversation_model = saved_model
        saved_mode = saved_settings.get("fallback_mode")
        if saved_mode in FALLBACK_MODES:
            fallback_mode = saved_mode
        saved_backups = saved_settings.get("fallback_models")
        if isinstance(saved_backups, list):
            fallback_models = saved_backups

    error = None

    if request.method == "POST":
        prompt = request.form.get("prompt", "").strip()

        if not prompt:
            return jsonify({"error": "Please enter a prompt."}), 400

        if len(prompt) > 32000:
            return jsonify({"error": "Prompt must be at most 32,000 characters."}), 400

        selected_model = request.form.get("model_id", conversation_model)
        if selected_model not in GEMINI_MODELS:
            return jsonify({"error": "Unsupported AI model."}), 400

        is_new_conversation = conversation_id is None

        if is_new_conversation:
            # New chats can choose a custom fallback order before the first prompt.
            fallback_mode = request.form.get("fallback_mode", fallback_mode)
            submitted_backups = request.form.getlist("backup_models")
            if fallback_mode not in FALLBACK_MODES:
                return jsonify({"error": "Unsupported fallback mode."}), 400
            if fallback_mode == "custom":
                try:
                    fallback_models = normalize_backup_models(
                        selected_model, submitted_backups
                    )
                except ValueError as error:
                    return jsonify({"error": str(error)}), 400
                if not fallback_models:
                    return jsonify({
                        "error": "Choose a backup or use Automatic."
                    }), 400
            else:
                if submitted_backups:
                    return jsonify({"error": "Unexpected backup models."}), 400
                fallback_models = []

            result = supabase.table("conversations").insert({
                "title": fallback_title(prompt),
                "user_id": session["user_id"],
                "model_id": selected_model,
                "fallback_mode": fallback_mode,
                "fallback_models": fallback_models
            }).execute()

            conversation_id = result.data[0]["id"]
            conversation_title = result.data[0]["title"]

        elif selected_model != conversation_model:
            # Keep the submitted primary model and stored backup list compatible.
            if fallback_mode == "custom":
                fallback_models = [
                    mid for mid in fallback_models if mid != selected_model
                ]
                if not fallback_models:
                    fallback_mode = "auto"
            model_update = supabase.table("conversations").update({
                "model_id": selected_model,
                "fallback_mode": fallback_mode,
                "fallback_models": fallback_models,
            }).eq("id", conversation_id).eq(
                "user_id", session["user_id"]
            ).execute()

            if not model_update.data:
                return jsonify({"error": "Conversation not found."}), 404

        # Recheck after creation/settings changes before accepting an inserted ID.
        try:
            require_owned_conversation(conversation_id, session["user_id"])
        except PermissionError:
            return jsonify({"error": "Conversation not found."}), 404

        # Save the user's prompt
        try:
            result = supabase.table("messages").insert({
                "conversation_id": conversation_id,
                "role": "user",
                "content": prompt,
                "status": "pending"
            }).execute()

        except PostgrestAPIError as e:
            if (
                str(e.code) == "23505"
                and "one_pending_prompt_per_conversation" in str(e)
            ):
                return jsonify({
                    "error_code": "request_in_progress",
                    "error": "Another message is already being processed in this conversation. Please wait."
                }), 409

            raise

        message_id = result.data[0]["id"]
        completion_started = False

        try:
            model_order = resolve_model_attempts(
                selected_model, fallback_mode, fallback_models
            )

            def invoke_model(model_id):
                # Every attempt gets a fresh chat reconstructed from only
                # this authenticated conversation's completed exchanges.
                chat = create_conversation_chat(
                    conversation_id, session["user_id"], model_id
                )
                return chat.send_message(prompt)

            response, used_model, attempts = run_model_fallback(
                model_order, invoke_model
            )
            model_version = getattr(response, "model_version", None)

            # Save response + model attribution in the SAME transaction.
            # The earlier complete_ai_prompt RPC remains untouched.
            require_owned_conversation(conversation_id, session["user_id"])
            completion_params = {
                "p_message_id": message_id,
                "p_conversation_id": conversation_id,
                "p_reply": response.text,
                "p_model_id": used_model,
                "p_preferred_model_id": selected_model,
                "p_model_version": (
                    str(model_version) if model_version is not None else None
                ),
                "p_model_attempts": attempts,
                "p_model_usage": safe_usage_metadata(response),
            }
            rpc_name = app.config["AI_COMPLETION_RPC"]
            if rpc_name == "complete_ai_prompt_with_model_v2":
                completion_params["p_user_id"] = session["user_id"]
            completion_started = True
            completion = supabase.rpc(rpc_name, completion_params).execute()

            if completion.data is not True:
                return jsonify({
                    "conversation_id": conversation_id,
                    "conversation_title": conversation_title,
                    "is_new_conversation": is_new_conversation,
                    "user_message": prompt,
                    "outcome": "unknown", "retry_allowed": False,
                    "error_code": "request_expired",
                    "error": "This request could not be completed. Review saved history before sending again."
                }), 409

            # Only a successfully persisted first reply grants title eligibility.
            # Issuing this optional ticket cannot turn a saved chat into an error.
            title_ticket = None
            if is_new_conversation and session.get("dashboard_csrf"):
                try:
                    title_ticket = issue_title_ticket(
                        app.secret_key, session["dashboard_csrf"], session["user_id"],
                        conversation_id, message_id, conversation_title,
                    )
                except Exception:
                    pass

            # Return data instead of redirecting/reloading
            return jsonify({
                "conversation_id": conversation_id,
                "conversation_title": conversation_title,
                "is_new_conversation": is_new_conversation,
                "title_ticket": title_ticket,
                "user_message": prompt,
                "outcome": "saved",
                "ai_message": response.text,
                "model_used": used_model,
                "model_used_label": GEMINI_MODELS[used_model],
                "model_version": (
                    str(model_version) if model_version is not None else None
                ),
                "preferred_model": selected_model,
                "fallback_used": used_model != selected_model,
                "attempt_count": len(attempts),
                "attempted_models": [a["model_id"] for a in attempts],
            })

        except PermissionError:
            if completion_started:
                return unknown_chat_outcome(conversation_id, conversation_title, is_new_conversation)
            fail_owned_prompt(message_id, conversation_id, session["user_id"])

            return jsonify({
                "error": "Conversation not found."
            }), 404

        except ModelAttemptsFailed as e:
            if completion_started:
                return unknown_chat_outcome(conversation_id, conversation_title, is_new_conversation)
            # No AI message was generated. Save the actual failed attempts
            # on the pending user prompt instead, in the same row update.
            # Keep the user prompt's content intact for retries and exports.
            failed = fail_owned_prompt(
                message_id, conversation_id, session["user_id"],
                ai_preferred_model_id=selected_model, ai_model_attempts=e.attempts,
            )
            if not failed:
                return unknown_chat_outcome(conversation_id, conversation_title, is_new_conversation)

            error_message, http_status = friendly_model_error(e)
            return jsonify({
                "conversation_id": conversation_id,
                "conversation_title": conversation_title,
                "is_new_conversation": is_new_conversation,
                "user_message": prompt,
                "outcome": "failed", "retry_allowed": True,
                "error_code": "models_exhausted",
                "error": error_message,
                "attempted_models": [a["model_id"] for a in e.attempts],
            }), http_status

        except Exception:
            # A transport/DB error may arrive after remote execution committed.
            # Never change the pending state or repeat the provider call here.
            app.logger.warning("Chat outcome could not be confirmed")
            return unknown_chat_outcome(conversation_id, conversation_title, is_new_conversation)

    # GET: load the page and conversation history
    conversations = (
        supabase
        .table("conversations")
        .select("*")
        .eq("user_id", session["user_id"])
        .order("created_at", desc=True)
        .execute()
    ).data

    messages = []

    if conversation_id is not None:
        result = (
            supabase
            .table("messages")
            .select("*")
            .eq("conversation_id", conversation_id)
            .order("created_at")
            .execute()
        )
        messages = filter_duplicate_failed_messages(result.data)

    error = session.pop("error", error)

    if "dashboard_csrf" not in session:
        session["dashboard_csrf"] = secrets.token_urlsafe(32)

    return render_template(
        "index.html",
        messages=messages,
        conversations=conversations,
        conversation_id=conversation_id,
        selected_model=conversation_model,
        gemini_models=GEMINI_MODELS,
        model_catalog=MODEL_CATALOG,
        auto_backup_order=AUTO_BACKUP_ORDER,
        fallback_mode=fallback_mode,
        fallback_models=fallback_models,
        appearance=preferences["appearance"],
        profile_avatar_image=(user_account or {}).get("avatar_image"),
        profile_avatar_preset=(user_account or {}).get("avatar_preset", "initial"),
        profile_display_name=(user_account or {}).get("display_name"),
        error=error
    )

@app.route("/conversation/<int:conversation_id>/title", methods=["POST"])
def generate_conversation_title(conversation_id):
    if "user_id" not in session:
        return jsonify({"error": "Please log in again."}), 401
    csrf = session.get("dashboard_csrf", "")

    payload = request.get_json(silent=True) or {}
    ticket = read_title_ticket(app.secret_key, csrf, payload.get("ticket") if isinstance(payload, dict) else None)
    if not ticket or ticket.get("user_id") != session["user_id"] or ticket.get("conversation_id") != conversation_id:
        return jsonify({"error": "Invalid or expired title request."}), 403

    user_id = session["user_id"]
    key = (user_id, conversation_id)

    def owned_conversation():
        rows = supabase.table("conversations").select("id, title").eq(
            "id", conversation_id
        ).eq("user_id", user_id).execute().data
        return rows[0] if rows else None

    def unchanged(conversation):
        return jsonify({"conversation_id": conversation_id,
                        "title": conversation["title"], "updated": False})

    try:
        conversation = owned_conversation()
        if conversation is None:
            return jsonify({"error": "Conversation not found."}), 404
        if conversation["title"] != ticket.get("fallback"):
            TITLE_LOG.warning("[AI Title] Skipped: current title differs from fallback")
            return unchanged(conversation)

        # Read only the owned chat's first user message, never a client prompt.
        rows = supabase.table("messages").select("id, content, status").eq(
            "conversation_id", conversation_id
        ).eq("role", "user").order("id").limit(1).execute().data
        if not rows or rows[0]["id"] != ticket.get("message_id") or rows[0].get("status") != "completed":
            TITLE_LOG.warning("[AI Title] Skipped: first prompt not eligible")
            return unchanged(conversation)
        prompt = rows[0].get("content")
        if not isinstance(prompt, str) or fallback_title(prompt) != conversation["title"]:
            TITLE_LOG.warning("[AI Title] Skipped: first-prompt fallback mismatch")
            return unchanged(conversation)
        if not title_attempts.claim(key):
            TITLE_LOG.warning("[AI Title] Skipped: duplicate or cancelled attempt")
            return unchanged(conversation)

        title = generate_title(client, prompt)
        if title is None:
            return unchanged(owned_conversation() or conversation)

        def save():
            return supabase.table("conversations").update({"title": title}).eq(
                "id", conversation_id
            ).eq("user_id", user_id).eq("title", ticket["fallback"]).execute().data

        updated = title_attempts.finish(key, save)
        if updated is None:
            TITLE_LOG.warning("[AI Title] Save skipped by manual-rename/attempt guard")
        elif not updated:
            TITLE_LOG.warning("[AI Title] Save did not update database row")
        else:
            TITLE_LOG.warning("[AI Title] AI title saved successfully")
        current = owned_conversation()
        if current is None:
            return jsonify({"error": "Conversation not found."}), 404
        return jsonify({"conversation_id": conversation_id,
                        "title": current["title"], "updated": bool(updated)})
    except Exception as exc:
        TITLE_LOG.warning("[AI Title] Backend save/check exception (%s)", type(exc).__name__)
        # No provider/DB details or prompt contents are exposed by this optional path.
        return jsonify({"conversation_id": conversation_id, "title": None,
                        "updated": False, "error": "Title unavailable."}), 503


@app.route("/search-messages", methods=["GET"])
def search_messages():

    if "user_id" not in session:
        return jsonify({"error": "Please log in again."}), 401

    query = request.args.get("q", "").strip()
    # Filter search results by message sender.
    search_role = request.args.get("role", "all").lower()

    if search_role not in ("all", "user", "ai"):
        return jsonify({
            "error": "Unsupported search role."
        }), 400

    # Avoid unnecessary database searches
    if len(query) < 2:
        return jsonify({"conversation_ids": []})

    if len(query) > 100:
        return jsonify({"error": "Search is too long."}), 400

    try:
        # Find conversations owned by the logged-in user
        owned = (
            supabase.table("conversations")
            .select("id")
            .eq("user_id", session["user_id"])
            .execute()
        )

        owned_ids = [row["id"] for row in owned.data]

        if not owned_ids:
            return jsonify({"conversation_ids": []})

        # Treat SQL wildcard characters as literal search text
        safe_query = (
            query
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )


        # Search only messages belonging to owned conversations

        # Search only messages belonging to owned conversations.
        search_query = (
            supabase.table("messages")
            .select("id, conversation_id, role, content")
            .in_("conversation_id", owned_ids)
            .ilike("content", f"%{safe_query}%")
        )

        # Apply sender filtering before retrieving results.
        if search_role != "all":
            search_query = search_query.eq("role", search_role)

        result = (
            search_query
            .order("id", desc=True)
            .limit(1000)
            .execute()
        )


        matching_ids = set()
        previews = []

        for message in result.data:
            conversation_id = message["conversation_id"]

            # Show only the latest matching message
            # from each conversation.
            if conversation_id in matching_ids:
                continue

            matching_ids.add(conversation_id)

            content = " ".join(
                (message.get("content") or "").split()
            )

            match_position = content.lower().find(query.lower())

            # Include context before and after the keyword.
            start = max(0, match_position - 50)
            end = min(
                len(content),
                match_position + len(query) + 90
            )

            preview = content[start:end]

            if start > 0:
                preview = "..." + preview

            if end < len(content):
                preview += "..."

            previews.append({
                "conversation_id": conversation_id,
                "message_id": message["id"],
                "role": message["role"],
                "preview": preview
            })

        return jsonify({
            "conversation_ids": sorted(matching_ids),
            "matches": previews
        })


    except Exception:
        app.logger.warning("Message search failed")

        return jsonify({
            "error": "Message search is temporarily unavailable."
        }), 503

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


def parse_export_date_range():
    """Read optional UTC date boundaries from the request."""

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

    start = parse_boundary(request.args.get("start_utc"))
    end = parse_boundary(request.args.get("end_utc"))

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


@app.route("/export-conversation/<int:conversation_id>/messages",methods=["GET"])
def get_export_messages(conversation_id):

    if "user_id" not in session:
        return jsonify({"error": "Please log in again."}), 401

    export_mode = request.args.get("mode", "clean").lower()

    if export_mode not in ("clean", "complete", "successful"):
        return jsonify({"error": "Unsupported export mode."}), 400

    try:
        start, end = parse_export_date_range()
    except ValueError as error:
        return jsonify({"error": str(error)}), 400    

    try:
        ownership = (
            supabase.table("conversations")
            .select("id")
            .eq("id", conversation_id)
            .eq("user_id", session["user_id"])
            .execute()
        )

        if not ownership.data:
            return jsonify({
                "error": "Conversation not found."
            }), 404

        messages = []
        page_size = 500
        offset = 0

        while True:
            result = (
                supabase.table("messages")
                .select("id, role, content, status, created_at")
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

        groups = build_dated_export_groups(
            messages, export_mode, start, end
        )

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

        response = jsonify({
            "conversation_id": conversation_id,
            "mode": export_mode,
            "items": items
        })

        response.headers["Cache-Control"] = "no-store"
        return response

    except Exception:
        app.logger.warning("Unable to load selectable messages")

        return jsonify({
            "error": "Unable to load messages right now."
        }), 503

@app.route("/export-conversation/<int:conversation_id>",methods=["GET", "POST"])
def export_conversation(conversation_id):

    if "user_id" not in session:
        if request.method == "POST":
            return "Please log in again.", 401

        return redirect(url_for("login"))

    export_format = request.args.get("format", "txt").lower()

    if export_format not in ("txt", "md", "pdf", "json"):
        return "Unsupported export format.", 400

    export_mode = request.args.get("mode", "clean").lower()

    if export_mode not in ("clean", "complete", "successful"):
        return "Unsupported export mode.", 400

    try:
        start, end = parse_export_date_range()
    except ValueError as error:
        return str(error), 400    

    # Confirm conversation ownership
    conversation_result = (
        supabase.table("conversations")
        .select("id, title")
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )

    if not conversation_result.data:
        return "Conversation not found.", 404

    conversation = conversation_result.data[0]

    # Load all saved messages in chronological order
    messages = []
    page_size = 500
    offset = 0

    while True:
        result = (
            supabase.table("messages")
            .select("id, role, content, created_at, status, ai_model_id, ai_preferred_model_id, ai_model_version, ai_model_attempts, ai_model_usage")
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

    groups = build_dated_export_groups(
        messages, export_mode, start, end
    )

    selected_ids = None

    if request.method == "POST":
        if request.form.get("selection") != "selected":
            return "Invalid selection request.", 400

        raw_ids = request.form.getlist("group_ids")

        if not raw_ids or len(raw_ids) > 5000:
            return "Invalid number of selected entries.", 400

        if any(
            not value.isascii()
            or not value.isdigit()
            or len(value) > 18
            for value in raw_ids
        ):
            return "Invalid selection IDs.", 400

        selected_ids = {int(value) for value in raw_ids}

        if len(selected_ids) != len(raw_ids):
            return "Duplicate selection IDs.", 400

        # Only IDs from the filtered, authorized conversation
        # are permitted.
        allowed_ids = {group["id"] for group in groups}

        if not selected_ids.issubset(allowed_ids):
            return "Invalid message selection.", 400

        groups = [
            group
            for group in groups
            if group["id"] in selected_ids
        ]

    # Convert selected groups back into chronological messages.
    messages = [
        message
        for group in groups
        for message in group["messages"]
    ]

    if selected_ids is not None and not messages:
        return "No messages selected.", 400

    filename_base = build_export_filename(
        conversation["title"],
        conversation_id,
        export_mode,
        selected=selected_ids is not None
    )

    # Structured export uses the same authorized, filtered messages.
    if export_format == "json":
        export_data = {
            "conversation_id": conversation_id,
            "title": conversation["title"],
            "export_mode": export_mode,
            "selected_messages_only": selected_ids is not None,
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
                }
                for message in messages
            ]
        }

        file_data = BytesIO(
            (json.dumps(export_data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )
        file_data.seek(0)

        response = send_file(
            file_data,
            mimetype="application/json",
            as_attachment=True,
            download_name=f"{filename_base}.json"
        )
        response.headers["Cache-Control"] = "no-store"
        return response

    # Generate PDF using the same authenticated conversation data
    if export_format == "pdf":

        pdf_file = create_conversation_pdf(
            conversation["title"],
            messages,
            model_labels=GEMINI_MODELS
        )

        response = send_file(
            pdf_file,
            mimetype="application/pdf",
            as_attachment=True,
            download_name=f"{filename_base}.pdf"
        )

        response.headers["Cache-Control"] = "no-store"

        return response

    # Construct the exported transcript
    lines = []

    if export_format == "md":
        lines.append(f"# {conversation['title']}")
        lines.append("")
        lines.append("Exported from AI API Playground")
        lines.append("")
    else:
        lines.append(conversation["title"])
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

    export_text = "\n".join(lines)

    # Create file in memory
    file_data = BytesIO(export_text.encode("utf-8"))
    file_data.seek(0)

    mimetype = (
        "text/markdown"
        if export_format == "md"
        else "text/plain"
    )

    response = send_file(
        file_data,
        mimetype=mimetype,
        as_attachment=True,
        download_name=f"{filename_base}.{export_format}"
    )

    # Avoid caching private conversation downloads
    response.headers["Cache-Control"] = "no-store"

    return response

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

@app.route("/dashboard", methods=["GET"])
def dashboard():
    if "user_id" not in session:
        return redirect(url_for("login"))

    tabs = ("Overview", "Analytics", "Activity", "Profile", "Admin")
    requested_tab = request.args.get("tab", "overview").lower()
    active_tab = next((tab for tab in tabs if tab.lower() == requested_tab), "Overview")
    account = get_account(supabase, session["user_id"])
    if account is None:
        session.clear()
        return redirect(url_for("login"))

    try:
        window = window_from_args(request.args)
    except ValueError as exc:
        return str(exc), 400

    stats = None
    if active_tab in ("Overview", "Analytics", "Activity"):
        conversations, messages = load_user_history(supabase, session["user_id"])
        stats = build_dashboard(conversations, messages, window, GEMINI_MODELS)

    # Session-bound token protects profile POSTs independently of SameSite cookies.
    if "dashboard_csrf" not in session:
        session["dashboard_csrf"] = secrets.token_urlsafe(32)

    public_account = {
        key: account.get(key) for key in
        ("id", "username", "created_at", "display_name", "avatar_preset", "avatar_image")
    }
    response = make_response(render_template(
        "dashboard.html", tabs=tabs, active_tab=active_tab,
        stats=stats, window=window, account=public_account,
        activity_calendar=activity_months(stats["heatmap"]) if active_tab == "Activity" else [],
        preferences=safe_preferences(account),
        profile_ready=profile_ready(account), model_labels=GEMINI_MODELS,
        themes=THEMES, appearance_ready="appearance" in account,
        presets=PRESET_AVATARS, csrf_token=session["dashboard_csrf"]
    ))
    response.headers["Cache-Control"] = "private, no-store"
    return response


@app.route("/dashboard/export", methods=["GET"])
def dashboard_export():
    if "user_id" not in session:
        return redirect(url_for("login"))

    export_format = request.args.get("format", "csv")
    if export_format not in ("csv", "json"):
        return "Unsupported export format.", 400
    try:
        window = window_from_args(request.args)
    except ValueError as exc:
        return str(exc), 400

    conversations, messages = load_user_history(supabase, session["user_id"])
    data = build_dashboard(conversations, messages, window, GEMINI_MODELS)
    filename = "ai-playground-usage-" + window["key"] + "." + export_format

    if export_format == "json":
        response = make_response(jsonify({
            "period": window["label"], "summary": data["summary"],
            "models": data["models"], "fallback": data["fallback"],
            "requests": data["report_rows"], "attempts": data["attempt_rows"],
        }))
    else:
        from io import StringIO
        output = StringIO()
        columns = (
            "date_utc", "conversation_id", "message_id", "outcome",
            "preferred_model", "actual_model", "attempt_count", "model_attempt_ms",
            "input_tokens", "output_tokens", "thinking_tokens", "total_tokens"
        )
        writer = csv.DictWriter(output, fieldnames=columns)
        writer.writeheader()
        for row in data["report_rows"]:
            # Guard against spreadsheet formula execution in downloaded CSVs.
            safe_row = {
                key: ("'" + value if isinstance(value, str) and (value.lstrip(" \t\r\n").startswith(("=", "+", "-", "@")) or value.startswith(("\t", "\r", "\n"))) else value)
                for key, value in row.items()
            }
            writer.writerow(safe_row)
        response = make_response(output.getvalue())
        response.mimetype = "text/csv"
        response.headers["Content-Type"] = "text/csv; charset=utf-8"

    response.headers["Content-Disposition"] = 'attachment; filename="' + filename + '"'
    response.headers["Cache-Control"] = "private, no-store"
    return response


@app.route("/dashboard/profile", methods=["POST"])
def dashboard_profile_update():
    if "user_id" not in session:
        return redirect(url_for("login"))
    if request.content_length and request.content_length > 2 * 1024 * 1024:
        return "Profile upload exceeds the 2 MB request limit.", 413

    action = request.form.get("action")
    try:
        account = get_account(supabase, session["user_id"])
    except Exception:
        if action != "password":
            raise
        flash("Password change could not be confirmed. Try again later.", "error")
        return redirect(url_for("dashboard", tab="profile", edit="password"))
    if not account:
        session.clear()
        return redirect(url_for("login"))
    ready = "appearance" in account if action == "appearance" else profile_ready(account)
    if not ready:
        flash("Run the dashboard profile SQL migration before saving settings.", "error")
        return redirect(url_for("dashboard", tab="profile"))

    updates = {}
    saved = False
    password_error = None
    validated = False
    try:
        if action == "display_name":
            display_name = request.form.get("display_name", "").strip()
            if not 1 <= len(display_name) <= 60:
                raise ValueError("Display name must be between 1 and 60 characters.")
            updates["display_name"] = display_name

        elif action == "password":
            old = request.form.get("current_password", "")
            new = request.form.get("new_password", "")
            confirm = request.form.get("confirm_password", "")
            if not check_password_hash(account["password_hash"], old):
                password_error = "Current password is incorrect."
                raise ValueError(password_error)
            if new != confirm:
                password_error = "New passwords do not match."
                raise ValueError(password_error)
            if not 8 <= len(new) <= 128:
                password_error = "New password must be between 8 and 128 characters."
                raise ValueError(password_error)
            updates["password_hash"] = generate_password_hash(new)

        elif action == "avatar":
            updates = avatar_updates(
                request.form.get("avatar_action"),
                preset=request.form.get("avatar_preset"),
                upload=request.files.get("avatar_image"),
            )

        elif action == "appearance":
            updates = validate_appearance(request.form.get("appearance"))

        elif action == "preferences":
            updates = validate_preferences(request.form)

        else:
            raise ValueError("Unsupported profile action.")

        validated = True
        result = supabase.table("users").update(updates).eq(
            "id", session["user_id"]
        ).execute()
        if not result.data:
            raise ValueError("Profile could not be saved.")
        flash(profile_save_message(action, request.form.get("avatar_action")), "success")
        saved = True
    except ValueError as exc:
        if action == "password":
            message = password_error or "Password change could not be confirmed. Try again later."
        else:
            message = "Profile could not be saved. Try again later." if validated else str(exc)
        flash(message, "error")
    except Exception:
        if action == "password":
            flash("Password change could not be confirmed. Try again later.", "error")
        elif action != "appearance":
            raise
        else:
            # Do not expose database details or credentials in user-facing feedback.
            flash("Theme save could not be confirmed. Check the selected theme below, then try again if needed.", "error")

    edit = "avatar" if action == "avatar" else "password" if action == "password" and not saved else None
    # JavaScript restores the submitting user's scroll position after this reload.
    # Avoid anchors here: they cause an unwanted browser jump before restoration.
    return redirect(url_for("dashboard", tab="profile", edit=edit))


@app.route("/register", methods=["GET", "POST"])
def register():

    if request.method == "POST":

        if not registration_throttle.allow(request.remote_addr):
            return render_template("register.html", error="Too many registration attempts. Try again later."), 429

        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")

        if not username or not password:
            return render_template(
                "register.html",
                error="Please enter a username and password.",
                username=username
            ), 400

        if len(username) > 50 or not username.isprintable():
            return render_template("register.html", username=username,
                                   error="Username must be at most 50 characters and contain no control characters."), 400

        if not 8 <= len(password) <= 128:
            return render_template("register.html", username=username,
                                   error="Password must be 8–128 characters."), 400

        try:
            password_hash = generate_password_hash(password)
            supabase.table("users").insert({
                "username": username,
                "password_hash": password_hash
            }).execute()

        except PostgrestAPIError as e:

            if str(e.code) == "23505":
                return render_template(
                    "register.html",
                    error="This username is already taken. Please choose another username or log in.",
                    username=username
                ), 409

            return render_template("register.html", error="Registration could not be completed. Try again later."), 503
        except Exception:
            return render_template("register.html", error="Registration could not be completed. Try again later."), 503

        return redirect(url_for("login"))

    return render_template("register.html")

@app.route("/login", methods=["GET", "POST"])
def login():

    if request.method == "POST":

        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")
        # REMOTE_ADDR only; arbitrary forwarded headers are not trusted.
        if not login_throttle.allow(request.remote_addr, username):
            return render_template("login.html", error="Too many login attempts. Try again later."), 429

        try:
            # Find the user in the users table
            result = (
                supabase
                .table("users")
                .select("*")
                .eq("username", username)
                .execute()
            )

            user = result.data[0] if result.data else None
            password_matches = check_password_hash(
                user["password_hash"] if user else unknown_user_hash, password
            )
        except Exception:
            return render_template("login.html", error="Login could not be completed. Try again later."), 503
        if not user or not password_matches:
            return render_template(
                "login.html",
                error="Invalid username or password."
            )

        # Discard prior-account/anonymous state and rotate CSRF on authentication.
        session.clear()
        session.permanent = True
        ensure_csrf_token()
        session["user_id"] = user["id"]
        session["username"] = user["username"]

        return redirect("/")

    return render_template("login.html")

@app.route("/logout", methods=["POST"])
def logout():

    session.clear()

    return redirect("/login")

@app.route("/conversation/<int:conversation_id>")
def select_conversation(conversation_id):

    if "user_id" not in session:
        return redirect("/login")

    result = (
        supabase
        .table("conversations")
        .select("id")
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )

    if not result.data:
        return "Conversation not found.", 404

    return redirect(url_for(
        "home",
        conversation_id=conversation_id
    ))

@app.route("/new-chat")
def new_chat():
    if "user_id" not in session:
        return redirect("/login")

    return redirect(url_for("home"))


@app.route("/conversation/<int:conversation_id>/model", methods=["POST"])
def set_conversation_model(conversation_id):
    if "user_id" not in session:
        return jsonify({"error": "Please log in again."}), 401

    model_id = request.form.get("model_id", "")
    if model_id not in GEMINI_MODELS:
        return jsonify({"error": "Unsupported AI model."}), 400

    existing = (
        supabase.table("conversations")
        .select("id, fallback_mode, fallback_models")
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )
    if not existing.data:
        return jsonify({"error": "Conversation not found."}), 404

    config = existing.data[0]
    mode = config.get("fallback_mode") or "auto"
    backups = config.get("fallback_models")
    if not isinstance(backups, list):
        backups = []

    if mode == "custom":
        # Remove any backup that is now the preferred model.
        backups = [mid for mid in backups if mid != model_id]
        if not backups:
            mode = "auto"

    result = (
        supabase.table("conversations")
        .update({
            "model_id": model_id,
            "fallback_mode": mode,
            "fallback_models": backups
        })
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )
    if not result.data:
        return jsonify({"error": "Conversation not found."}), 404

    return jsonify({
        "model_id": model_id,
        "fallback_mode": mode,
        "fallback_models": backups,
    })


@app.route("/conversation/<int:conversation_id>/fallback", methods=["POST"])
def set_conversation_fallback(conversation_id):
    if "user_id" not in session:
        return jsonify({"error": "Please log in again."}), 401

    mode = request.form.get("fallback_mode", "")
    raw_backups = request.form.getlist("backup_models")

    if mode not in FALLBACK_MODES:
        return jsonify({"error": "Unsupported fallback mode."}), 400

    existing = (
        supabase.table("conversations")
        .select("id, model_id")
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )
    if not existing.data:
        return jsonify({"error": "Conversation not found."}), 404

    if mode == "custom":
        try:
            backups = normalize_backup_models(
                existing.data[0]["model_id"], raw_backups
            )
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

        if not backups:
            return jsonify({
                "error": "Choose at least one custom backup, or use Automatic."
            }), 400
    else:
        if raw_backups:
            return jsonify({"error": "Remove backups for this mode."}), 400
        backups = []

    result = (
        supabase.table("conversations")
        .update({
            "fallback_mode": mode,
            "fallback_models": backups
        })
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )
    if not result.data:
        return jsonify({"error": "Conversation not found."}), 404

    return jsonify({
        "fallback_mode": mode,
        "fallback_models": backups,
        "attempt_order": resolve_model_attempts(
            existing.data[0]["model_id"], mode, backups
        )
    })


@app.route("/models/availability", methods=["GET"])
def model_availability():
    if "user_id" not in session:
        return jsonify({"error": "Please log in again."}), 401

    # Read-only metadata checks. A listed model is NOT proof of free quota
    # or permission to complete generation for this particular API key.
    statuses = []
    for model_id, info in MODEL_CATALOG.items():
        status = "unknown"
        try:
            client.models.get(
                model=model_id,
                config=types.GetModelConfig(
                    http_options=types.HttpOptions(
                        timeout=8000,
                        retry_options=types.HttpRetryOptions(attempts=1)
                    )
                )
            )
            status = "listed"
        except errors.APIError as exc:
            if exc.code in (403, 404):
                status = "unavailable"
        except Exception:
            app.logger.warning("Unable to check model metadata")

        statuses.append({
            "model_id": model_id,
            "label": info["label"],
            "status": status,
        })

    response = jsonify({
        "models": statuses,
        "notice": "Model found means Gemini recognizes the model. "
                  "We have not checked your remaining quota or whether "
                  "a new prompt will succeed."
    })
    response.headers["Cache-Control"] = "no-store"
    return response


@app.route("/rename-conversation/<int:conversation_id>", methods=["POST"])
def rename_conversation(conversation_id):

    if "user_id" not in session:
        return redirect("/login")

    new_title = request.form.get("title", "").strip()

    if not new_title:
        return redirect("/")

    if len(new_title) > 120 or not new_title.isprintable():
        return "Title must be at most 120 characters and contain no control characters.", 400

    def save_manual_title():
        return (
            supabase
            .table("conversations")
            .update({"title": new_title})
            .eq("id", conversation_id)
            .eq("user_id", session["user_id"])
            .execute()
        )
    title_attempts.rename((session["user_id"], conversation_id), save_manual_title)

    return redirect(url_for(
        "home",
        conversation_id=conversation_id
    ))

@app.route("/delete-conversation/<int:conversation_id>", methods=["POST"])
def delete_conversation(conversation_id):

    if "user_id" not in session:
        return redirect("/login")

    (
        supabase
        .table("conversations")
        .delete()
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )

    # Keep the current chat open if a different chat was deleted.
    return_id = request.form.get("return_conversation_id", "")

    if (return_id.isascii() and return_id.isdecimal() and len(return_id) <= 19
            and 1 <= int(return_id) <= 9223372036854775807
            and int(return_id) != conversation_id):
        return redirect(url_for(
            "home",
            conversation_id=int(return_id)
        ))

    return redirect(url_for("home"))

from livereload import Server
if __name__ == "__main__":
    if app.config["APP_ENV"] == "production":
        raise RuntimeError("Use a production WSGI server; the development server is disabled in production.")
    from terminal_logging import setup_development_logging
    setup_development_logging(app.logger)
    server = Server(app)
    server.watch("templates/")
    server.watch("static/")
    server.serve(port=5000, debug=True)
