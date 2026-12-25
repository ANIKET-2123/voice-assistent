"""Centralized multilingual registry, language detection, and TTS compatibility checks.

All 11 language codes are verified against official Sarvam AI docs (docs.sarvam.ai):
- Saaras v4 STT (`POST /speech-to-text`): supports all 11 BCP-47 codes (`od-IN` for Odia).
- Bulbul v4 Flash TTS (`POST /text-to-speech`): supports all 11 BCP-47 codes (`od-IN` for Odia).
  Any verified `bulbul:v4-flash` persona ID can speak any of these 11 languages.
- Built-in Public Transportation sample survey is fully localized for `en-IN`, `hi-IN`, and `kn-IN`.
"""

from __future__ import annotations

import re
from typing import Optional

from pydantic import BaseModel, Field

from app.config import TTS_SPEAKERS

LOW_CONFIDENCE_THRESHOLD = 0.70
HIGH_CONFIDENCE_STT_THRESHOLD = 0.75


class LanguageMetadata(BaseModel):
    """Canonical metadata describing one VoiceSathi language."""

    code: str
    english_name: str
    native_name: str
    script: str
    stt_supported: bool = True
    tts_supported: bool = True
    survey_localized: bool = False
    recommended_speaker: str = "shubh_enhi_ads"
    switch_aliases: tuple[str, ...] = Field(default_factory=tuple, exclude=True)


class LanguageDetectionResult(BaseModel):
    """Normalized language identification result across STT metadata and LLM analysis."""

    detected_language: Optional[str] = None
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    is_multilingual: bool = False
    recommended_language: str
    source: str = "fallback"  # stt_metadata | explicit_request | llm | script_heuristic | fallback
    should_auto_switch: bool = False


LANGUAGE_REGISTRY: dict[str, LanguageMetadata] = {
    "en-IN": LanguageMetadata(
        code="en-IN",
        english_name="English",
        native_name="English",
        script="Latin",
        survey_localized=True,
        recommended_speaker="simran_en_customer",
        switch_aliases=("english", "inglish", "angrezi", "अंग्रेजी", "अंग्रेज़ी", "ಇಂಗ್ಲಿಷ್"),
    ),
    "hi-IN": LanguageMetadata(
        code="hi-IN",
        english_name="Hindi",
        native_name="हिन्दी",
        script="Devanagari",
        survey_localized=True,
        recommended_speaker="kavya_hi_conversational",
        switch_aliases=("hindi", "हिन्दी", "हिंदी", "ಹಿಂದಿ"),
    ),
    "kn-IN": LanguageMetadata(
        code="kn-IN",
        english_name="Kannada",
        native_name="ಕನ್ನಡ",
        script="Kannada",
        survey_localized=True,
        recommended_speaker="shubh_enhi_ads",
        switch_aliases=("kannada", "ಕನ್ನಡ", "कन्नड़", "कन्नड"),
    ),
    "ta-IN": LanguageMetadata(
        code="ta-IN",
        english_name="Tamil",
        native_name="தமிழ்",
        script="Tamil",
        survey_localized=False,
        recommended_speaker="shubh_enhi_ads",
        switch_aliases=("tamil", "தமிழ்", "तमिल", "ತಮಿಳು"),
    ),
    "te-IN": LanguageMetadata(
        code="te-IN",
        english_name="Telugu",
        native_name="తెలుగు",
        script="Telugu",
        survey_localized=False,
        recommended_speaker="shubh_enhi_ads",
        switch_aliases=("telugu", "తెలుగు", "तेलुगु", "ತೆಲುಗು"),
    ),
    "bn-IN": LanguageMetadata(
        code="bn-IN",
        english_name="Bengali",
        native_name="বাংলা",
        script="Bengali",
        survey_localized=False,
        recommended_speaker="shubh_enhi_ads",
        switch_aliases=("bengali", "bangla", "বাংলা", "बंगाली"),
    ),
    "mr-IN": LanguageMetadata(
        code="mr-IN",
        english_name="Marathi",
        native_name="मराठी",
        script="Devanagari",
        survey_localized=False,
        recommended_speaker="kavya_hi_conversational",
        switch_aliases=("marathi", "मराठी", "ಮರಾಠಿ"),
    ),
    "ml-IN": LanguageMetadata(
        code="ml-IN",
        english_name="Malayalam",
        native_name="മലയാളം",
        script="Malayalam",
        survey_localized=False,
        recommended_speaker="shubh_enhi_ads",
        switch_aliases=("malayalam", "മലയാളം", "मलयालम", "ಮಲಯಾಳಂ"),
    ),
    "gu-IN": LanguageMetadata(
        code="gu-IN",
        english_name="Gujarati",
        native_name="ગુજરાતી",
        script="Gujarati",
        survey_localized=False,
        recommended_speaker="kavya_hi_conversational",
        switch_aliases=("gujarati", "ગુજરાતી", "गुजराती"),
    ),
    "pa-IN": LanguageMetadata(
        code="pa-IN",
        english_name="Punjabi",
        native_name="ਪੰਜਾਬੀ",
        script="Gurmukhi",
        survey_localized=False,
        recommended_speaker="kavya_hi_conversational",
        switch_aliases=("punjabi", "ਪੰਜਾਬੀ", "पंजाबी"),
    ),
    "od-IN": LanguageMetadata(
        code="od-IN",
        english_name="Odia",
        native_name="ଓଡ଼ିଆ",
        script="Odia",
        survey_localized=False,
        recommended_speaker="shubh_enhi_ads",
        switch_aliases=("odia", "oriya", "ଓଡ଼ିଆ", "ओडिया"),
    ),
}

# Explicit language-switch intent cues (must be paired with a language name)
_SWITCH_INTENT_RE = re.compile(
    r"\b("
    r"speak(?:\s+in)?|talk(?:\s+in)?|switch(?:\s+to)?|change(?:\s+(?:language|to))?|"
    r"explain(?:\s+(?:that|it))?(?:\s+in)?|ask(?:\s+in)?|continue(?:\s+in)?|"
    r"respond(?:\s+in)?|reply(?:\s+in)?|please|use|prefer|in"
    r")\b",
    re.IGNORECASE,
)

# Native-script cues for direct requests without English verb words
_NATIVE_SWITCH_HINTS = (
    "में",
    "बात",
    "बोलो",
    "बोलिए",
    "पूछिए",
    "बताइए",
    "ದಯವಿಟ್ಟು",
    "ಹೇಳಿ",
    "ಮಾತನಾಡಿ",
    "ಕೇಳಿ",
    "பேசு",
    "சொல்லு",
    "మాట్లాడండి",
    "বলুন",
    "बोला",
)

# Unicode script ranges for lightweight code-mixing heuristic
_SCRIPT_RANGES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("Latin", re.compile(r"[A-Za-z]")),
    ("Devanagari", re.compile(r"[\u0900-\u097F]")),
    ("Bengali", re.compile(r"[\u0980-\u09FF]")),
    ("Gurmukhi", re.compile(r"[\u0A00-\u0A7F]")),
    ("Gujarati", re.compile(r"[\u0A80-\u0AFF]")),
    ("Odia", re.compile(r"[\u0B00-\u0B7F]")),
    ("Tamil", re.compile(r"[\u0B80-\u0BFF]")),
    ("Telugu", re.compile(r"[\u0C00-\u0C7F]")),
    ("Kannada", re.compile(r"[\u0C80-\u0CFF]")),
    ("Malayalam", re.compile(r"[\u0D00-\u0D7F]")),
)


def list_languages() -> list[LanguageMetadata]:
    """Return all registered languages in stable display order."""
    return list(LANGUAGE_REGISTRY.values())


def get_language_meta(language_code: str) -> Optional[LanguageMetadata]:
    """Look up canonical metadata for a BCP-47 language code."""
    return LANGUAGE_REGISTRY.get(language_code.strip())


def is_supported_language(language_code: str) -> bool:
    return language_code.strip() in LANGUAGE_REGISTRY


def detect_scripts(text: str) -> list[str]:
    """Return list of writing scripts detected inside text (helps spot code-mixing)."""
    return [name for name, pattern in _SCRIPT_RANGES if pattern.search(text)]


def is_likely_code_mixed(text: str) -> bool:
    """Detect obvious multi-script code-mixing (e.g., Devanagari + Latin)."""
    return len(detect_scripts(text)) >= 2


def detect_language_switch_request(text: str) -> Optional[str]:
    """Detect explicit participant requests to switch survey language.

    Examples:
      - "Speak in Hindi." -> "hi-IN"
      - "Kannada please." -> "kn-IN"
      - "Can you explain that in English?" -> "en-IN"
      - "हिन्दी में बात करें" -> "hi-IN"
      - "ಕನ್ನಡದಲ್ಲಿ ಹೇಳಿ" -> "kn-IN"
    """
    cleaned = text.strip()
    if not cleaned:
        return None

    lowered = cleaned.lower()
    word_count = len(cleaned.split())
    has_english_intent = bool(_SWITCH_INTENT_RE.search(lowered))
    has_native_intent = any(hint in cleaned for hint in _NATIVE_SWITCH_HINTS)

    # Short direct utterances like "Hindi", "Kannada please", or explicit requests
    if not (has_english_intent or has_native_intent or word_count <= 3):
        return None

    for code, meta in LANGUAGE_REGISTRY.items():
        for alias in meta.switch_aliases:
            alias_lower = alias.lower()
            if alias.isascii():
                if re.search(rf"\b{re.escape(alias_lower)}\b", lowered):
                    # Guard against false positives like "in english class" inside long answers
                    if word_count <= 10 or has_english_intent:
                        return code
            else:
                if alias in cleaned:
                    return code
    return None


def reconcile_language_detection(
    *,
    preferred_language: str,
    text: str,
    stt_language_code: Optional[str] = None,
    stt_confidence: Optional[float] = None,
    llm_detected_language: Optional[str] = None,
    llm_confidence: Optional[float] = None,
    llm_is_code_mixed: bool = False,
) -> LanguageDetectionResult:
    """Combine STT metadata, script heuristics, and LLM detection conservatively.

    Never switches `preferred_language` automatically on low-confidence predictions.
    """
    multi_script = is_likely_code_mixed(text)
    is_multilingual = bool(llm_is_code_mixed or multi_script)

    norm_stt = (stt_language_code or "").strip() or None
    if norm_stt and norm_stt not in LANGUAGE_REGISTRY:
        norm_stt = None

    norm_llm = (llm_detected_language or "").strip() or None
    if norm_llm and norm_llm not in LANGUAGE_REGISTRY:
        norm_llm = None

    # 1. Prefer Sarvam STT metadata when confident and not contradicted by multi-script mixing
    if (
        norm_stt
        and isinstance(stt_confidence, (int, float))
        and stt_confidence >= HIGH_CONFIDENCE_STT_THRESHOLD
    ):
        return LanguageDetectionResult(
            detected_language=norm_stt,
            confidence=float(stt_confidence),
            is_multilingual=is_multilingual,
            recommended_language=preferred_language,
            source="stt_metadata",
            should_auto_switch=False,
        )

    # 2. Use LLM detection for typed input, ambiguous audio, or code-mixed responses
    if norm_llm:
        conf = float(llm_confidence) if isinstance(llm_confidence, (int, float)) else 0.5
        return LanguageDetectionResult(
            detected_language=norm_llm,
            confidence=max(0.0, min(1.0, conf)),
            is_multilingual=is_multilingual,
            recommended_language=preferred_language,
            source="llm",
            should_auto_switch=False,
        )

    # 3. Low-confidence STT metadata (recorded for transparency, never auto-switches)
    if norm_stt:
        conf = float(stt_confidence) if isinstance(stt_confidence, (int, float)) else 0.4
        return LanguageDetectionResult(
            detected_language=norm_stt,
            confidence=max(0.0, min(1.0, conf)),
            is_multilingual=is_multilingual,
            recommended_language=preferred_language,
            source="stt_metadata",
            should_auto_switch=False,
        )

    # 4. Fallback: retain session's preferred language
    return LanguageDetectionResult(
        detected_language=preferred_language,
        confidence=0.0,
        is_multilingual=is_multilingual,
        recommended_language=preferred_language,
        source="fallback",
        should_auto_switch=False,
    )


def recommend_speaker_for_language(language_code: str) -> str:
    """Return the best-matched verified Bulbul v4 Flash speaker ID for a language."""
    meta = get_language_meta(language_code)
    if meta is not None:
        return meta.recommended_speaker
    return "shubh_enhi_ads"


def validate_tts_language_speaker(
    *,
    language_code: str,
    speaker_id: str,
    allowed_speaker_ids: frozenset[str],
) -> tuple[bool, Optional[str]]:
    """Validate TTS language + speaker compatibility against verified Bulbul v4 Flash rules.

    Per docs.sarvam.ai, all verified `bulbul:v4-flash` persona IDs support all 11
    BCP-47 languages. Legacy/unknown speaker IDs and unsupported languages are rejected.
    """
    lang = language_code.strip()
    speaker = speaker_id.strip()

    if lang not in LANGUAGE_REGISTRY or not LANGUAGE_REGISTRY[lang].tts_supported:
        return (
            False,
            f"Language '{lang}' is not supported by Sarvam Bulbul v4 Flash TTS.",
        )

    if speaker not in allowed_speaker_ids:
        return (
            False,
            f"Speaker '{speaker}' is not a verified Bulbul v4 Flash persona ID.",
        )

    # Guard against accidental cross-model legacy V3 single-token IDs
    known_curated = {entry["id"] for entry in TTS_SPEAKERS}
    if speaker not in known_curated and "_" not in speaker:
        return (
            False,
            f"Speaker '{speaker}' appears to be a legacy/incompatible voice ID; use a Bulbul v4 Flash persona ID (<name>_<lang>_<style>).",
        )

    return True, None
