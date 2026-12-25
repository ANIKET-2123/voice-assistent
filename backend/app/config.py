"""Configuration and environment variable loading for VoiceSathi backend."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import FrozenSet

from dotenv import load_dotenv

# Load backend/.env if present (never override explicit environment variables)
_BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(dotenv_path=_BACKEND_DIR / ".env", override=False)

# Supported languages mapped to Sarvam Saaras v4 BCP-47 codes.
# Note: Sarvam STT uses "od-IN" for Odia.
SUPPORTED_LANGUAGES: dict[str, str] = {
    "unknown": "Auto-Detect",
    "en-IN": "English",
    "hi-IN": "Hindi",
    "kn-IN": "Kannada",
    "ta-IN": "Tamil",
    "te-IN": "Telugu",
    "bn-IN": "Bengali",
    "mr-IN": "Marathi",
    "ml-IN": "Malayalam",
    "gu-IN": "Gujarati",
    "pa-IN": "Punjabi",
    "od-IN": "Odia",
}

# Supported languages for Sarvam Bulbul v4 Flash TTS (excludes "unknown" auto-detect).
TTS_SUPPORTED_LANGUAGES: dict[str, str] = {
    code: name for code, name in SUPPORTED_LANGUAGES.items() if code != "unknown"
}

# Verified curated speaker catalog for Sarvam Bulbul v4 Flash (docs.sarvam.ai).
# Note: Per official Sarvam docs, any v4-flash persona ID can be paired with any of the
# 11 supported BCP-47 language codes; recommended_language reflects the persona's primary tuning.
TTS_SPEAKERS: tuple[dict[str, str], ...] = (
    {
        "id": "shubh_enhi_ads",
        "name": "Shubh",
        "style": "Ads / Energetic",
        "recommended_language": "en-IN",
        "description": "Official Bulbul v4 Flash default voice — clear and engaging.",
    },
    {
        "id": "simran_en_customer",
        "name": "Simran",
        "style": "Customer Service",
        "recommended_language": "en-IN",
        "description": "Warm, articulate English persona ideal for survey prompts.",
    },
    {
        "id": "kavya_hi_conversational",
        "name": "Kavya",
        "style": "Conversational",
        "recommended_language": "hi-IN",
        "description": "Natural, friendly conversational tone well-suited for Hindi & Indic surveys.",
    },
    {
        "id": "ritu_hi_customer",
        "name": "Ritu",
        "style": "Customer Care",
        "recommended_language": "hi-IN",
        "description": "Polite, crisp support-agent cadence for guided questions.",
    },
    {
        "id": "ishita_hi_devotional",
        "name": "Ishita",
        "style": "Calm / Narrative",
        "recommended_language": "hi-IN",
        "description": "Gentle, measured narration style for relaxed listening.",
    },
)

# Supported TTS output codecs mapped to HTTP MIME types.
ALLOWED_TTS_AUDIO_CODECS: dict[str, str] = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "flac": "audio/flac",
    "aac": "audio/aac",
    "opus": "audio/opus",
}


def _parse_csv(raw: str) -> tuple[str, ...]:
    return tuple(item.strip() for item in raw.split(",") if item.strip())


ALLOWED_TRANSCRIPTION_MODES: FrozenSet[str] = frozenset({"transcribe", "codemix"})

# Canonical MIME types supported by Sarvam REST STT (including browser aliases)
# Maps normalized MIME type -> default file extension to forward.
ALLOWED_AUDIO_MIME_TYPES: dict[str, str] = {
    "audio/webm": ".webm",
    "audio/wav": ".wav",
    "audio/wave": ".wav",
    "audio/x-wav": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/mp4": ".m4a",
    "audio/m4a": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/aac": ".aac",
    "audio/ogg": ".ogg",
    "audio/opus": ".opus",
    "audio/flac": ".flac",
    "audio/x-flac": ".flac",
    "audio/aiff": ".aiff",
    "audio/x-aiff": ".aiff",
    "audio/amr": ".amr",
    "audio/x-ms-wma": ".wma",
    "audio/pcm": ".pcm",
    "audio/l16": ".pcm",
    # Some browsers record audio-only WebM inside video/webm container
    "video/webm": ".webm",
}

# Extension -> canonical MIME type fallback (used only when client sends generic octet-stream)
EXTENSION_TO_MIME: dict[str, str] = {
    ".webm": "audio/webm",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".opus": "audio/opus",
    ".flac": "audio/flac",
    ".aiff": "audio/aiff",
    ".aif": "audio/aiff",
    ".amr": "audio/amr",
    ".wma": "audio/x-ms-wma",
    ".pcm": "audio/pcm",
}


def _parse_origins(raw: str) -> tuple[str, ...]:
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    return tuple(origins) if origins else ("http://localhost:5173", "http://127.0.0.1:5173")


def _parse_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw.strip())
    except ValueError:
        return default
    return max(value, minimum)


def _parse_float(name: str, default: float, minimum: float = 1.0) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw.strip())
    except ValueError:
        return default
    return max(value, minimum)


@dataclass(frozen=True)
class Settings:
    """Immutable application settings loaded from environment variables."""

    app_name: str = "VoiceSathi API"
    app_version: str = "0.6.0"
    phase: int = 6
    app_env: str = field(default_factory=lambda: os.getenv("APP_ENV", "development").strip())
    log_level: str = field(default_factory=lambda: os.getenv("LOG_LEVEL", "INFO").strip().upper())

    sarvam_api_key: str = field(
        default_factory=lambda: os.getenv("SARVAM_API_KEY", "").strip(),
        repr=False,  # Never include API key in repr/logs
    )
    sarvam_stt_url: str = field(
        default_factory=lambda: os.getenv(
            "SARVAM_STT_URL", "https://api.sarvam.ai/speech-to-text"
        ).strip()
    )
    sarvam_stt_model: str = field(
        default_factory=lambda: os.getenv("SARVAM_STT_MODEL", "saaras:v4").strip()
    )
    sarvam_timeout_seconds: float = field(
        default_factory=lambda: _parse_float("SARVAM_TIMEOUT_SECONDS", 30.0, minimum=1.0)
    )

    # Phase 2: Sarvam Bulbul v4 Flash Text-to-Speech configuration
    sarvam_tts_url: str = field(
        default_factory=lambda: os.getenv(
            "SARVAM_TTS_URL", "https://api.sarvam.ai/text-to-speech"
        ).strip()
    )
    sarvam_tts_model: str = field(
        default_factory=lambda: os.getenv("SARVAM_TTS_MODEL", "bulbul:v4-flash").strip()
    )
    tts_default_speaker: str = field(
        default_factory=lambda: os.getenv("TTS_DEFAULT_SPEAKER", "shubh_enhi_ads").strip()
    )
    tts_default_codec: str = field(
        default_factory=lambda: os.getenv("TTS_DEFAULT_CODEC", "wav").strip().lower()
    )
    tts_sample_rate: int = field(
        default_factory=lambda: _parse_int("TTS_SAMPLE_RATE", 22050, minimum=8000)
    )
    tts_max_text_length: int = field(
        default_factory=lambda: _parse_int("TTS_MAX_TEXT_LENGTH", 2500, minimum=1)
    )
    sarvam_tts_extra_speakers: tuple[str, ...] = field(
        default_factory=lambda: _parse_csv(os.getenv("SARVAM_TTS_EXTRA_SPEAKERS", ""))
    )

    # Phase 3: LLM Conversation Engine configuration (defaults to Sarvam V2 Chat Completions)
    llm_api_url: str = field(
        default_factory=lambda: os.getenv(
            "LLM_API_URL", "https://api.sarvam.ai/v2/chat/completions"
        ).strip()
    )
    llm_model: str = field(
        default_factory=lambda: os.getenv("LLM_MODEL", "sarvam-105b-conversations").strip()
    )
    llm_api_key: str = field(
        default_factory=lambda: os.getenv("LLM_API_KEY", "").strip(),
        repr=False,
    )
    llm_timeout_seconds: float = field(
        default_factory=lambda: _parse_float("LLM_TIMEOUT_SECONDS", 25.0, minimum=1.0)
    )

    # Phase 5: Persistent SQLite database configuration
    database_url: str = field(
        default_factory=lambda: os.getenv(
            "DATABASE_URL", "sqlite:///./data/voicesathi.db"
        ).strip()
    )

    # Phase 6: Analytics Dashboard & optional AI qualitative insights
    abandoned_threshold_hours: int = field(
        default_factory=lambda: _parse_int("ABANDONED_THRESHOLD_HOURS", 24, minimum=1)
    )
    enable_ai_insights: bool = field(
        default_factory=lambda: os.getenv("ENABLE_AI_INSIGHTS", "false").strip().lower()
        in {"1", "true", "yes", "on"}
    )

    max_audio_size_bytes: int = field(
        default_factory=lambda: _parse_int("MAX_AUDIO_SIZE_BYTES", 10 * 1024 * 1024, minimum=1024)
    )
    max_recording_seconds: int = field(
        default_factory=lambda: _parse_int("MAX_RECORDING_SECONDS", 29, minimum=1)
    )

    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: _parse_origins(
            os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
        )
    )

    @property
    def is_sarvam_configured(self) -> bool:
        """Return True when a non-placeholder Sarvam API key is present."""
        key = self.sarvam_api_key
        if not key:
            return False
        placeholders = {
            "your_sarvam_api_key_here",
            "your_api_key_here",
            "changeme",
            "replace_me",
        }
        return key.lower() not in placeholders

    @property
    def allowed_tts_speaker_ids(self) -> FrozenSet[str]:
        """Return all permitted Bulbul v4 Flash speaker IDs (curated + optional env additions)."""
        base = {entry["id"] for entry in TTS_SPEAKERS}
        return frozenset(base.union(self.sarvam_tts_extra_speakers))

    @property
    def effective_llm_api_key(self) -> str:
        """Use explicit LLM_API_KEY if set, otherwise reuse SARVAM_API_KEY for Sarvam URLs."""
        if self.llm_api_key:
            return self.llm_api_key
        if "sarvam.ai" in self.llm_api_url.lower():
            return self.sarvam_api_key
        return ""

    @property
    def is_llm_configured(self) -> bool:
        """Return True when a non-placeholder LLM credential is present."""
        key = self.effective_llm_api_key
        if not key:
            return False
        placeholders = {
            "your_sarvam_api_key_here",
            "your_llm_api_key_here",
            "your_api_key_here",
            "changeme",
            "replace_me",
        }
        return key.lower() not in placeholders


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
