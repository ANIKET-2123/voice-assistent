"""Automated tests for Phase 2 Text-to-Speech (mocked Sarvam Bulbul v4 Flash, zero credits)."""

from __future__ import annotations

import base64

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.main import create_app, get_tts_service
from app.services import TTSResult
from app.services.sarvam_tts import SarvamTTSError, SarvamTTSService

# Minimal valid WAV header (44 bytes) for realistic base64 payloads in tests
_SAMPLE_WAV_BYTES = (
    b"RIFF" + (36).to_bytes(4, "little") + b"WAVEfmt " + (16).to_bytes(4, "little")
    + (1).to_bytes(2, "little") + (1).to_bytes(2, "little")
    + (22050).to_bytes(4, "little") + (44100).to_bytes(4, "little")
    + (2).to_bytes(2, "little") + (16).to_bytes(2, "little")
    + b"data" + (0).to_bytes(4, "little")
)
_SAMPLE_WAV_B64 = base64.b64encode(_SAMPLE_WAV_BYTES).decode("ascii")


def _make_settings(**overrides) -> Settings:
    defaults = {
        "sarvam_api_key": "test-tts-secret-never-expose",
        "sarvam_tts_url": "https://api.sarvam.ai/text-to-speech",
        "sarvam_tts_model": "bulbul:v4-flash",
        "sarvam_timeout_seconds": 5.0,
        "tts_default_speaker": "shubh_enhi_ads",
        "tts_default_codec": "wav",
        "tts_sample_rate": 22050,
        "tts_max_text_length": 2500,
        "cors_origins": ("http://localhost:5173",),
        "app_env": "test",
        "log_level": "WARNING",
        "database_url": "sqlite:///:memory:",
    }
    defaults.update(overrides)
    return Settings(**defaults)


class MockTTSService:
    """In-memory mock conforming to TextToSpeechProvider protocol."""

    def __init__(self) -> None:
        self.calls: list[dict] = []

    async def synthesize(
        self,
        *,
        text: str,
        language_code: str,
        speaker: str,
        output_format: str,
        pace: float,
        correlation_id: str,
    ) -> TTSResult:
        self.calls.append(
            {
                "text": text,
                "language_code": language_code,
                "speaker": speaker,
                "output_format": output_format,
                "pace": pace,
                "correlation_id": correlation_id,
            }
        )
        return TTSResult(
            request_id="srv-tts-mock-001",
            audio_bytes=_SAMPLE_WAV_BYTES,
            audio_base64=_SAMPLE_WAV_B64,
            audio_format=output_format,
            mime_type="audio/wav" if output_format == "wav" else "audio/mpeg",
            sample_rate=22050,
            model="bulbul:v4-flash",
            speaker=speaker,
            language_code=language_code,
            pace=pace,
        )


@pytest.mark.asyncio
async def test_health_exposes_phase_2_tts_catalog_without_key() -> None:
    settings = _make_settings()
    app = create_app(settings_override=settings)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["phase"] == 6
    assert body["tts_model"] == "bulbul:v4-flash"
    assert body["tts_max_text_length"] == 2500
    assert settings.sarvam_api_key not in res.text
    speaker_ids = {s["id"] for s in body["tts_speakers"]}
    assert {"shubh_enhi_ads", "simran_en_customer", "kavya_hi_conversational"}.issubset(speaker_ids)
    lang_codes = {l["code"] for l in body["tts_supported_languages"]}
    assert "unknown" not in lang_codes
    assert {"en-IN", "hi-IN", "kn-IN", "ta-IN", "od-IN"}.issubset(lang_codes)


@pytest.mark.asyncio
async def test_tts_success_returns_audio_and_metadata() -> None:
    mock = MockTTSService()
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_tts_service] = lambda: mock

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/tts",
            json={
                "text": "Namaste! How satisfied are you with our services?",
                "language_code": "en-IN",
                "speaker": "simran_en_customer",
                "output_format": "wav",
                "pace": 1.05,
            },
        )

    assert res.status_code == 200
    data = res.json()
    assert data["request_id"] == "srv-tts-mock-001"
    assert data["audio_base64"] == _SAMPLE_WAV_B64
    assert data["audio_format"] == "wav"
    assert data["mime_type"] == "audio/wav"
    assert data["audio_size_bytes"] == len(_SAMPLE_WAV_BYTES)
    assert data["model"] == "bulbul:v4-flash"
    assert data["speaker"] == "simran_en_customer"
    assert data["language_code"] == "en-IN"
    assert data["language_name"] == "English"
    assert data["pace"] == 1.05
    assert mock.calls[0]["speaker"] == "simran_en_customer"


@pytest.mark.asyncio
async def test_tts_rejects_unsupported_language() -> None:
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_tts_service] = lambda: MockTTSService()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/tts",
            json={
                "text": "Hello",
                "language_code": "fr-FR",
                "speaker": "simran_en_customer",
            },
        )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "UNSUPPORTED_LANGUAGE"


@pytest.mark.asyncio
async def test_tts_rejects_auto_detect_language() -> None:
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_tts_service] = lambda: MockTTSService()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/tts",
            json={
                "text": "Hello",
                "language_code": "unknown",
                "speaker": "shubh_enhi_ads",
            },
        )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "UNSUPPORTED_LANGUAGE"


@pytest.mark.asyncio
async def test_tts_rejects_invalid_speaker() -> None:
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_tts_service] = lambda: MockTTSService()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.post(
            "/api/tts",
            json={
                "text": "Hello",
                "language_code": "en-IN",
                "speaker": "legacy_v3_invalid_voice",
            },
        )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "INVALID_SPEAKER"


@pytest.mark.asyncio
async def test_tts_rejects_empty_and_oversized_text() -> None:
    app = create_app(settings_override=_make_settings(tts_max_text_length=50))
    app.dependency_overrides[get_tts_service] = lambda: MockTTSService()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        empty_res = await client.post(
            "/api/tts",
            json={
                "text": "   ",
                "language_code": "en-IN",
                "speaker": "shubh_enhi_ads",
            },
        )
        assert empty_res.status_code == 400
        assert empty_res.json()["error"]["code"] == "EMPTY_TEXT"

        long_res = await client.post(
            "/api/tts",
            json={
                "text": "a" * 60,
                "language_code": "en-IN",
                "speaker": "shubh_enhi_ads",
            },
        )
        assert long_res.status_code == 400
        assert long_res.json()["error"]["code"] == "TEXT_TOO_LONG"


@pytest.mark.asyncio
async def test_tts_missing_api_key_returns_503() -> None:
    service = SarvamTTSService(settings=_make_settings(sarvam_api_key=""))
    with pytest.raises(SarvamTTSError) as exc_info:
        await service.synthesize(
            text="नमस्ते",
            language_code="hi-IN",
            speaker="kavya_hi_conversational",
            output_format="wav",
            pace=1.0,
            correlation_id="vs-tts-missing",
        )
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "SERVICE_NOT_CONFIGURED"


@pytest.mark.asyncio
async def test_tts_sarvam_service_payload_and_response() -> None:
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["method"] = request.method
        captured["url"] = str(request.url)
        captured["api_key"] = request.headers.get("api-subscription-key")
        captured["json"] = request.read().decode("utf-8")
        return httpx.Response(
            status_code=200,
            json={
                "request_id": "sarvam-tts-2026-99",
                "audios": [_SAMPLE_WAV_B64],
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = SarvamTTSService(settings=_make_settings(), client=client)
        result = await service.synthesize(
            text="नमस्ते VoiceSathi",
            language_code="hi-IN",
            speaker="kavya_hi_conversational",
            output_format="wav",
            pace=1.1,
            correlation_id="vs-tts-unit-1",
        )

    assert captured["method"] == "POST"
    assert captured["url"] == "https://api.sarvam.ai/text-to-speech"
    assert captured["api_key"] == "test-tts-secret-never-expose"
    assert '"model":"bulbul:v4-flash"' in captured["json"] or '"model": "bulbul:v4-flash"' in captured["json"]
    assert '"language_code":"hi-IN"' in captured["json"] or '"language_code": "hi-IN"' in captured["json"]
    assert '"speaker":"kavya_hi_conversational"' in captured["json"] or '"speaker": "kavya_hi_conversational"' in captured["json"]
    assert result.request_id == "sarvam-tts-2026-99"
    assert result.audio_bytes == _SAMPLE_WAV_BYTES
    assert result.audio_base64 == _SAMPLE_WAV_B64


@pytest.mark.asyncio
async def test_tts_upstream_timeout_returns_504() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Timed out", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = SarvamTTSService(settings=_make_settings(), client=client)
        app = create_app(settings_override=_make_settings())
        app.dependency_overrides[get_tts_service] = lambda: service

        api_transport = ASGITransport(app=app)
        async with AsyncClient(transport=api_transport, base_url="http://test") as http:
            res = await http.post(
                "/api/tts",
                json={
                    "text": "Testing timeout",
                    "language_code": "en-IN",
                    "speaker": "shubh_enhi_ads",
                },
            )

    assert res.status_code == 504
    assert res.json()["error"]["code"] == "UPSTREAM_TIMEOUT"


@pytest.mark.asyncio
async def test_tts_upstream_auth_error_hides_credentials() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=401,
            json={"error": {"message": "Invalid subscription key"}},
            headers={"x-request-id": "sarvam-tts-auth-1"},
        )

    settings = _make_settings(sarvam_api_key="super-secret-bad-key")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = SarvamTTSService(settings=settings, client=client)
        app = create_app(settings_override=settings)
        app.dependency_overrides[get_tts_service] = lambda: service

        api_transport = ASGITransport(app=app)
        async with AsyncClient(transport=api_transport, base_url="http://test") as http:
            res = await http.post(
                "/api/tts",
                json={
                    "text": "Testing invalid credentials",
                    "language_code": "en-IN",
                    "speaker": "simran_en_customer",
                },
            )

    assert res.status_code == 502
    error = res.json()["error"]
    assert error["code"] == "UPSTREAM_AUTH_ERROR"
    assert error["request_id"] == "sarvam-tts-auth-1"
    assert "super-secret-bad-key" not in res.text


@pytest.mark.asyncio
async def test_tts_upstream_500_returns_502() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code=500, json={"message": "Server error"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = SarvamTTSService(settings=_make_settings(), client=client)
        app = create_app(settings_override=_make_settings())
        app.dependency_overrides[get_tts_service] = lambda: service

        api_transport = ASGITransport(app=app)
        async with AsyncClient(transport=api_transport, base_url="http://test") as http:
            res = await http.post(
                "/api/tts",
                json={
                    "text": "Testing upstream failure",
                    "language_code": "en-IN",
                    "speaker": "shubh_enhi_ads",
                },
            )

    assert res.status_code == 502
    assert res.json()["error"]["code"] == "UPSTREAM_ERROR"
