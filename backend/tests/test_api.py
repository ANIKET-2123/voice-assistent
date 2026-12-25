"""Automated tests for VoiceSathi FastAPI endpoints (mocked STT, zero real API calls)."""

from __future__ import annotations

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.main import create_app, get_stt_service
from app.services import STTResult
from app.services.sarvam_stt import SarvamSTTError, SarvamSTTService


def _make_settings(**overrides) -> Settings:
    defaults = {
        "sarvam_api_key": "test-secret-key-never-expose",
        "sarvam_stt_url": "https://api.sarvam.ai/speech-to-text",
        "sarvam_stt_model": "saaras:v4",
        "sarvam_timeout_seconds": 5.0,
        "max_audio_size_bytes": 1024 * 1024,  # 1 MB for fast tests
        "max_recording_seconds": 29,
        "cors_origins": ("http://localhost:5173",),
        "app_env": "test",
        "log_level": "WARNING",
        "database_url": "sqlite:///:memory:",
    }
    defaults.update(overrides)
    return Settings(**defaults)


class MockSTTService:
    """In-memory mock matching SpeechToTextProvider protocol."""

    def __init__(self, handler=None) -> None:
        self.calls: list[dict] = []
        self._handler = handler

    async def transcribe(
        self,
        *,
        audio_bytes: bytes,
        filename: str,
        content_type: str,
        language_code: str,
        mode: str,
        correlation_id: str,
    ) -> STTResult:
        self.calls.append(
            {
                "size": len(audio_bytes),
                "filename": filename,
                "content_type": content_type,
                "language_code": language_code,
                "mode": mode,
                "correlation_id": correlation_id,
            }
        )
        if self._handler is not None:
            return await self._handler(
                audio_bytes=audio_bytes,
                filename=filename,
                content_type=content_type,
                language_code=language_code,
                mode=mode,
                correlation_id=correlation_id,
            )
        return STTResult(
            request_id="srv-req-default",
            transcript="Sample transcript",
            language_code="en-IN",
            language_probability=0.98,
            model="saaras:v4",
            mode=mode,
        )


@pytest.mark.asyncio
async def test_root_and_detailed_health_never_expose_key() -> None:
    settings = _make_settings()
    app = create_app(settings_override=settings)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        root = await client.get("/")
        assert root.status_code == 200
        assert root.json()["status"] == "ok"
        assert root.json()["phase"] == 6

        health = await client.get("/api/health")
        assert health.status_code == 200
        body = health.json()
        assert body["status"] == "ok"
        assert body["sarvam_configured"] is True
        assert body["stt_model"] == "saaras:v4"
        assert body["max_recording_seconds"] == 29
        assert settings.sarvam_api_key not in health.text
        assert "api_key" not in body
        codes = {lang["code"] for lang in body["supported_languages"]}
        assert {
            "unknown",
            "en-IN",
            "hi-IN",
            "kn-IN",
            "ta-IN",
            "te-IN",
            "bn-IN",
            "mr-IN",
            "ml-IN",
            "gu-IN",
            "pa-IN",
            "od-IN",
        }.issubset(codes)


@pytest.mark.asyncio
async def test_health_degraded_when_unconfigured() -> None:
    app = create_app(settings_override=_make_settings(sarvam_api_key=""))
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        health = await client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "degraded"
        assert health.json()["sarvam_configured"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("lang_code", "expected_name", "transcript_text"),
    [
        ("en-IN", "English", "The voice survey interface is very easy to use."),
        ("hi-IN", "Hindi", "मुझे यह सेवा बहुत पसंद आई और यह बहुत सरल है।"),
        ("kn-IN", "Kannada", "ಈ ಸೇವೆ ತುಂಬಾ ಚೆನ್ನಾಗಿದೆ ಮತ್ತು ಬಳಸಲು ಸುಲಭವಾಗಿದೆ."),
    ],
)
async def test_transcribe_english_hindi_kannada(
    lang_code: str, expected_name: str, transcript_text: str
) -> None:
    async def handler(**kwargs) -> STTResult:
        return STTResult(
            request_id=f"srv-{lang_code}",
            transcript=transcript_text,
            language_code=lang_code,
            language_probability=0.97,
            model="saaras:v4",
            mode=kwargs["mode"],
        )

    mock = MockSTTService(handler=handler)
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_stt_service] = lambda: mock

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/transcribe",
            files={"file": ("clip.webm", b"\x1a\x45\xdf\xa3" + b"audio" * 20, "audio/webm;codecs=opus")},
            data={"language_code": "unknown", "mode": "transcribe"},
        )

    assert response.status_code == 200
    data = response.json()
    assert data["transcript"] == transcript_text
    assert data["language_code"] == lang_code
    assert data["language_name"] == expected_name
    assert data["request_id"] == f"srv-{lang_code}"
    assert data["audio_format"] == "audio/webm"
    assert mock.calls[0]["content_type"] == "audio/webm"


@pytest.mark.asyncio
async def test_transcribe_unsupported_file_format_returns_415() -> None:
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_stt_service] = lambda: MockSTTService()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/transcribe",
            files={"file": ("notes.txt", b"hello world", "text/plain")},
            data={"language_code": "unknown", "mode": "transcribe"},
        )
    assert response.status_code == 415
    assert response.json()["error"]["code"] == "UNSUPPORTED_MEDIA_TYPE"


@pytest.mark.asyncio
async def test_transcribe_empty_audio_returns_400() -> None:
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_stt_service] = lambda: MockSTTService()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/transcribe",
            files={"file": ("empty.webm", b"", "audio/webm")},
            data={"language_code": "unknown", "mode": "transcribe"},
        )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "EMPTY_AUDIO"


@pytest.mark.asyncio
async def test_transcribe_oversized_audio_returns_413() -> None:
    settings = _make_settings(max_audio_size_bytes=2048)
    app = create_app(settings_override=settings)
    app.dependency_overrides[get_stt_service] = lambda: MockSTTService()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/transcribe",
            files={"file": ("huge.wav", b"0" * 4096, "audio/wav")},
            data={"language_code": "unknown", "mode": "transcribe"},
        )
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "FILE_TOO_LARGE"


@pytest.mark.asyncio
async def test_transcribe_rejects_translate_mode() -> None:
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_stt_service] = lambda: MockSTTService()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/transcribe",
            files={"file": ("clip.wav", b"RIFF" + b"\x00" * 40, "audio/wav")},
            data={"language_code": "hi-IN", "mode": "translate"},
        )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "UNSUPPORTED_MODE"


@pytest.mark.asyncio
async def test_transcribe_invalid_credentials_via_mock_transport() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=401,
            json={"error": {"message": "Invalid API subscription key"}},
            headers={"x-request-id": "sarvam-auth-fail-1"},
        )

    settings = _make_settings(sarvam_api_key="bad-key-value-xyz")
    transport_mock = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport_mock) as http_client:
        service = SarvamSTTService(settings=settings, client=http_client)
        app = create_app(settings_override=settings)
        app.dependency_overrides[get_stt_service] = lambda: service

        api_transport = ASGITransport(app=app)
        async with AsyncClient(transport=api_transport, base_url="http://test") as client:
            response = await client.post(
                "/api/transcribe",
                files={"file": ("clip.wav", b"RIFF" + b"\x00" * 40, "audio/wav")},
                data={"language_code": "en-IN", "mode": "transcribe"},
            )

    assert response.status_code == 502
    error = response.json()["error"]
    assert error["code"] == "UPSTREAM_AUTH_ERROR"
    assert error["request_id"] == "sarvam-auth-fail-1"
    assert "bad-key-value-xyz" not in response.text


@pytest.mark.asyncio
async def test_transcribe_timeout_returns_504() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Timed out", request=request)

    settings = _make_settings()
    transport_mock = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport_mock) as http_client:
        service = SarvamSTTService(settings=settings, client=http_client)
        app = create_app(settings_override=settings)
        app.dependency_overrides[get_stt_service] = lambda: service

        api_transport = ASGITransport(app=app)
        async with AsyncClient(transport=api_transport, base_url="http://test") as client:
            response = await client.post(
                "/api/transcribe",
                files={"file": ("clip.webm", b"\x1a\x45\xdf\xa3" + b"0" * 50, "audio/webm")},
                data={"language_code": "unknown", "mode": "codemix"},
            )

    assert response.status_code == 504
    assert response.json()["error"]["code"] == "UPSTREAM_TIMEOUT"


@pytest.mark.asyncio
async def test_repeated_recording_sessions_succeed_independently() -> None:
    mock = MockSTTService()
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_stt_service] = lambda: mock
    transport = ASGITransport(app=app)

    async with AsyncClient(transport=transport, base_url="http://test") as client:
        for idx in range(3):
            res = await client.post(
                "/api/transcribe",
                files={"file": (f"session_{idx}.webm", b"audio" * (idx + 5), "audio/webm")},
                data={"language_code": "unknown", "mode": "transcribe" if idx % 2 == 0 else "codemix"},
            )
            assert res.status_code == 200
            assert res.json()["audio_size_bytes"] == 5 * (idx + 5)

    assert len(mock.calls) == 3
    ids = {call["correlation_id"] for call in mock.calls}
    assert len(ids) == 3
