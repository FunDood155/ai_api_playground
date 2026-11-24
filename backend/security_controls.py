"""Small local security controls; no provider/database calls or persistent state."""
from datetime import timedelta
import secrets

from flask import jsonify, render_template, request, session
from werkzeug.exceptions import HTTPException


def configure_security(app, environment):
    if environment not in {"development", "testing", "production"}:
        raise ValueError("APP_ENV must be development, testing, or production.")
    app.config.update(
        APP_ENV=environment,
        DEBUG=False if environment == "production" else app.debug,
        MAX_CONTENT_LENGTH=2 * 1024 * 1024,
        MAX_FORM_MEMORY_SIZE=256 * 1024,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=environment == "production",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
        SESSION_REFRESH_EACH_REQUEST=False,
    )

    @app.after_request
    def security_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "SAMEORIGIN"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["Permissions-Policy"] = "camera=(), geolocation=()"
        if environment == "production" and request.is_secure:
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        return response

    @app.errorhandler(Exception)
    def safe_unexpected_error(error):
        if isinstance(error, HTTPException):
            return error
        # Exception bodies can contain SQL/provider details and user text.
        app.logger.warning("Request failed (%s)", type(error).__name__)
        message = "An unexpected server error occurred. Please try again."
        if request.endpoint in {"login", "register"}:
            return render_template(request.endpoint + ".html", error=message), 503
        if request.endpoint in {"home", "generate_conversation_title", "search_messages",
                                "get_export_messages", "set_conversation_model",
                                "set_conversation_fallback", "model_availability", "improve_prompt", "conversation_tools", "global_prompt_tools", "support_context", "submit_support", "read_aloud", "transcribe_audio", "save_voice_input_preference"}:
            return jsonify(error=message), 500
        return message, 500

    @app.context_processor
    def csrf_context():
        return {"csrf_token": ensure_csrf_token()}

    @app.before_request
    def protect_mutations():
        if (request.endpoint or "").startswith("workspace_"):
            request.max_content_length = (5 * 1024 * 1024 + 65536) if request.endpoint == "workspace_upload" else 128 * 1024
            if request.content_length and request.content_length > request.max_content_length:
                return jsonify(error="Workspace request exceeds its size limit."), 413
        # URL converters accept arbitrary-size integers; PostgreSQL bigint does not.
        cid = (request.view_args or {}).get("conversation_id")
        if cid is not None and not 1 <= cid <= 9223372036854775807:
            return "Conversation not found.", 404
        if request.method not in {"POST", "PUT", "PATCH", "DELETE"} or request.endpoint is None:
            return None
        # Keep the established authentication responses; these routes reject
        # anonymous callers before any provider/database operation.
        if "user_id" not in session and request.endpoint not in {"login", "register", "logout"}:
            return None
        if request.endpoint == "dashboard_profile_update" and request.content_length and request.content_length > 2 * 1024 * 1024:
            return "Profile upload exceeds the 2 MB request limit.", 413
        expected = session.get("dashboard_csrf")
        supplied = request.headers.get("X-CSRF-Token")
        # Voice uploads require a header token: reject before multipart parsing.
        if not supplied and request.endpoint not in {"transcribe_audio", "workspace_upload", "save_voice_input_preference"}:
            supplied = request.form.get("csrf_token", "")
        if valid_csrf(expected, supplied):
            return None
        error = "Invalid or expired security token. Refresh the page and try again."
        if request.endpoint in {"login", "register"}:
            return render_template(request.endpoint + ".html", error=error), 403
        if request.endpoint in {"home", "generate_conversation_title", "set_conversation_model", "set_conversation_fallback", "improve_prompt", "conversation_tools", "global_prompt_tools", "support_context", "submit_support", "read_aloud", "transcribe_audio", "save_voice_input_preference"}:
            return jsonify(error=error), 403
        return error, 403


def ensure_csrf_token():
    if not session.get("dashboard_csrf"):
        session["dashboard_csrf"] = secrets.token_urlsafe(32)
    return session["dashboard_csrf"]


def valid_csrf(expected, supplied):
    return (isinstance(expected, str) and isinstance(supplied, str)
            and bool(expected) and len(supplied) <= 128
            and secrets.compare_digest(expected.encode("utf-8"), supplied.encode("utf-8")))
