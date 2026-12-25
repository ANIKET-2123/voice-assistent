"""Sarvam AI Saaras v4 Speech-to-Text REST API client.

Official endpoint: POST https://api.sarvam.ai/speech-to-text
Auth header: api-subscription-key: <SARVAM_API_KEY>
Multipart fields:
  - file: binary audio payload (WAV, MP3, WebM, OGG, OPUS, M4A/MP4, FLAC, AAC, AIFF, AMR, WMA, PCM)
  - model: saaras:v4
  - mode: transcribe | codemix (Phase 1 intentionally excludes automatic translation)
  - language_code: BCP-47 code (e.g. hi-IN, en-IN, kn-IN, od-IN) or "unknown" for auto-detection
"""

from __future__ import annotations

import logging
from typing import Optional

import httpx

from app.config import Settings
from app.services import STTResult

logger = logging.getLogger("voicesathi.sarvam_stt")


class SarvamSTTError(Exception):
    """Structured domain exception raised for Sarvam STT integration failures."""

    def __init__(
        self,
        *,
        status_code: int,
        code: str,
        message: str,
        request_id: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.request_id = request_id


def _extract_upstream_error(response: httpx.Response) -> tuple[str, Optional[str]]:
    """Safely extract error message and request_id from a Sarvam error response."""
    upstream_request_id: Optional[str] = (
        response.headers.get("x-request-id") or response.headers.get("request-id")
    )
    message = f"Sarvam API returned HTTP {response.status_code}."
    try:
        payload = response.json()
    except ValueError:
        return message, upstream_request_id

    if isinstance(payload, dict):
        upstream_request_id = upstream_request_id or (
            str(payload["request_id"]) if payload.get("request_id") else None
        )
        error_obj = payload.get("error")
        if isinstance(error_obj, dict) and error_obj.get("message"):
            message = str(error_obj["message"])
        elif isinstance(error_obj, str) and error_obj.strip():
            message = error_obj.strip()
        elif payload.get("message"):
            message = str(payload["message"])
        elif payload.get("detail"):
            detail = payload["detail"]
            message = str(detail) if not isinstance(detail, (dict, list)) else "Invalid request sent to Sarvam API."
    return message, upstream_request_id


class SarvamSTTService:
    """Async client wrapper for Sarvam AI Speech-to-Text REST API."""

    def __init__(
        self,
        settings: Settings,
        client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self._settings = settings
        self._external_client = client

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
        """Send an audio clip to Sarvam Saaras v4 and return the normalized result."""
        if not self._settings.is_sarvam_configured:
            logger.error(
                "STT request rejected: Sarvam API key is not configured",
                extra={"correlation_id": correlation_id},
            )
            raise SarvamSTTError(
                status_code=503,
                code="SERVICE_NOT_CONFIGURED",
                message=(
                    "Sarvam API key is not configured on the backend. "
                    "Set SARVAM_API_KEY in backend/.env and restart the server."
                ),
                request_id=correlation_id,
            )

        headers = {
            "api-subscription-key": self._settings.sarvam_api_key,
        }

        # Normalize multipart form fields required by Sarvam REST STT
        form_data: dict[str, str] = {
            "model": self._settings.sarvam_stt_model,
            "mode": mode,
            "language_code": language_code,
        }
        # Raw PCM requires explicit input_audio_codec per Sarvam documentation
        if content_type in {"audio/pcm", "audio/l16"}:
            form_data["input_audio_codec"] = "pcm_s16le"

        files = {
            "file": (filename, audio_bytes, content_type),
        }

        timeout = httpx.Timeout(
            connect=min(10.0, self._settings.sarvam_timeout_seconds),
            read=self._settings.sarvam_timeout_seconds,
            write=min(15.0, self._settings.sarvam_timeout_seconds),
            pool=5.0,
        )

        logger.info(
            "Dispatching STT request to Sarvam correlation_id=%s model=%s mode=%s lang=%s mime=%s bytes=%d",
            correlation_id,
            self._settings.sarvam_stt_model,
            mode,
            language_code,
            content_type,
            len(audio_bytes),
        )

        try:
            if self._external_client is not None:
                response = await self._external_client.post(
                    self._settings.sarvam_stt_url,
                    headers=headers,
                    data=form_data,
                    files=files,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.post(
                        self._settings.sarvam_stt_url,
                        headers=headers,
                        data=form_data,
                        files=files,
                    )
        except httpx.TimeoutException as exc:
            logger.warning(
                "Sarvam STT request timed out correlation_id=%s timeout=%.1fs",
                correlation_id,
                self._settings.sarvam_timeout_seconds,
            )
            raise SarvamSTTError(
                status_code=504,
                code="UPSTREAM_TIMEOUT",
                message="The Sarvam speech recognition request timed out. Please try again with a shorter clip.",
                request_id=correlation_id,
            ) from exc
        except httpx.RequestError as exc:
            logger.error(
                "Sarvam STT connection error correlation_id=%s error_type=%s",
                correlation_id,
                type(exc).__name__,
            )
            raise SarvamSTTError(
                status_code=502,
                code="UPSTREAM_CONNECTION_ERROR",
                message="Unable to reach the Sarvam speech recognition service. Check network connectivity and try again.",
                request_id=correlation_id,
            ) from exc

        if response.status_code >= 400:
            upstream_msg, upstream_req_id = _extract_upstream_error(response)
            effective_req_id = upstream_req_id or correlation_id
            logger.warning(
                "Sarvam STT returned error status=%d correlation_id=%s upstream_request_id=%s detail=%s",
                response.status_code,
                correlation_id,
                upstream_req_id,
                upstream_msg[:240],
            )

            if response.status_code in (401, 403):
                raise SarvamSTTError(
                    status_code=502,
                    code="UPSTREAM_AUTH_ERROR",
                    message="Sarvam API rejected the server credentials. Verify SARVAM_API_KEY in backend/.env.",
                    request_id=effective_req_id,
                )
            if response.status_code == 429:
                raise SarvamSTTError(
                    status_code=429,
                    code="RATE_LIMITED",
                    message="Sarvam API rate limit reached. Please wait a moment and try again.",
                    request_id=effective_req_id,
                )
            if response.status_code in (400, 413, 415, 422):
                raise SarvamSTTError(
                    status_code=response.status_code,
                    code="INVALID_AUDIO_REQUEST",
                    message=upstream_msg,
                    request_id=effective_req_id,
                )
            raise SarvamSTTError(
                status_code=502,
                code="UPSTREAM_ERROR",
                message="Sarvam speech recognition service encountered an error. Please try again.",
                request_id=effective_req_id,
            )

        try:
            payload = response.json()
        except ValueError as exc:
            logger.error(
                "Sarvam STT returned invalid JSON correlation_id=%s",
                correlation_id,
            )
            raise SarvamSTTError(
                status_code=502,
                code="INVALID_UPSTREAM_RESPONSE",
                message="Received an invalid response from Sarvam speech recognition service.",
                request_id=correlation_id,
            ) from exc

        if not isinstance(payload, dict) or "transcript" not in payload:
            logger.error(
                "Sarvam STT response missing transcript field correlation_id=%s",
                correlation_id,
            )
            raise SarvamSTTError(
                status_code=502,
                code="INVALID_UPSTREAM_RESPONSE",
                message="Sarvam response did not contain a transcription result.",
                request_id=str(payload.get("request_id") or correlation_id)
                if isinstance(payload, dict)
                else correlation_id,
            )

        sarvam_request_id = str(
            payload.get("request_id")
            or response.headers.get("x-request-id")
            or correlation_id
        )
        transcript = str(payload.get("transcript") or "")
        detected_language = (
            str(payload["language_code"]) if payload.get("language_code") else None
        )
        raw_prob = payload.get("language_probability")
        language_probability: Optional[float] = None
        if isinstance(raw_prob, (int, float)):
            language_probability = float(raw_prob)

        logger.info(
            "Sarvam STT succeeded correlation_id=%s sarvam_request_id=%s detected_lang=%s transcript_chars=%d",
            correlation_id,
            sarvam_request_id,
            detected_language,
            len(transcript),
        )

        return STTResult(
            request_id=sarvam_request_id,
            transcript=transcript,
            language_code=detected_language,
            language_probability=language_probability,
            model=self._settings.sarvam_stt_model,
            mode=mode,
        )
