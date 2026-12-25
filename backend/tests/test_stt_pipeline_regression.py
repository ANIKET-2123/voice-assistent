"""Regression tests for STT pipeline finalization, empty transcript handling, and diagnostics."""

from __future__ import annotations

import asyncio
import logging

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app, get_settings, get_stt_service
from app.services import STTResult
from app.services.sarvam_stt import SarvamSTTError, SarvamSTTService


def _test_settings(
    api_key: str = "secret-test-key-do-not-log",
    database_url: str | None = None,
) -> Settings:
    kwargs: dict = {
        "sarvam_api_key": api_key,
        "sarvam_stt_url": "https://api.sarvam.ai/speech-to-text",
        "sarvam_stt_model": "saaras:v4",
        "sarvam_timeout_seconds": 10.0,
        "max_audio_size_bytes": 5 * 1024 * 1024,
        "max_recording_seconds": 29,
    }
    if database_url is not None:
        kwargs["database_url"] = database_url
    return Settings(**kwargs)


def _client_with_stt(stt_service: object, tmp_path) -> TestClient:
    cfg = _test_settings(database_url=f"sqlite:///{(tmp_path / 'stt_reg.db').as_posix()}")
    app = create_app(settings_override=cfg)
    app.dependency_overrides[get_settings] = lambda: cfg
    app.dependency_overrides[get_stt_service] = lambda: stt_service
    return TestClient(app)


@pytest.mark.asyncio
async def test_stt_empty_transcript_returned_cleanly_without_fabrication(tmp_path) -> None:
    """Provider returning empty transcript must surface transcript='' instead of fabricated text."""

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=200,
            json={
                "request_id": "sarvam-empty-001",
                "transcript": "",
                "language_code": "en-IN",
                "language_probability": 0.0,
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        service = SarvamSTTService(settings=_test_settings(), client=http_client)
        result = await service.transcribe(
            audio_bytes=b"\x1a\x45\xdf\xa3" + b"\x00" * 512,
            filename="first-answer.webm",
            content_type="audio/webm",
            language_code="en-IN",
            mode="codemix",
            correlation_id="vs-empty-1",
        )

    assert result.transcript == ""
    assert result.request_id == "sarvam-empty-001"
    assert result.language_code == "en-IN"


def test_api_transcribe_waits_for_delayed_stt_response(tmp_path) -> None:
    """API must await delayed STT completion before returning a transcription."""

    class DelayedSTT:
        async def transcribe(self, **kwargs) -> STTResult:
            await asyncio.sleep(0.15)
            return STTResult(
                transcript="The bus is clean and punctual today.",
                language_code="en-IN",
                language_probability=0.97,
                request_id="sarvam-delay-001",
                model="saaras:v4",
                mode=kwargs["mode"],
            )

    client = _client_with_stt(DelayedSTT(), tmp_path)
    resp = client.post(
        "/api/transcribe",
        files={"file": ("answer.webm", b"\x1a\x45\xdf\xa3" + b"\x11" * 512, "audio/webm")},
        data={"language_code": "en-IN", "mode": "codemix"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["transcript"] == "The bus is clean and punctual today."
    assert body["request_id"] == "sarvam-delay-001"


@pytest.mark.asyncio
async def test_stt_upstream_error_logs_detail_without_leaking_credentials(caplog) -> None:
    """Upstream 4xx/5xx diagnostics include sanitized detail and never expose the API key."""
    secret_key = "sk-ultra-secret-value-999"

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=400,
            json={"error": {"message": "Audio codec header is truncated"}},
        )

    caplog.set_level(logging.WARNING, logger="voicesathi.sarvam_stt")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http_client:
        service = SarvamSTTService(settings=_test_settings(api_key=secret_key), client=http_client)
        with pytest.raises(SarvamSTTError) as exc_info:
            await service.transcribe(
                audio_bytes=b"\x1a\x45\xdf\xa3truncated",
                filename="bad.webm",
                content_type="audio/webm",
                language_code="en-IN",
                mode="codemix",
                correlation_id="vs-err-1",
            )

    assert exc_info.value.status_code in (400, 502)
    assert "Audio codec header is truncated" in caplog.text
    assert secret_key not in caplog.text
    assert secret_key not in exc_info.value.message


def test_api_transcribe_timeout_returns_504(tmp_path) -> None:
    class TimeoutSTT:
        async def transcribe(self, **kwargs) -> STTResult:
            raise SarvamSTTError(
                status_code=504,
                code="UPSTREAM_TIMEOUT",
                message="Speech recognition timed out. Please try again.",
                request_id=kwargs["correlation_id"],
            )

    client = _client_with_stt(TimeoutSTT(), tmp_path)
    resp = client.post(
        "/api/transcribe",
        files={"file": ("slow.webm", b"\x1a\x45\xdf\xa3" + b"\x22" * 512, "audio/webm")},
        data={"language_code": "hi-IN", "mode": "codemix"},
    )
    assert resp.status_code == 504
    body = resp.json()
    assert body["error"]["code"] == "UPSTREAM_TIMEOUT"
    assert body["error"]["request_id"]


def test_api_transcribe_rapid_sequential_uploads_remain_isolated(tmp_path) -> None:
    calls: list[int] = []

    class SequentialSTT:
        async def transcribe(self, **kwargs) -> STTResult:
            idx = len(calls) + 1
            calls.append(len(kwargs["audio_bytes"]))
            return STTResult(
                transcript=f"Response number {idx}",
                language_code="en-IN",
                language_probability=0.95,
                request_id=f"sarvam-seq-{idx}",
                model="saaras:v4",
                mode=kwargs["mode"],
            )

    client = _client_with_stt(SequentialSTT(), tmp_path)
    r1 = client.post(
        "/api/transcribe",
        files={"file": ("first.webm", b"\x1a\x45\xdf\xa3" + b"\x01" * 400, "audio/webm")},
        data={"language_code": "en-IN", "mode": "codemix"},
    )
    r2 = client.post(
        "/api/transcribe",
        files={"file": ("second.webm", b"\x1a\x45\xdf\xa3" + b"\x02" * 800, "audio/webm")},
        data={"language_code": "en-IN", "mode": "codemix"},
    )
    assert r1.status_code == 200 and r2.status_code == 200
    assert r1.json()["transcript"] == "Response number 1"
    assert r2.json()["transcript"] == "Response number 2"
    assert r1.json()["request_id"] != r2.json()["request_id"]
    assert calls == [404, 804]


def test_api_transcribe_rejects_empty_and_unsupported_mime(tmp_path) -> None:
    class NeverCalledSTT:
        async def transcribe(self, **_kwargs) -> STTResult:
            raise AssertionError("STT provider should not be called for invalid uploads")

    client = _client_with_stt(NeverCalledSTT(), tmp_path)

    empty_resp = client.post(
        "/api/transcribe",
        files={"file": ("empty.webm", b"", "audio/webm")},
        data={"language_code": "en-IN", "mode": "codemix"},
    )
    assert empty_resp.status_code == 400
    assert empty_resp.json()["error"]["code"] == "EMPTY_AUDIO"

    bad_mime = client.post(
        "/api/transcribe",
        files={"file": ("notes.txt", b"hello world", "text/plain")},
        data={"language_code": "en-IN", "mode": "codemix"},
    )
    assert bad_mime.status_code == 415
    assert bad_mime.json()["error"]["code"] == "UNSUPPORTED_MEDIA_TYPE"
