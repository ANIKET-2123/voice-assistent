"""Sarvam AI Bulbul v4 Flash Text-to-Speech REST API client.

Official endpoint: POST https://api.sarvam.ai/text-to-speech
Auth header: api-subscription-key: <SARVAM_API_KEY>
JSON request fields:
  - text: input text (up to 2,500 chars for REST)
  - language_code: BCP-47 code (en-IN, hi-IN, bn-IN, ta-IN, te-IN, gu-IN, kn-IN, ml-IN, mr-IN, pa-IN, od-IN)
  - model: "bulbul:v4-flash"
  - speaker: v4-flash persona ID (e.g. "shubh_enhi_ads", "simran_en_customer", "kavya_hi_conversational")
  - output_audio_codec: "wav" | "mp3" | "flac" | "aac" | "opus"
  - speech_sample_rate: sample rate in Hz (default 22050)
  - pace: float tempo multiplier (0.6 to 1.5)
  - enable_preprocessing: bool (number/symbol normalization)

JSON response:
  - request_id: string
  - audios: list[str] (base64-encoded audio)
"""

from __future__ import annotations

import base64
import binascii
import logging
from typing import Optional

import httpx

from app.config import ALLOWED_TTS_AUDIO_CODECS, Settings
from app.services import TTSResult

logger = logging.getLogger("voicesathi.sarvam_tts")


class SarvamTTSError(Exception):
    """Structured domain exception raised for Sarvam TTS integration failures."""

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
    message = f"Sarvam TTS API returned HTTP {response.status_code}."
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
            message = (
                str(detail)
                if not isinstance(detail, (dict, list))
                else "Invalid request sent to Sarvam TTS API."
            )
    return message, upstream_request_id


class SarvamTTSService:
    """Async client wrapper for Sarvam AI Bulbul v4 Flash Text-to-Speech REST API."""

    def __init__(
        self,
        settings: Settings,
        client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self._settings = settings
        self._external_client = client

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
        """Convert text to speech via Sarvam Bulbul v4 Flash and return decoded + base64 audio."""
        if not self._settings.is_sarvam_configured:
            logger.error(
                "TTS request rejected: Sarvam API key is not configured correlation_id=%s",
                correlation_id,
            )
            raise SarvamTTSError(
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
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

        payload = {
            "text": text,
            "language_code": language_code,
            "model": self._settings.sarvam_tts_model,
            "speaker": speaker,
            "output_audio_codec": output_format,
            "speech_sample_rate": self._settings.tts_sample_rate,
            "pace": pace,
            "enable_preprocessing": True,
        }

        timeout = httpx.Timeout(
            connect=min(10.0, self._settings.sarvam_timeout_seconds),
            read=self._settings.sarvam_timeout_seconds,
            write=min(15.0, self._settings.sarvam_timeout_seconds),
            pool=5.0,
        )

        # Log metadata only — never log credentials or full sensitive survey text
        logger.info(
            "Dispatching TTS request to Sarvam correlation_id=%s model=%s lang=%s speaker=%s codec=%s pace=%.2f chars=%d",
            correlation_id,
            self._settings.sarvam_tts_model,
            language_code,
            speaker,
            output_format,
            pace,
            len(text),
        )

        try:
            if self._external_client is not None:
                response = await self._external_client.post(
                    self._settings.sarvam_tts_url,
                    headers=headers,
                    json=payload,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.post(
                        self._settings.sarvam_tts_url,
                        headers=headers,
                        json=payload,
                    )
        except httpx.TimeoutException as exc:
            logger.warning(
                "Sarvam TTS request timed out correlation_id=%s timeout=%.1fs",
                correlation_id,
                self._settings.sarvam_timeout_seconds,
            )
            raise SarvamTTSError(
                status_code=504,
                code="UPSTREAM_TIMEOUT",
                message="The Sarvam voice generation request timed out. Please try again with shorter text.",
                request_id=correlation_id,
            ) from exc
        except httpx.RequestError as exc:
            logger.error(
                "Sarvam TTS connection error correlation_id=%s error_type=%s",
                correlation_id,
                type(exc).__name__,
            )
            raise SarvamTTSError(
                status_code=502,
                code="UPSTREAM_CONNECTION_ERROR",
                message="Unable to reach the Sarvam voice generation service. Check network connectivity and try again.",
                request_id=correlation_id,
            ) from exc

        if response.status_code >= 400:
            upstream_msg, upstream_req_id = _extract_upstream_error(response)
            effective_req_id = upstream_req_id or correlation_id
            logger.warning(
                "Sarvam TTS returned error status=%d correlation_id=%s upstream_request_id=%s",
                response.status_code,
                correlation_id,
                upstream_req_id,
            )

            if response.status_code in (401, 403):
                raise SarvamTTSError(
                    status_code=502,
                    code="UPSTREAM_AUTH_ERROR",
                    message="Sarvam API rejected the server credentials. Verify SARVAM_API_KEY in backend/.env.",
                    request_id=effective_req_id,
                )
            if response.status_code == 429:
                raise SarvamTTSError(
                    status_code=429,
                    code="RATE_LIMITED",
                    message="Sarvam API rate limit reached. Please wait a moment and try again.",
                    request_id=effective_req_id,
                )
            if response.status_code in (400, 413, 422):
                raise SarvamTTSError(
                    status_code=response.status_code,
                    code="INVALID_TTS_REQUEST",
                    message=upstream_msg,
                    request_id=effective_req_id,
                )
            raise SarvamTTSError(
                status_code=502,
                code="UPSTREAM_ERROR",
                message="Sarvam voice generation service encountered an error. Please try again.",
                request_id=effective_req_id,
            )

        try:
            body = response.json()
        except ValueError as exc:
            logger.error("Sarvam TTS returned invalid JSON correlation_id=%s", correlation_id)
            raise SarvamTTSError(
                status_code=502,
                code="INVALID_UPSTREAM_RESPONSE",
                message="Received an invalid response from Sarvam voice generation service.",
                request_id=correlation_id,
            ) from exc

        audios = body.get("audios") if isinstance(body, dict) else None
        if not isinstance(audios, list) or not audios or not isinstance(audios[0], str):
            logger.error(
                "Sarvam TTS response missing audios array correlation_id=%s",
                correlation_id,
            )
            raise SarvamTTSError(
                status_code=502,
                code="INVALID_UPSTREAM_RESPONSE",
                message="Sarvam TTS response did not contain generated audio.",
                request_id=str(body.get("request_id") or correlation_id)
                if isinstance(body, dict)
                else correlation_id,
            )

        # Decode strictly in memory to verify valid base64 and report exact byte size (never stored to disk)
        raw_audio_b64 = audios[0].strip()
        try:
            audio_bytes = base64.b64decode(raw_audio_b64, validate=True)
        except (binascii.Error, ValueError) as exc:
            logger.error("Sarvam TTS returned malformed base64 audio correlation_id=%s", correlation_id)
            raise SarvamTTSError(
                status_code=502,
                code="INVALID_UPSTREAM_RESPONSE",
                message="Sarvam TTS returned corrupted audio data.",
                request_id=str(body.get("request_id") or correlation_id),
            ) from exc

        if len(audio_bytes) == 0:
            raise SarvamTTSError(
                status_code=502,
                code="INVALID_UPSTREAM_RESPONSE",
                message="Sarvam TTS returned an empty audio clip.",
                request_id=str(body.get("request_id") or correlation_id),
            )

        sarvam_request_id = str(
            body.get("request_id")
            or response.headers.get("x-request-id")
            or correlation_id
        )
        mime_type = ALLOWED_TTS_AUDIO_CODECS.get(output_format, "audio/wav")

        logger.info(
            "Sarvam TTS succeeded correlation_id=%s sarvam_request_id=%s audio_bytes=%d codec=%s",
            correlation_id,
            sarvam_request_id,
            len(audio_bytes),
            output_format,
        )

        return TTSResult(
            request_id=sarvam_request_id,
            audio_bytes=audio_bytes,
            audio_base64=raw_audio_b64,
            audio_format=output_format,
            mime_type=mime_type,
            sample_rate=self._settings.tts_sample_rate,
            model=self._settings.sarvam_tts_model,
            speaker=speaker,
            language_code=language_code,
            pace=pace,
        )
