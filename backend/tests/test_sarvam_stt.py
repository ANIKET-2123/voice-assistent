"""Unit tests for SarvamSTTService request formatting and error mapping."""

from __future__ import annotations

import httpx
import pytest

from app.config import Settings
from app.services.sarvam_stt import SarvamSTTError, SarvamSTTService


def _settings(api_key: str = "unit-test-key") -> Settings:
    return Settings(
        sarvam_api_key=api_key,
        sarvam_stt_url="https://api.sarvam.ai/speech-to-text",
        sarvam_stt_model="saaras:v4",
        sarvam_timeout_seconds=10.0,
    )


@pytest.mark.asyncio
async def test_sarvam_service_sends_expected_headers_and_multipart_fields() -> None:
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["method"] = request.method
        captured["url"] = str(request.url)
        captured["header_key"] = request.headers.get("api-subscription-key")
        captured["content_type"] = request.headers.get("content-type", "")
        captured["body"] = request.read().decode("latin-1")
        return httpx.Response(
            status_code=200,
            json={
                "request_id": "sarvam-2026-001",
                "transcript": "नमस्ते VoiceSathi",
                "language_code": "hi-IN",
                "language_probability": 0.99,
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = SarvamSTTService(settings=_settings(), client=client)
        result = await service.transcribe(
            audio_bytes=b"\x1a\x45\xdf\xa3payload",
            filename="recording.webm",
            content_type="audio/webm",
            language_code="unknown",
            mode="codemix",
            correlation_id="vs-test-1",
        )

    assert captured["method"] == "POST"
    assert captured["url"] == "https://api.sarvam.ai/speech-to-text"
    assert captured["header_key"] == "unit-test-key"
    assert "multipart/form-data" in captured["content_type"]
    assert 'name="model"' in captured["body"]
    assert "saaras:v4" in captured["body"]
    assert 'name="mode"' in captured["body"]
    assert "codemix" in captured["body"]
    assert 'name="language_code"' in captured["body"]
    assert "unknown" in captured["body"]
    assert "recording.webm" in captured["body"]
    assert "audio/webm" in captured["body"]

    assert result.request_id == "sarvam-2026-001"
    assert result.transcript == "नमस्ते VoiceSathi"
    assert result.language_code == "hi-IN"
    assert result.language_probability == 0.99


@pytest.mark.asyncio
async def test_sarvam_service_missing_key_raises_503() -> None:
    service = SarvamSTTService(settings=_settings(api_key="your_sarvam_api_key_here"))
    with pytest.raises(SarvamSTTError) as exc_info:
        await service.transcribe(
            audio_bytes=b"data",
            filename="a.webm",
            content_type="audio/webm",
            language_code="en-IN",
            mode="transcribe",
            correlation_id="vs-test-2",
        )
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "SERVICE_NOT_CONFIGURED"
