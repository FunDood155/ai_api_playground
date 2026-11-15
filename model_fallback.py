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
        "description": "GroqCloud hosted text chat; one attempt, no backups or cross-provider fallback.",
        "speed": "Fast", "strength": "General text chat",
        "cost": "Free-plan option; subject to Groq project limits",
        "free_tier": True, "provider": "groq",
    },
    "groq:openai/gpt-oss-120b": {
        "label": "Groq · GPT-OSS 120B",
        "description": "Production GroqCloud text chat; one attempt, no backups or cross-provider fallback.",
        "speed": "Fast", "strength": "General text chat and reasoning",
        "cost": "Subject to Groq project access and quota",
        "free_tier": True, "provider": "groq",
    },
    "groq:qwen/qwen3.8-27b": {
        "label": "Groq · Qwen 3.8 27B",
        "description": "Preview GroqCloud model, text-only in TARVX; may be discontinued at short notice. One attempt, no backups.",
        "speed": "Fast", "strength": "Text chat and coding",
        "cost": "Subject to Groq project access and quota",
        "free_tier": True, "provider": "groq",
    },
    "openrouter:baidu/ernie-5.5-flash-preview:free": {
        "label": "OpenRouter · ERNIE 5.5 Flash Preview",
        "description": "Free text endpoint; one attempt, no backups. Avoid confidential or personal data; provider data-use policies apply.",
        "speed": "Provider dependent", "strength": "General chat and reasoning",
        "cost": "Free endpoint; access and quota unverified; availability may change",
        "free_tier": True, "provider": "openrouter",
    },
    "openrouter:nvidia/nemotron-3.5-lightning:free": {
        "label": "OpenRouter · Nemotron 3.5 Lightning",
        "description": "Free text endpoint; one attempt, no backups. Avoid confidential or personal data; provider data-use policies apply.",
        "speed": "Provider dependent", "strength": "Fast general tasks",
        "cost": "Free endpoint; access and quota unverified; availability may change",
        "free_tier": True, "provider": "openrouter",
    },
    "openrouter:particle-ai/particle-1:free": {
        "label": "OpenRouter · Particle-1",
        "description": "Free text endpoint; one attempt, no backups. Avoid confidential or personal data; provider data-use policies apply.",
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
# Excluding the primary automatically gives a deterministic backup sequence.
AUTO_BACKUP_ORDER = (
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
)

FALLBACK_MODES = ("auto", "custom", "off")
FALLBACK_API_CODES = frozenset((404, 429, 500, 502, 503, 504))


def normalize_backup_models(primary, raw_models):
    """Validate a complete submitted custom order; never silently accept bad IDs."""
    if not isinstance(raw_models, list):
        raise ValueError("Backup models must be a list.")
    if raw_models and model_provider(primary) in {"groq", "openrouter"}:
        raise ValueError("Non-Gemini backup models are unavailable. Cross-provider fallback is not supported.")
    if any(model_provider(model) != "gemini" for model in raw_models):
        raise ValueError("Backups must be supported Gemini models; cross-provider fallback is not supported.")
    if len(raw_models) > MAX_MODEL_ATTEMPTS - 1:
        raise ValueError("Choose no more than two backup models.")
    if any(model not in MODEL_CATALOG for model in raw_models):
        raise ValueError("Unsupported backup model.")
    if len(set(raw_models)) != len(raw_models):
        raise ValueError("Each backup model can appear only once.")
    if primary in raw_models:
        raise ValueError("Your preferred model cannot also be a backup.")
    return list(raw_models)


def resolve_model_attempts(primary, fallback_mode="auto", custom_models=None):
    """Return primary + at most 2 backups; explicit custom order overrides auto."""
    if primary not in MODEL_CATALOG:
        raise ValueError("Unsupported AI model.")
    if fallback_mode not in FALLBACK_MODES:
        raise ValueError("Unsupported fallback mode.")

    if model_provider(primary) in {"groq", "openrouter"}:
        # Saved Gemini settings may be suspended while a non-Gemini model is selected.
        return [primary]
    if fallback_mode == "off":
        return [primary]

    if fallback_mode == "custom":
        # A user's previously saved custom order may include a newly selected
        # primary model. Exclude it rather than retrying the same model twice.
        raw = custom_models if isinstance(custom_models, list) else []
        backups = [
            model for model in raw
            if model_provider(model) == "gemini" and model != primary
        ]
        backups = list(dict.fromkeys(backups))
    else:
        backups = [
            model for model in AUTO_BACKUP_ORDER
            if model in MODEL_CATALOG
            and MODEL_CATALOG[model]["free_tier"]
            and model != primary
        ]
    return [primary] + backups[:MAX_MODEL_ATTEMPTS - 1]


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


def run_model_fallback(model_ids, invoke):
    """Try distinct models until one returns text, or stop on an unsafe error.

    invoke(model_id) returns an SDK GenerateContentResponse. Unexpected Python
    exceptions are intentionally *not* treated as a reason to repeat a prompt.
    The SDK's internal HTTP retries must be disabled separately.
    """
    providers = {model_provider(model) for model in model_ids}
    if len(providers) > 1 or (providers & {"groq", "openrouter"} and len(model_ids) != 1):
        raise ValueError("Cross-provider fallback is not supported; non-Gemini providers permit one attempt.")
    attempts = []
    for index, model_id in enumerate(model_ids):
        start = perf_counter()
        try:
            response = invoke(model_id)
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
            if code not in FALLBACK_API_CODES or index == len(model_ids) - 1:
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

    raise ModelAttemptsFailed(503, attempts)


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


def friendly_model_error(error):
    """Return a public error message and status; avoid reflecting API internals."""
    code = error.status_code
    if error.attempts and model_provider(error.attempts[0].get("model_id")) == "openrouter":
        if error.reason == "no_text":
            return "OpenRouter returned no usable assistant text. Rephrase the prompt or choose another model.", 502
        if code in (401, 403):
            return "OpenRouter authentication, guardrail or model access was denied. Check your server key and allowed free models privately.", 403
        if code == 402:
            return "OpenRouter rejected this request because of credits or account limits. No paid model or backup was requested.", 402
        if code == 404:
            return "This OpenRouter free model is unavailable. No backup model was called.", 503
        if code == 429:
            return "OpenRouter rate or quota limit reached. Please try later.", 429
        if code in (400, 422):
            return "OpenRouter rejected the text request. Check the prompt and conversation size.", 400
        return "OpenRouter is temporarily unavailable. No backup provider was called.", 503
    if error.attempts and model_provider(error.attempts[0].get("model_id")) == "groq":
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
        return "Groq is temporarily unavailable. No backup provider was called.", 503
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
