"""Service layer boundaries for VoiceSathi.

Phase 1 implements Speech-to-Text (`sarvam_stt.py`).
Phase 2 implements Text-to-Speech (`sarvam_tts.py`) using Bulbul v4 Flash.

Future phases plug cleanly into sibling modules without coupling to Sarvam:
- Phase 3/4: `conversation.py` (depends on `SpeechToTextProvider` & `TextToSpeechProvider`)
- Phase 5: `repository.py` (SQLite persistence & CSV export)
- Phase 7: `telephony.py` (inbound/outbound phone call provider adapter)
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional, Protocol


@dataclass(frozen=True)
class STTResult:
    """Normalized transcription result returned by any STT provider."""

    request_id: str
    transcript: str
    language_code: Optional[str]
    language_probability: Optional[float]
    model: str
    mode: str


@dataclass(frozen=True)
class TTSResult:
    """Normalized audio synthesis result returned by any TTS provider."""

    request_id: str
    audio_bytes: bytes
    audio_base64: str
    audio_format: str
    mime_type: str
    sample_rate: int
    model: str
    speaker: str
    language_code: str
    pace: float


class SpeechToTextProvider(Protocol):
    """Contract for speech-to-text providers so VoiceSathi can swap or extend engines."""

    async def transcribe(
        self,
        *,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        language_code: str,
        mode: str,
        correlation_id: str,
    ) -> STTResult: ...


class TextToSpeechProvider(Protocol):
    """Contract for text-to-speech providers used by VoiceSathi and future conversation engines."""

    async def synthesize(
        self,
        *,
        text: str,
        language_code: str,
        speaker: str,
        output_format: str,
        pace: float,
        correlation_id: str,
    ) -> TTSResult: ...
