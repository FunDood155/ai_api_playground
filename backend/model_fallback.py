from backend.provider_error_policy import authentication_rejected
"""Model catalog and bounded fallback policy for AI API Playground.

No network or database dependencies: functions can be unit-tested locally.
Only text-chat models with an explicitly documented standard free tier belong
in this allowlist. Their presence here does NOT prove a particular key has quota.
"""

from time import perf_counter

GROQ_MODEL = "groq:openai/gpt-oss-20b"
GROQ_API_MODELS = {
    GROQ_MODEL: "openai/gpt-oss-20b",
    "groq:openai/gpt-oss-120b": "openai/gpt-oss-120b",
    "groq:qwen/qwen3.8-27b": "qwen/qwen3.8-27b",
}

OPENROUTER_API_MODELS = {
    "openrouter:baidu/ernie-5.5-flash-preview:free": "baidu/ernie-5.5-flash-preview:free",
    "openrouter:nvidia/nemotron-3.5-lightning:free": "nvidia/nemotron-3.5-lightning:free",
    "openrouter:particle-ai/particle-1:free": "particle-ai/particle-1:free",
}

DEFAULT_GEMINI_MODEL = "gemini-3.6-flash"
MAX_MODEL_ATTEMPTS = 3

MODEL_CATALOG = {
    "gemini-3.6-flash": {
        "label": "Gemini 3.6 Flash",
        "description": "Balanced everyday chat and coding; previous-generation Flash.",
        "speed": "Fast",
        "strength": "Balanced",
        "cost": "Free-tier option; subject to your account's quota",
        "free_tier": True,
    },
    "gemini-3.8-flash": {
        "label": "Gemini 3.8 Flash",
        "description": "Higher capability for challenging coding and reasoning tasks.",
        "speed": "Fast",
        "strength": "Advanced",
        "cost": "Free-tier option; subject to your account's quota",
        "free_tier": True,
    },
    "gemini-3.5-flash-lite": {
        "label": "Gemini 3.5 Flash-Lite",
        "description": "Lightweight and efficient for quick general tasks.",
        "speed": "Fastest",
        "strength": "Lightweight",
        "cost": "Free-tier option; subject to your account's quota",
        "free_tier": True,
    },
    GROQ_MODEL: {
        "label": "Groq · GPT-OSS 20B",
        "description": "GroqCloud hosted text chat; Automatic uses the eligible static priority order; Custom preserves explicit backups.",
        "speed": "Fast", "strength": "General text chat",
        "cost": "Free-plan option; subject to Groq project limits",
        "free_tier": True, "provider": "groq",
    },
    "groq:openai/gpt-oss-120b": {
        "label": "Groq · GPT-OSS 120B",
        "description": "Production GroqCloud text chat; Automatic uses the eligible static priority order; Custom preserves explicit backups.",
        "speed": "Fast", "strength": "General text chat and reasoning",
        "cost": "Subject to Groq project access and quota",
        "free_tier": True, "provider": "groq",
    },
    "groq:qwen/qwen3.8-27b": {
        "label": "Groq · Qwen 3.8 27B",
        "description": "Preview GroqCloud model, text-only in TARVX; may be discontinued at short notice. Automatic uses the eligible static priority order; Custom preserves explicit backups.",
        "speed": "Fast", "strength": "Text chat and coding",
        "cost": "Subject to Groq project access and quota",
        "free_tier": True, "provider": "groq",
    },
    "openrouter:baidu/ernie-5.5-flash-preview:free": {
        "label": "OpenRouter · ERNIE 5.5 Flash Preview",
        "description": "Free text endpoint; Custom supports ordered backups. Avoid confidential or personal data; provider data-use policies apply.",
        "speed": "Provider dependent", "strength": "General chat and reasoning",
        "cost": "Free endpoint; access and quota unverified; availability may change",
        "free_tier": True, "provider": "openrouter",
    },
    "openrouter:nvidia/nemotron-3.5-lightning:free": {
        "label": "OpenRouter · Nemotron 3.5 Lightning",
        "description": "Free text endpoint; Custom supports ordered backups. Avoid confidential or personal data; provider data-use policies apply.",
        "speed": "Provider dependent", "strength": "Fast general tasks",
        "cost": "Free endpoint; access and quota unverified; availability may change",
        "free_tier": True, "provider": "openrouter",
    },
    "openrouter:particle-ai/particle-1:free": {
        "label": "OpenRouter · Particle-1",
        "description": "Free text endpoint; Custom supports ordered backups. Avoid confidential or personal data; provider data-use policies apply.",
        "speed": "Provider dependent", "strength": "Coding help",
        "cost": "Free endpoint; access and quota unverified; availability may change",
        "free_tier": True, "provider": "openrouter",
    },
}


def model_provider(model_id):
    if not isinstance(model_id, str) or model_id not in MODEL_CATALOG:
        return None
    return MODEL_CATALOG[model_id].get("provider", "gemini")

# Reviewed, stable preference list: compatible free-tier text models only.
# Automatic filters this unchanged ranking to eligible non-Gemini models.
AUTO_BACKUP_ORDER = (
    "groq:openai/gpt-oss-20b",
    "openrouter:nvidia/nemotron-3.5-lightning:free",
    "groq:openai/gpt-oss-120b",
    "groq:qwen/qwen3.8-27b",
    "openrouter:baidu/ernie-5.5-flash-preview:free",
    "openrouter:particle-ai/particle-1:free",
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.8-flash",
)

FALLBACK_MODES = ("auto", "custom", "off")
FALLBACK_API_CODES = frozenset((404, 429, 500, 502, 503, 504))


def validate_attempt_limit(value):
    if type(value) is not int or value not in (3, 6):
        raise ValueError("Total model attempts must be 3 or 6.")
    return value


def normalize_backup_models(primary, raw_models, max_attempts=3):
    """Validate a complete submitted custom order; never silently accept bad IDs."""
    validate_attempt_limit(max_attempts)
    if not isinstance(raw_models, list):
        raise ValueError("Backup models must be a list.")
    if len(raw_models) > max_attempts - 1:
        raise ValueError("Choose no more than " + str(max_attempts - 1) + " backup models.")
    if any(not isinstance(model, str) or model not in MODEL_CATALOG for model in raw_models):
        raise ValueError("Choose supported text backup models only.")
    if len(set(raw_models)) != len(raw_models):
        raise ValueError("Each backup model can appear only once.")
    if primary in raw_models:
        raise ValueError("Your preferred model cannot also be a backup.")
    return list(raw_models)


def resolve_model_attempts(primary, fallback_mode="auto", custom_models=None, eligible=None, max_attempts=3, *, full_automatic=False):
    """Resolve the entire route. Auto chooses its own non-Gemini primary."""
    validate_attempt_limit(max_attempts)
    if not isinstance(primary, str) or primary not in MODEL_CATALOG:
        raise ValueError("Unsupported AI model.")
    if fallback_mode not in FALLBACK_MODES:
        raise ValueError("Unsupported fallback mode.")

    allowed = set(MODEL_CATALOG if eligible is None else eligible)
    if fallback_mode == "auto":
        order = [model for model in AUTO_BACKUP_ORDER
                 if model in allowed and model_provider(model) != "gemini"
                 and MODEL_CATALOG[model]["free_tier"]]
        if not full_automatic:
            order = order[:max_attempts]
        if not order:
            raise ValueError("No eligible Automatic models. Enable Groq/OpenRouter in My API Keys, or save a Custom/Off plan. Automatic never uses Gemini.")
        return order
    if primary not in allowed:
        raise ValueError("This model is disabled or unavailable. Choose a valid model; saved history is unchanged.")
    if fallback_mode == "off":
        return [primary]
    if fallback_mode == "custom":
        backups = normalize_backup_models(primary, custom_models, max_attempts)
        if any(model not in allowed for model in backups):
            raise ValueError("Review fallback: a saved backup is disabled or unavailable.")
        if not backups:
            raise ValueError("Custom fallback requires at least one backup. Review fallback settings.")
    return [primary] + backups[:max_attempts - 1]


class ModelAttemptSkipped(Exception):
    """The candidate was blocked before dispatch."""


class ModelUnavailable(Exception):
    """A configured candidate lost its server key; no provider request was made."""
    code = 503


class ModelAttemptsFailed(Exception):
    def __init__(self, status_code, attempts, reason="api_error"):
        self.status_code = status_code
        self.attempts = attempts
        self.reason = reason
        super().__init__("The configured model attempts did not complete.")


def _api_code(exc):
    """Return an HTTP code only for errors carrying an API status code."""
    try:
        return int(getattr(exc, "code"))
    except (TypeError, ValueError, AttributeError):
        return None


def run_model_fallback(model_ids, invoke, max_attempts=3, *, skipped=None):
    """Try distinct models until one returns text, or stop on an unsafe error.

    invoke(model_id) returns text and optional usage metadata. Unexpected Python
    exceptions are intentionally *not* treated as a reason to repeat a prompt.
    The SDK's internal HTTP retries must be disabled separately.
    """
    validate_attempt_limit(max_attempts)
    if (not isinstance(model_ids, list) or not 1 <= len(model_ids) <= (max_attempts if skipped is None else len(MODEL_CATALOG))
            or any(not isinstance(model, str) or model not in MODEL_CATALOG for model in model_ids)
            or len(set(model_ids)) != len(model_ids)):
        raise ValueError("Choose distinct supported text models within the selected attempt limit.")
    attempts = []
    for index, model_id in enumerate(model_ids):
        start = perf_counter()
        try:
            response = invoke(model_id)
        except ModelAttemptSkipped as exc:
            if skipped is None:
                raise
            skipped.append((model_id, exc))
            continue
        except Exception as exc:
            code = _api_code(exc)
            if code is None:
                raise
            attempts.append({
                "model_id": model_id,
                "result": "error",
                "status_code": code,
                "elapsed_ms": round((perf_counter() - start) * 1000),
            })
            if authentication_rejected(exc):
                attempts[-1]["credential_rejected"] = True
            if isinstance(exc, ModelUnavailable):
                attempts[-1]["result"] = "unavailable"
                raise ModelAttemptsFailed(code, attempts, "provider_unavailable") from None
            if code not in FALLBACK_API_CODES or len(attempts) == max_attempts or index == len(model_ids) - 1:
                raise ModelAttemptsFailed(code, attempts) from exc
            continue

        # A blocked/no-text response is *not* rerouted around safety filters.
        response_text = getattr(response, "text", None)
        if not isinstance(response_text, str) or not response_text.strip():
            attempts.append({
                "model_id": model_id,
                "result": "no_text",
                "status_code": None,
                "elapsed_ms": round((perf_counter() - start) * 1000),
            })
            raise ModelAttemptsFailed(502, attempts, "no_text")

        attempts.append({
            "model_id": model_id,
            "result": "success",
            "status_code": None,
            "elapsed_ms": round((perf_counter() - start) * 1000),
        })
        return response, model_id, attempts

    if not attempts and skipped:
        raise skipped[0][1]
    raise ModelAttemptsFailed(attempts[-1]["status_code"] if attempts else 503, attempts)


def safe_usage_metadata(response):
    """Extract scalar token usage without storing prompts or full responses."""
    meta = getattr(response, "usage_metadata", None)
    if meta is None:
        return {}
    usage = {}
    fields = (
        "prompt_token_count",
        "candidates_token_count",
        "thoughts_token_count",
        "total_token_count",
    )
    for field in fields:
        value = getattr(meta, field, None)
        if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
            usage[field] = value
    return usage


def _last_model_error(error):
    """Return a public error message and status; avoid reflecting API internals."""
    code = error.status_code
    if error.attempts and model_provider(error.attempts[-1].get("model_id")) == "openrouter":
        if error.reason == "no_text":
            return "OpenRouter returned no usable assistant text. Rephrase the prompt or choose another model.", 502
        if code in (401, 403):
            return "OpenRouter authentication, guardrail or model access was denied. Check your server key and allowed free models privately.", 403
        if code == 402:
            return "OpenRouter rejected this request because of credits or account limits. Only allowlisted free OpenRouter models were requested.", 402
        if code == 404:
            return "This OpenRouter free model is unavailable. Review your selected fallback order.", 503
        if code == 429:
            return "OpenRouter rate or quota limit reached. Please try later.", 429
        if code in (400, 422):
            return "OpenRouter rejected the text request. Check the prompt and conversation size.", 400
        return "OpenRouter is temporarily unavailable. Review your selected fallback order.", 503
    if error.attempts and model_provider(error.attempts[-1].get("model_id")) == "groq":
        if error.reason == "no_text":
            return "Groq returned no usable assistant text. Rephrase the prompt or choose another model.", 502
        if code in (401, 403):
            return "Groq authentication or model access was denied. Check the server Groq key and project permissions.", 403
        if code == 404:
            return "This Groq model is unavailable for the configured project.", 503
        if code == 429:
            return "Groq rate or quota limit reached. Please try later.", 429
        if code in (400, 422):
            return "Groq rejected the text request. Check the prompt and conversation size.", 400
        return "Groq is temporarily unavailable. Review your selected fallback order.", 503
    if error.reason == "no_text":
        return "The AI returned no usable text. Please rephrase your prompt.", 502
    if code in (400, 422):
        return "The request was rejected by the AI service. Check your prompt.", 400
    if code in (401, 403):
        return "Your Gemini API key cannot access this model. Check its permissions.", 403
    if code == 429:
        return "All attempted models were rate-limited or unavailable. Try later.", 429
    if code == 404:
        return "The selected models are unavailable for this API key.", 503
    return "The AI service is temporarily unavailable across the attempted models.", 503


def friendly_model_error(error, personal_providers=()):
    last = error.attempts[-1].get("model_id") if error.attempts else None
    label = MODEL_CATALOG.get(last, {}).get("label", "Selected model")
    if error.attempts and error.attempts[-1].get("credential_rejected") and model_provider(last) in personal_providers:
        provider = {"gemini":"Gemini", "groq":"GroqCloud", "openrouter":"OpenRouter"}[model_provider(last)]
        return "Your personal " + provider + " API key was rejected. Review My API Keys.", 403
    if error.reason == "provider_unavailable":
        message, status = label + " is not configured on this server. No request was sent to this model. Configure it privately or change Custom backups.", 503
    else:
        message, status = _last_model_error(error)
    if len(error.attempts) > 1:
        order = " → ".join(MODEL_CATALOG[a["model_id"]]["label"] for a in error.attempts)
        message = "Attempted: " + order + ". Last result: " + message
    return message, status
