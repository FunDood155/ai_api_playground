"""Account personalization validation and code-controlled provider tone presets."""
import unicodedata

DEFAULT_WELCOME = "What can I help you with?"
TONES = {
    "balanced": ("Balanced", "A natural balance of clarity and detail."),
    "friendly": ("Friendly", "Warm, approachable wording."),
    "professional": ("Professional", "Clear, polished, professional wording."),
    "concise": ("Concise", "Brief and direct when the task allows it."),
}
TONE_STYLES = {
    "friendly": "Use warm, approachable wording.",
    "professional": "Use clear, polished, professional wording.",
    "concise": "Be brief and direct when the task allows it.",
}


def validate_greetings(value):
    if not isinstance(value, list) or len(value) > 30:
        raise ValueError("Save up to 30 welcome messages.")
    greetings, seen = [], set()
    for entry in value:
        if not isinstance(entry, str) or len(entry) > 400:
            raise ValueError("Each welcome message must contain 1–100 characters.")
        text = entry.strip()
        # Count Unicode code points, including combining marks, conservatively.
        # Joiners support emoji, but invisible/control-only strings are rejected.
        if not 1 <= len(text) <= 100 or not any(
            unicodedata.category(char)[0] in "LNSP" for char in text
        ) or any(unicodedata.category(char)[0] == "C" and char != "\u200d" for char in text):
            raise ValueError("Use 1–100 characters of plain text without control characters.")
        key = unicodedata.normalize("NFC", text)
        if key in seen:
            raise ValueError("Remove duplicate welcome messages before saving.")
        seen.add(key)
        greetings.append(text)
    return greetings


def validate_tone(value):
    if not isinstance(value, str) or value not in TONES:
        raise ValueError("Choose Balanced, Friendly, Professional or Concise.")
    return value


def personalization_ready(account):
    return bool(account) and all(key in account for key in ("welcome_messages", "response_tone"))


def safe_personalization(account):
    account = account or {}
    try:
        greetings = validate_greetings(account.get("welcome_messages"))
    except ValueError:
        greetings = []
    tone = account.get("response_tone")
    return {"greetings": greetings, "tone": tone if isinstance(tone, str) and tone in TONES else "balanced"}


def tone_instruction(tone):
    style = TONE_STYLES.get(tone)
    if not style:
        return None
    return (
        "Communication preference only: " + style + " "
        "The user's explicit requirements for length, formatting, detail, language and task "
        "take priority over this preference. For example, a request for 500 words still "
        "requires an appropriately detailed answer. Preserve factual accuracy and safety."
    )
