"""Dashboard account preferences and safe profile-image processing."""
import base64
from io import BytesIO

from model_fallback import DEFAULT_GEMINI_MODEL, MODEL_CATALOG, model_provider, FALLBACK_MODES, normalize_backup_models

PRESET_AVATARS = {
    "initial": "Letter",
    "robot": "🤖",
    "sparkle": "✨",
    "rocket": "🚀",
    "cat": "🐱",
    "planet": "🪐",
}
THEMES = {
    "dark": "Midnight Dark",
    "light": "Classic Light",
    "espresso": "Espresso & Sandal",
    "aqua": "Arctic Aqua",
    "forest": "Forest & Sage",
    "plum": "Velvet Plum",
    "tarvx": "TARVX Stealth",
}
APPEARANCES = tuple(THEMES)
DEFAULT_APPEARANCE = "tarvx"
MAX_UPLOAD = 1024 * 1024
SCHEMA_COLUMNS = ("display_name", "avatar_preset", "avatar_image", "default_model_id",
                  "default_fallback_mode", "default_fallback_models", "appearance", "created_at")


def validate_appearance(value):
    if value not in APPEARANCES:
        raise ValueError("Choose one of the seven supported themes.")
    return {"appearance": value}

def get_account(db, user_id):
    # 'select(*)' deliberately tolerates the not-yet-applied additive migration.
    rows = db.table("users").select("*").eq("id", user_id).limit(1).execute().data
    return rows[0] if rows else None


def profile_ready(account):
    return bool(account) and all(field in account for field in SCHEMA_COLUMNS)


def safe_preferences(account):
    account = account or {}
    model = account.get("default_model_id")
    if model not in MODEL_CATALOG:
        model = DEFAULT_GEMINI_MODEL
    mode = account.get("default_fallback_mode")
    if mode not in FALLBACK_MODES:
        mode = "auto"
    raw = account.get("default_fallback_models")
    raw = raw if isinstance(raw, list) else []
    try:
        backups = normalize_backup_models(None if model_provider(model) in {"groq", "openrouter"} else model, raw)
    except ValueError:
        backups = []
    if mode == "custom" and not backups:
        mode = "auto"
    return {"model": model, "mode": mode, "backups": backups,
            "appearance": account.get("appearance") if account.get("appearance") in APPEARANCES else "dark"}


def validate_preferences(form):
    model = form.get("default_model_id", "")
    mode = form.get("default_fallback_mode", "")
    if model not in MODEL_CATALOG:
        raise ValueError("Choose a supported default model.")
    if model_provider(model) in {"groq", "openrouter"}:
        if mode not in (*FALLBACK_MODES, "") or any(form.getlist("backup_models")):
            raise ValueError("Groq and OpenRouter have no backup models. Cross-provider fallback is not supported.")
        # Preserve the user's stored Gemini preferences while selecting a non-Gemini model.
        return {"default_model_id": model}
    if mode not in FALLBACK_MODES:
        raise ValueError("Choose a supported fallback mode.")
    raw = [model_id for model_id in form.getlist("backup_models") if model_id]
    if mode == "custom":
        backups = normalize_backup_models(model, raw)
        if not backups:
            raise ValueError("Custom fallback requires at least one backup model.")
    else:
        if raw:
            raise ValueError("Remove custom backups when using Automatic or Off.")
        backups = []
    return {"default_model_id": model,
            "default_fallback_mode": mode,
            "default_fallback_models": backups}


def profile_save_message(action, avatar_action=None):
    """Human-readable confirmation for a successful, validated profile update."""
    if action == "avatar":
        avatar_messages = {
            "upload": "Profile photo updated successfully.",
            "preset": "Avatar preset updated successfully.",
            "remove": "Avatar removed successfully.",
        }
        if avatar_action not in avatar_messages:
            raise ValueError("Unsupported avatar operation.")
        return avatar_messages[avatar_action]
    messages = {
        "display_name": "Display name updated successfully.",
        "password": "Password changed successfully.",
        "appearance": "Theme saved successfully.",
        "preferences": "Playground preferences saved successfully.",
    }
    if action not in messages:
        raise ValueError("Unsupported profile action.")
    return messages[action]


def avatar_updates(operation, preset=None, upload=None):
    """Apply only an explicit avatar action; an empty upload never deletes a photo."""
    if operation == "upload":
        if upload is None or not getattr(upload, "filename", ""):
            raise ValueError("Choose a photo to upload.")
        return {"avatar_image": process_avatar(upload)}
    if operation == "preset":
        if preset not in PRESET_AVATARS:
            raise ValueError("Choose a valid preset avatar.")
        return {"avatar_preset": preset, "avatar_image": None}
    if operation == "remove":
        return {"avatar_preset": "initial", "avatar_image": None}
    raise ValueError("Select an avatar option before saving.")


def process_avatar(upload):
    """Validate and resize a local image; never store executable SVG or EXIF."""
    from PIL import Image, ImageOps, UnidentifiedImageError

    raw = upload.read(MAX_UPLOAD + 1)
    if not raw or len(raw) > MAX_UPLOAD:
        raise ValueError("Choose an image smaller than 1 MB.")
    try:
        with Image.open(BytesIO(raw), formats=("JPEG", "PNG", "WEBP")) as opened:
            if opened.format not in ("JPEG", "PNG", "WEBP"):
                raise ValueError("Use a JPG, PNG, or WebP image.")
            if opened.width * opened.height > 9_000_000:
                raise ValueError("Image dimensions are too large.")
            opened.load()
            image = ImageOps.exif_transpose(opened).convert("RGB")
            image.thumbnail((256, 256), Image.Resampling.LANCZOS)
            output = BytesIO()
            image.save(output, format="JPEG", quality=80, optimize=True)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        if isinstance(exc, ValueError):
            raise
        raise ValueError("The uploaded image could not be processed.") from exc
    encoded = base64.b64encode(output.getvalue()).decode("ascii")
    return "data:image/jpeg;base64," + encoded
