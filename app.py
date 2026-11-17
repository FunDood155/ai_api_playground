import os
import json
import csv
import secrets
from workspace_service import WorkspaceService, WorkspaceError
from workspace_routes import install_workspaces
from groq_provider import GroqProvider
from openrouter_provider import OpenRouterProvider
from groq_speech import GroqSpeech
from read_aloud import install_read_aloud
from groq_transcription import GroqTranscription
from voice_input import install_voice_input
from feedback_support import install_support_routes
from walkthrough import install_walkthrough_routes, tour_preferences
from prompt_assistance import install_prompt_assistance_routes
from prompt_automation import install_prompt_automation_routes, transient_repeat_failure
from personalization import (DEFAULT_WELCOME, TONES, personalization_ready, safe_personalization,
                             validate_greetings, validate_tone, tone_instruction)
from security_controls import configure_security, ensure_csrf_token, LoginThrottle, RegistrationThrottle
from dashboard_metrics import load_user_history, window_from_args, build_dashboard
from dashboard_activity import activity_months
from admin_dashboard import authorized_account, load_admin
from conversation_export import (
    build_dated_export_groups, build_export_filename, build_export_groups,
    filter_duplicate_failed_messages, filter_successful_messages,
    build_export_payload, build_export_previews, format_export_transcript,
    InvalidExportSelection, load_export_messages, parse_date_range, select_export_groups,
)
from conversation_history import load_chat_page_history, load_provider_history, load_groq_history
from response_regeneration import (
    effective_query, exchange_rows, expand_complete_history, install_regeneration_routes, read_versions,
    regeneration_usage, selected_exchange, version_rows,
)
from conversation_titles import (
    fallback_title, generate_title, issue_title_ticket,
    read_title_ticket, TitleAttempts, TITLE_LOG,
)
from dashboard_profile import (
    PRESET_AVATARS, get_account, profile_ready, safe_preferences,
    validate_preferences, avatar_updates, profile_save_message, THEMES, DEFAULT_APPEARANCE, validate_appearance,
)
from datetime import datetime
from io import BytesIO
from pdf_export import create_conversation_pdf
from model_fallback import (
    DEFAULT_GEMINI_MODEL, MODEL_CATALOG, AUTO_BACKUP_ORDER, FALLBACK_MODES, model_provider,
    normalize_backup_models, resolve_model_attempts as catalog_model_attempts,
    run_model_fallback, ModelAttemptsFailed,
    safe_usage_metadata, friendly_model_error, ModelUnavailable,
)
from werkzeug.security import generate_password_hash, check_password_hash

from dotenv import load_dotenv
load_dotenv()

# Gemini client configuration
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
) if api_key and api_key.strip() else None

# Optional provider: never prevents Gemini startup and never sends on construction.
groq_client = GroqProvider(os.getenv("GROQ_API_KEY"))
openrouter_client = OpenRouterProvider(os.getenv("OPENROUTER_API_KEY"))
speech_client = GroqSpeech(os.getenv("GROQ_API_KEY"))
transcription_client = GroqTranscription(os.getenv("GROQ_API_KEY"))

# Supabase client configuration
from supabase import create_client
from postgrest.exceptions import APIError as PostgrestAPIError
supabase_url = os.getenv("SUPABASE_URL")
supabase_key = os.getenv("SUPABASE_KEY")
supabase = create_client(supabase_url, supabase_key)
workspace_service = WorkspaceService.configured(os.environ, create_client)


# Flask configuration
from flask import (
    Flask, render_template, request, session, redirect, jsonify, url_for, g, has_request_context, abort,
    send_file, make_response, flash,
)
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
# Private operator configuration; never derive an admin from a username alone.
app.config["TARVX_ADMIN_USER_ID"] = os.getenv("TARVX_ADMIN_USER_ID")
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
        "dashboard", "dashboard_export", "dashboard_profile_update", "walkthrough_status", "save_personalization", "improve_prompt", "conversation_tools", "support_page", "support_context", "submit_support",
        "set_conversation_model", "set_conversation_fallback", "model_availability",
        "regeneration_status", "regenerate_response", "select_response_version",
        "rename_conversation", "delete_conversation", "set_conversation_state", "login", "register", "logout",
    }:
        response.headers["Cache-Control"] = "private, no-store"
        if request.endpoint == "dashboard":
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
            response.vary.add("Cookie")
    return response


MODEL_LABELS = {
    model_id: info["label"] for model_id, info in MODEL_CATALOG.items()
}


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


from user_api_keys import UserKeyService, KeySettingsError, install_user_keys, consent_prompt

key_service = UserKeyService(lambda: supabase,
    lambda: {'gemini': client, 'groq': groq_client, 'openrouter': openrouter_client},
    lambda p: bool(api_key and api_key.strip()) if p == 'gemini' else
        groq_client.configured if p == 'groq' else openrouter_client.configured)
install_user_keys(app, key_service)
app.extensions['user_keys'] = key_service


def resolve_model_attempts(primary, mode='auto', backups=None):
    return key_service.current().order(primary, mode, backups)


def model_configured(model_id):
    return model_id in key_service.current().eligible


@app.before_request
def key_routing_snapshot():
    if type(session.get('user_id')) is int and request.endpoint in {
        'home', 'dashboard', 'generate_conversation_title', 'improve_prompt',
        'set_conversation_model', 'set_conversation_fallback', 'model_availability',
        'dashboard_profile_update', 'read_aloud', 'transcribe_audio', 'workspace_grant',
        'regenerate_response', 'edit_prompt'}:
        try:
            key_service.current()
        except KeySettingsError as error:
            return jsonify(error=str(error), outcome='rejected', retry_allowed=False), 503


@app.context_processor
def selectable_models():
    if type(session.get('user_id')) is int and 'api_key_snapshot' in g:
        state = key_service.current()
        return dict(selectable_model_labels={m: MODEL_LABELS[m] for m in state.eligible},
                    key_settings_revision=state.revision, key_settings_installed=state.installed,
                    key_settings_sources={p: row['mode'] for p,row in state.rows.items()})
    return dict(selectable_model_labels=MODEL_LABELS)


def require_configured_models(model_ids):
    for model_id in model_ids:
        if not model_configured(model_id):
            raise ValueError(MODEL_LABELS[model_id] + " is not configured on this server. Configure it privately or choose another model.")


def create_conversation_chat(conversation_id, user_id, model_id, before_id=None):
    require_owned_conversation(conversation_id, user_id)
    state = key_service.current() if has_request_context() else key_service.read(user_id)
    if key_service.read(user_id).revision != state.revision:
        raise KeySettingsError('Key settings changed during this send. No further model attempt was made.')
    context = g.get("workspace_context") if has_request_context() else None
    if before_id is not None and has_request_context() and "workspace_context" not in g:
        context = workspace_service.context(user_id, conversation_id, None, [model_id], "", "auxiliary")
        g.workspace_context = context
    if context:
        workspace_service.verify_context(user_id, context)
    if model_id not in state.eligible:
        raise ModelUnavailable()
    if model_provider(model_id) in {"groq", "openrouter"}:
        if before_id is not None:
            raise ValueError("Regeneration is Gemini-only.")
        history = load_groq_history(supabase, conversation_id, user_id)
        if context: history = history + [{"role":"user", "content":context["text"]}]
        instruction = tone_instruction(g.get("response_tone", "balanced")) if has_request_context() else None
        provider_client = state.client(model_provider(model_id))
        return provider_client.chat(history, instruction, model_id=model_id)
    history = load_provider_history(supabase, conversation_id, user_id, types, before_id)
    if context: history = history + [types.Content(role="user", parts=[types.Part.from_text(text=context["text"])])]
    instruction = tone_instruction(g.get("response_tone", "balanced")) if has_request_context() else None
    config = {"config": types.GenerateContentConfig(system_instruction=instruction)} if instruction else {}
    return state.client("gemini").chats.create(model=model_id, history=history, **config)


def capture_response_tone():
    # Request-local snapshot, shared by every fallback attempt and revision flow.
    g.response_tone = safe_personalization(get_account(supabase, session["user_id"]))["tone"]


install_regeneration_routes(app, lambda: supabase,
                            lambda *args, **kwargs: create_conversation_chat(*args, **kwargs),
                            capture_response_tone,
                            attempt_resolver=lambda primary, mode='auto', backups=None: catalog_model_attempts(
                                primary, mode, backups, [m for m in key_service.current().eligible
                                if model_provider(m) == 'gemini']))
install_walkthrough_routes(app, lambda: supabase)
install_prompt_assistance_routes(app, lambda: supabase, lambda: client, auxiliary=key_service.auxiliary, routing=lambda: key_service.current())
install_prompt_automation_routes(app, lambda: supabase)
install_support_routes(app, lambda: supabase)
install_read_aloud(app, lambda: supabase, lambda: key_service.audio("speech", speech_client))
install_voice_input(app, lambda: key_service.audio("transcription", transcription_client))


def sidebar_view(source):
    return "archived" if source.get("view") == "archived" else None


def sidebar_redirect(conversation_id=None, view=None):
    return redirect(url_for("home", conversation_id=conversation_id, view=view))


def sidebar_return_id(excluding=None):
    raw = request.form.get("return_conversation_id", "")
    if raw.isascii() and raw.isdecimal() and len(raw) <= 19:
        candidate = int(raw)
        if 1 <= candidate <= 9223372036854775807 and candidate != excluding:
            return candidate
    return None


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
    user_account = get_account(supabase, session["user_id"])
    g.response_tone = safe_personalization(user_account)["tone"]

    # Conversation-specific settings always take precedence over profile defaults.
    preferences = safe_preferences(user_account)
    conversation_model = preferences["model"] if conversation_id is None else DEFAULT_GEMINI_MODEL
    fallback_mode = preferences["mode"] if conversation_id is None else "auto"
    fallback_models = preferences["backups"][:] if conversation_id is None else []
    conversation_title = None
    view = sidebar_view(request.args)
    if conversation_id is not None:
        ownership = (
            supabase.table("conversations")
            .select("*" if request.method == "GET" else "id, title, model_id, fallback_mode, fallback_models")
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
        if request.method == "GET":
            actual_view = "archived" if saved_settings.get("is_archived") else None
            if actual_view != view:
                # Old search links should not carry a cross-view highlight.
                return redirect(url_for(
                    "home", conversation_id=conversation_id, view=actual_view,
                    _chat_recovery=request.args.get("_chat_recovery"),
                ))
        conversation_title = saved_settings.get("title")
        saved_model = saved_settings.get("model_id")
        if isinstance(saved_model, str) and saved_model in MODEL_LABELS:
            conversation_model = saved_model
        saved_mode = saved_settings.get("fallback_mode")
        if saved_mode in FALLBACK_MODES:
            fallback_mode = saved_mode
        saved_backups = saved_settings.get("fallback_models")
        # Malformed conversation settings must not inherit a different profile chain.
        fallback_models = saved_backups if isinstance(saved_backups, list) else []

    error = None

    if request.method == "POST":
        revision = request.form.get('credential_revision')
        if (key_service.current().installed or revision is not None) and revision != key_service.current().revision:
            return jsonify(error='Key settings changed. Review model recipients before sending.', outcome='rejected', retry_allowed=False), 409
        consumed_grant = None
        grant_id = request.form.get("workspace_grant")
        if grant_id:
            try:
                workspace_service.require_ready()
                from workspace_service import opaque
                consumed_grant = workspace_service.rpc(session["user_id"], "grant_consume", id=opaque(grant_id))
            except WorkspaceError as error:
                return jsonify(error=str(error), outcome="rejected", retry_allowed=False), error.status
        prompt = request.form.get("prompt", "").strip()

        if not prompt:
            return jsonify({"error": "Please enter a prompt."}), 400

        if len(prompt) > 32000:
            return jsonify({"error": "Prompt must be at most 32,000 characters."}), 400

        selected_model = request.form.get("model_id", conversation_model)
        if selected_model not in MODEL_LABELS:
            return jsonify({"error": "Unsupported AI model."}), 400

        if model_provider(selected_model) == "groq" and not groq_client.configured:
            return jsonify(outcome="rejected", retry_allowed=False, error_code="provider_unavailable", error="Groq is not configured on this server. Set GROQ_API_KEY privately and restart; no message was sent."), 503
        if model_provider(selected_model) == "openrouter" and not openrouter_client.configured:
            return jsonify(outcome="rejected", retry_allowed=False, error_code="provider_unavailable", error="OpenRouter is not configured on this server. Set OPENROUTER_API_KEY privately and restart; no message was sent."), 503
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

            try:
                new_order = resolve_model_attempts(selected_model, fallback_mode, fallback_models)
                require_configured_models(new_order)
                if len({model_provider(mid) for mid in new_order}) > 1 or (fallback_mode == "custom" and any(model_provider(mid) != "gemini" for mid in new_order)):
                    if request.form.getlist("confirmed_models") != new_order:
                        raise ValueError("Review the displayed Custom order and save fallback settings before sending.")
            except ValueError as error:
                return jsonify(error=str(error), outcome="rejected", retry_allowed=False), 400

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
                    return jsonify(error="The selected primary removes the only backup. Save Off or choose a different Custom backup first."), 400
            try:
                changed_order = resolve_model_attempts(selected_model, fallback_mode, fallback_models)
                if len({model_provider(mid) for mid in changed_order}) > 1 or (fallback_mode == "custom" and any(model_provider(mid) != "gemini" for mid in changed_order)):
                    if request.form.getlist("confirmed_models") != changed_order:
                        raise ValueError("Review and save the changed Custom order before sending.")
            except ValueError as error:
                return jsonify(error=str(error), outcome="rejected", retry_allowed=False), 400
            model_update = supabase.table("conversations").update({
                "model_id": selected_model,
                "fallback_mode": fallback_mode,
                "fallback_models": fallback_models,
            }).eq("id", conversation_id).eq(
                "user_id", session["user_id"]
            ).execute()

            if not model_update.data:
                return jsonify({"error": "Conversation not found."}), 404

        try:
            model_order = resolve_model_attempts(selected_model, fallback_mode, fallback_models)
            if len({model_provider(mid) for mid in model_order}) > 1 or (fallback_mode == "custom" and any(model_provider(mid) != "gemini" for mid in model_order)):
                if request.form.getlist("confirmed_models") != model_order:
                    raise ValueError("Review the displayed Custom order and save fallback settings before sending.")
        except ValueError as error:
            return jsonify(error=str(error), outcome="rejected", retry_allowed=False), 400

        # Recheck after creation/settings changes before accepting an inserted ID.
        try:
            require_owned_conversation(conversation_id, session["user_id"])
        except PermissionError:
            return jsonify({"error": "Conversation not found."}), 404

        try:
            g.workspace_context = workspace_service.context(session["user_id"], conversation_id,
                consumed_grant, model_order, consent_prompt(prompt, key_service.current().revision), request.form.get("send_source", "manual"), request.form.get("workspace_expected") == "1")
        except WorkspaceError as error:
            return jsonify(error=str(error), outcome="rejected", retry_allowed=False), error.status

        # Save the user's prompt
        try:
            result = supabase.table("messages").insert({
                "conversation_id": conversation_id,
                "role": "user",
                "content": prompt,
                "status": "pending"
            }).execute()

        except PostgrestAPIError as e:
            if e.code == "P0001" and e.message == "tarvx_regeneration_in_progress":
                return jsonify(
                    error_code="request_in_progress",
                    error="This conversation has another message or generation in progress, or needs a status check."
                ), 409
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
            if rpc_name == "complete_ai_prompt_with_model":
                try:
                    completion = supabase.rpc("tarvx_regen_complete_linked", {
                        **completion_params, "p_user_id": session["user_id"],
                    }).execute()
                except PostgrestAPIError as error:
                    # PostgREST did not dispatch the absent RPC. Never fall back
                    # after an ambiguous write or when v2 was explicitly chosen.
                    if error.code != "PGRST202":
                        raise
                    completion = supabase.rpc(rpc_name, completion_params).execute()
            else:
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
                "user_message_id": str(message_id),
                "model_used": used_model,
                "model_used_label": MODEL_LABELS[used_model],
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

            error_message, http_status = friendly_model_error(e, personal_providers={p for p,row in key_service.current().rows.items() if row["mode"] == "personal"})
            return jsonify({
                "conversation_id": conversation_id,
                "conversation_title": conversation_title,
                "is_new_conversation": is_new_conversation,
                "user_message": prompt,
                "outcome": "failed", "retry_allowed": True,
                "auto_retry_safe": not consumed_grant and all(model_provider(mid) == "gemini" for mid in model_order) and transient_repeat_failure(e),
                "user_message_id": str(message_id),
                "error_code": "models_exhausted",
                "error": error_message,
                "attempted_models": [a["model_id"] for a in e.attempts],
            }), http_status

        except Exception:
            # A transport/DB error may arrive after remote execution committed.
            # Never change the pending state or repeat the provider call here.
            app.logger.warning("Chat outcome could not be confirmed")
            return unknown_chat_outcome(conversation_id, conversation_title, is_new_conversation)

    conversations, messages = load_chat_page_history(
        supabase, session["user_id"], conversation_id, filter_duplicate_failed_messages,
        archived=view == "archived"
    )

    error = session.pop("error", error)

    if "dashboard_csrf" not in session:
        session["dashboard_csrf"] = secrets.token_urlsafe(32)

    return render_template(
        "index.html",
        messages=messages,
        conversations=conversations,
        sidebar_view=view,
        conversation_id=conversation_id,
        selected_model=conversation_model,
        model_labels=MODEL_LABELS,
        groq_ready=key_service.current().usable("groq"),
        openrouter_ready=key_service.current().usable("openrouter"),
        model_catalog=MODEL_CATALOG,
        auto_backup_order=key_service.current().eligible,
        fallback_mode=fallback_mode,
        fallback_models=fallback_models,
        tour=tour_preferences(user_account),
        welcome_messages=safe_personalization(user_account)["greetings"] if conversation_id is None else [],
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

        title = generate_title(key_service.title_client(), prompt)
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
            .select("id, is_archived")
            .eq("user_id", session["user_id"])
            .execute()
        )

        archived = sidebar_view(request.args) == "archived"
        owned_ids = [row["id"] for row in owned.data if bool(row.get("is_archived")) == archived]

        if not owned_ids:
            return jsonify({"conversation_ids": []})

        # Treat SQL wildcard characters as literal search text
        safe_query = (
            query
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )

        # Search the effective text while preserving the canonical jump ID.
        def query_messages(table):
            query = table.select("id, conversation_id, role, content").in_(
                "conversation_id", owned_ids).ilike("content", f"%{safe_query}%")
            if search_role != "all":
                query = query.eq("role", search_role)
            return query.order("id", desc=True).limit(1000)

        result = effective_query(supabase, query_messages)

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


def parse_export_date_range():
    """Read optional UTC date boundaries from the request."""
    return parse_date_range(request.args.get("start_utc"), request.args.get("end_utc"))


def _export_versions(conversation_id, mode):
    originals = load_export_messages(supabase, conversation_id, "*")
    variants = read_versions(supabase, session["user_id"], conversation_id)
    versions = version_rows(originals, variants)
    exchanges = exchange_rows(originals, variants)
    if mode != "complete":
        originals = effective_export_rows(originals, versions, exchanges)
    return originals, versions, exchanges


def effective_export_rows(originals, versions, exchanges):
    selected = {row["id"]: row for exchange in exchanges.values() for row in selected_exchange(exchange)}
    return [selected[m["id"]] if m["id"] in selected else
            next(row for row in versions[m["id"]] if row["selected"]) if m["id"] in versions else m
            for m in originals]


@app.route("/export-conversation/<int:conversation_id>/messages", methods=["GET"])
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

        messages, versions, exchanges = _export_versions(conversation_id, export_mode)
        if export_mode == "complete":
            messages = effective_export_rows(messages, versions, exchanges)

        groups = build_dated_export_groups(
            messages, export_mode, start, end
        )

        items = build_export_previews(groups)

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


@app.route("/export-conversation/<int:conversation_id>", methods=["GET", "POST"])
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

    messages, versions, exchanges = _export_versions(conversation_id, export_mode)

    groups = build_dated_export_groups(
        messages, export_mode, start, end
    )

    selected = request.method == "POST" and (request.endpoint != "workspace_export" or request.form.get("selection") == "selected")

    if selected:
        if request.form.get("selection") != "selected":
            return "Invalid selection request.", 400

        try:
            groups = select_export_groups(groups, request.form.getlist("group_ids"))
        except InvalidExportSelection as error:
            return str(error), 400

    # Convert selected groups back into chronological messages.
    messages = [
        message
        for group in groups
        for message in group["messages"]
    ]

    if export_mode == "complete":
        messages = expand_complete_history(groups, versions, exchanges)

    if selected and not messages:
        return "No messages selected.", 400

    filename_base = build_export_filename(
        conversation["title"],
        conversation_id,
        export_mode,
        selected=selected
    )

    # Structured export uses the same authorized, filtered messages.
    if export_format == "json":
        export_data = build_export_payload(
            conversation_id, conversation["title"], export_mode, selected, start, end, messages
        )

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
            model_labels=MODEL_LABELS
        )

        response = send_file(
            pdf_file,
            mimetype="application/pdf",
            as_attachment=True,
            download_name=f"{filename_base}.pdf"
        )

        response.headers["Cache-Control"] = "no-store"

        return response

    export_text = format_export_transcript(conversation["title"], messages, export_format)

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


@app.route("/dashboard", methods=["GET"])
def dashboard():
    if "user_id" not in session:
        return redirect(url_for("login"))

    admin_account = authorized_account(supabase, session["user_id"], app.config.get("TARVX_ADMIN_USER_ID"))
    requested_tab = request.args.get("tab", "overview").strip().lower()
    if requested_tab == "admin" and admin_account is None:
        abort(403)
    tabs = ("Overview", "Analytics", "Activity", "Profile") + (("Admin",) if admin_account else ())
    active_tab = next((tab for tab in tabs if tab.lower() == requested_tab), "Overview")
    account = admin_account if active_tab == "Admin" else get_account(supabase, session["user_id"])
    if account is None:
        session.clear()
        return redirect(url_for("login"))

    try:
        window = window_from_args(request.args)
    except ValueError as exc:
        return str(exc), 400

    stats = None
    regeneration_stats = None
    edit_stats = None
    if active_tab in ("Overview", "Analytics", "Activity"):
        conversations, messages = load_user_history(supabase, session["user_id"])
        stats = build_dashboard(conversations, messages, window, MODEL_LABELS)
        regeneration_stats = regeneration_usage(supabase, session["user_id"], window)
        edit_stats = regeneration_usage(supabase, session["user_id"], window, edits=True)

    # Session-bound token protects profile POSTs independently of SameSite cookies.
    if "dashboard_csrf" not in session:
        session["dashboard_csrf"] = secrets.token_urlsafe(32)

    public_account = {
        key: account.get(key) for key in
        ("id", "username", "created_at", "display_name", "avatar_preset", "avatar_image")
    }
    response = make_response(render_template(
        "dashboard.html", tabs=tabs, active_tab=active_tab,
        admin=load_admin(supabase, request.args) if active_tab == "Admin" else None,
        admin_verified=admin_account is not None,
        stats=stats, regeneration_stats=regeneration_stats, edit_stats=edit_stats, window=window, account=public_account,
        activity_calendar=activity_months(stats["heatmap"]) if active_tab == "Activity" else [],
        preferences=safe_preferences(account),
        personalization=safe_personalization(account),
        personalization_ready=personalization_ready(account), tones=TONES, default_welcome=DEFAULT_WELCOME,
        profile_ready=profile_ready(account), model_labels=MODEL_LABELS,
        themes=THEMES, default_appearance=DEFAULT_APPEARANCE, appearance_ready="appearance" in account,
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
    data = build_dashboard(conversations, messages, window, MODEL_LABELS)
    filename = "ai-playground-usage-" + window["key"] + "." + export_format

    if export_format == "json":
        response = make_response(jsonify({
            "period": window["label"], "summary": data["summary"],
            "models": data["models"], "fallback": data["fallback"],
            "requests": data["report_rows"], "attempts": data["attempt_rows"],
            **({"edit_usage": edits} if (edits := regeneration_usage(supabase, session["user_id"], window, edits=True)) is not None else {}),
            **({"regeneration_usage": regen} if (regen := regeneration_usage(supabase, session["user_id"], window)) is not None else {}),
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
            require_configured_models(resolve_model_attempts(updates["default_model_id"], updates["default_fallback_mode"], updates["default_fallback_models"]))
            if model_provider(updates.get("default_model_id")) == "openrouter" and not openrouter_client.configured:
                raise ValueError("OpenRouter is not configured on this server. Existing preferences were kept.")
            if model_provider(updates.get("default_model_id")) == "groq" and not groq_client.configured:
                raise ValueError("Groq is not configured on this server. Existing preferences were kept.")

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


@app.post("/dashboard/personalization")
def save_personalization():
    if "user_id" not in session:
        return jsonify(error="Please log in again."), 401
    if request.content_length is None or request.content_length > 32768:
        return jsonify(error="Personalization request is too large."), 413
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Send a valid personalization request."), 400
    try:
        action = data.get("action")
        fields = {
            "greetings": {"action", "greetings"}, "tone": {"action", "tone"},
            "restore_greetings": {"action"}, "restore_tone": {"action"},
            "restore_defaults": {"action"},
        }
        if not isinstance(action, str) or action not in fields or set(data) != fields[action]:
            raise ValueError("Unsupported personalization action or fields.")
        if action == "restore_defaults":
            updates = {"welcome_messages": [], "response_tone": "balanced"}
        elif action in ("greetings", "restore_greetings"):
            updates = {"welcome_messages": validate_greetings(data["greetings"]) if action == "greetings" else []}
        else:
            updates = {"response_tone": validate_tone(data["tone"]) if action == "tone" else "balanced"}
    except ValueError as error:
        return jsonify(error=str(error)), 400
    try:
        account = get_account(supabase, session["user_id"])
        if not account:
            session.clear()
            return jsonify(error="Please log in again."), 401
        if not personalization_ready(account):
            return jsonify(error="Apply the welcome and tone personalization migration, then refresh Profile."), 409
        result = supabase.table("users").update(updates).eq("id", session["user_id"]).execute()
        if not result.data:
            raise RuntimeError("Personalization update was not confirmed")
    except Exception:
        return jsonify(error="Save could not be confirmed. Reload Profile to check saved values before trying again."), 503
    return jsonify(saved=updates)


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
            account = {"username": username, "password_hash": password_hash}
            try:
                supabase.table("users").insert({
                    **account, "appearance": DEFAULT_APPEARANCE,
                }).execute()
            except PostgrestAPIError as error:
                # Retry only when the database rejected this insert before writing
                # because the optional users.appearance column is unavailable.
                missing_appearance = (
                    error.code == "PGRST204"
                    and error.message == "Could not find the 'appearance' column of 'users' in the schema cache"
                ) or (
                    error.code == "42703"
                    and error.message == 'column "appearance" of relation "users" does not exist'
                )
                if not missing_appearance:
                    raise
                supabase.table("users").insert(account).execute()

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
        .select("id, is_archived")
        .eq("id", conversation_id)
        .eq("user_id", session["user_id"])
        .execute()
    )

    if not result.data:
        return "Conversation not found.", 404

    return sidebar_redirect(conversation_id, "archived" if result.data[0].get("is_archived") else None)


@app.route("/new-chat")
def new_chat():
    if "user_id" not in session:
        return redirect("/login")

    return redirect(url_for("home", _anchor="welcome-new"))


@app.route("/conversation/<int:conversation_id>/model", methods=["POST"])
def set_conversation_model(conversation_id):
    if "user_id" not in session:
        return jsonify({"error": "Please log in again."}), 401

    model_id = request.form.get("model_id", "")
    if model_id not in MODEL_LABELS:
        return jsonify({"error": "Unsupported AI model."}), 400

    if not model_configured(model_id):
        return jsonify(error="This model is disabled or unavailable. Review My API Keys."), 400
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
            return jsonify(error="The selected primary removes the only backup. Save Off or choose a different Custom backup first."), 400
        try:
            normalize_backup_models(model_id, backups)
        except ValueError as error:
            return jsonify(error=str(error)), 400

    try:
        resolve_model_attempts(model_id, mode, backups)
    except ValueError as error:
        return jsonify(error=str(error)), 400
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

    try:
        require_configured_models(resolve_model_attempts(existing.data[0]["model_id"], mode, backups))
    except ValueError as error:
        return jsonify(error=str(error)), 400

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

    state = key_service.current()
    statuses = []
    for model in state.eligible:
        status = 'not_checked'
        if model_provider(model) == 'gemini':
            status = 'unknown'
            try:
                state.client('gemini').models.get(model=model, config=types.GetModelConfig(
                    http_options=types.HttpOptions(timeout=8000,
                        retry_options=types.HttpRetryOptions(attempts=1))))
                status = 'listed'
            except errors.APIError as error:
                if error.code in (403, 404):
                    status = 'unavailable'
            except Exception:
                pass
        statuses.append(dict(model_id=model, label=MODEL_LABELS[model], status=status))
    response = jsonify(models=statuses, revision=state.revision,
        notice='Gemini metadata uses your selected source. Groq/OpenRouter report configuration only. Key validity, permissions and quota are not guaranteed.')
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


@app.route("/conversation/<int:conversation_id>/state", methods=["POST"])
def set_conversation_state(conversation_id):
    if "user_id" not in session:
        return redirect("/login")

    action = request.form.get("action")
    changes = {
        "pin": {"is_pinned": True},
        "unpin": {"is_pinned": False},
        "archive": {"is_archived": True, "is_pinned": False},
        "unarchive": {"is_archived": False, "is_pinned": False},
    }
    if action not in changes:
        return "Unsupported conversation action.", 400

    # The archive guard is part of the update, so a concurrent archive cannot
    # leave a pinned, archived row. Archive changes both flags in one write.
    update = supabase.table("conversations").update(changes[action]).eq(
        "id", conversation_id
    ).eq("user_id", session["user_id"])
    update = update.eq("is_archived", action == "unarchive")
    try:
        rows = update.execute().data
    except Exception:
        app.logger.warning("Conversation state update could not be confirmed")
        return "Conversation update could not be confirmed. Reload to check its current state.", 503

    if not rows:
        return "Conversation not found or action unavailable.", 404
    if len(rows) != 1 or any(rows[0].get(key) is not value for key, value in changes[action].items()):
        return "Conversation update could not be confirmed. Reload to check its current state.", 503

    current = sidebar_return_id()
    view = sidebar_view(request.form)
    if action == "archive":
        return sidebar_redirect(None if current == conversation_id else current)
    if action == "unarchive":
        return sidebar_redirect(current, None if current == conversation_id else "archived")
    return sidebar_redirect(current, view)


@app.route("/delete-conversation/<int:conversation_id>", methods=["POST"])
def delete_conversation(conversation_id):
    if "user_id" not in session:
        return redirect("/login")

    try:
        supabase.table("conversations").delete().eq("id", conversation_id).eq(
            "user_id", session["user_id"]
        ).execute()
    except PostgrestAPIError as error:
        if error.code == "P0001" and error.message == "tarvx_regeneration_in_progress":
            return "Check the regeneration status before deleting this conversation.", 409
        raise

    # Keep the current chat open if a different chat was deleted.
    return sidebar_redirect(sidebar_return_id(excluding=conversation_id), sidebar_view(request.form))

install_workspaces(app, lambda: workspace_service, lambda: supabase, lambda cid: export_conversation(cid))


if __name__ == "__main__":
    if app.config["APP_ENV"] == "production":
        raise RuntimeError("Use a production WSGI server; the development server is disabled in production.")
    from terminal_logging import SafeDevelopmentRequestHandler, setup_development_logging
    # Initialize Supabase's lazy service transport before accepting worker threads.
    # Authentication remains Flask-session based; never mutate shared SDK auth.
    _ = supabase.postgrest
    setup_development_logging(app.logger)
    app.run(host="127.0.0.1", port=5000, threaded=True, debug=True,
            use_reloader=False, use_debugger=False, load_dotenv=False,
            request_handler=SafeDevelopmentRequestHandler)
