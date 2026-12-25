"""Interchangeable LLM provider abstraction and Sarvam Chat Completions client.

Official Sarvam Chat Completions reference (docs.sarvam.ai):
- Recommended endpoint: POST https://api.sarvam.ai/v2/chat/completions
- Auth header: `api-subscription-key: <KEY>` (or `Authorization: Bearer <KEY>`)
- Models: `sarvam-105b-conversations` (dialogue/voice agents) or `sarvam-105b` (reasoning)
- OpenAI-compatible JSON request/response shape so other compatible providers can be
  swapped in via `LLM_API_URL`, `LLM_API_KEY`, and `LLM_MODEL` environment variables.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Optional, Protocol

import httpx

from app.config import Settings

logger = logging.getLogger("voicesathi.llm")


class LLMProviderError(Exception):
    """Structured domain exception for LLM provider failures."""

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


@dataclass(frozen=True)
class LLMResult:
    """Normalized text completion result from any LLM provider."""

    content: str
    model: str
    request_id: Optional[str] = None


class LLMProvider(Protocol):
    """Protocol implemented by Sarvam, OpenAI-compatible, or mock LLM providers."""

    async def complete_json(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        correlation_id: str,
        temperature: float = 0.2,
        max_tokens: int = 700,
    ) -> LLMResult: ...


class SarvamLLMProvider:
    """OpenAI-compatible chat completions client defaulting to Sarvam V2 API."""

    def __init__(
        self,
        settings: Settings,
        client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self._settings = settings
        self._external_client = client

    def _build_headers(self, api_key: str) -> dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if "sarvam.ai" in self._settings.llm_api_url.lower():
            headers["api-subscription-key"] = api_key
        else:
            headers["Authorization"] = f"Bearer {api_key}"
        return headers

    async def complete_json(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        correlation_id: str,
        temperature: float = 0.2,
        max_tokens: int = 700,
    ) -> LLMResult:
        api_key = self._settings.effective_llm_api_key
        if not self._settings.is_llm_configured or not api_key:
            logger.error(
                "LLM request rejected: provider API key not configured correlation_id=%s",
                correlation_id,
            )
            raise LLMProviderError(
                status_code=503,
                code="LLM_NOT_CONFIGURED",
                message=(
                    "LLM API key is not configured. Set LLM_API_KEY or SARVAM_API_KEY "
                    "in backend/.env and restart the server."
                ),
                request_id=correlation_id,
            )

        payload: dict = {
            "model": self._settings.llm_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": False,
        }

        timeout = httpx.Timeout(
            connect=min(10.0, self._settings.llm_timeout_seconds),
            read=self._settings.llm_timeout_seconds,
            write=min(10.0, self._settings.llm_timeout_seconds),
            pool=5.0,
        )

        logger.info(
            "Dispatching LLM request correlation_id=%s model=%s",
            correlation_id,
            self._settings.llm_model,
        )

        try:
            if self._external_client is not None:
                response = await self._external_client.post(
                    self._settings.llm_api_url,
                    headers=self._build_headers(api_key),
                    json=payload,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.post(
                        self._settings.llm_api_url,
                        headers=self._build_headers(api_key),
                        json=payload,
                    )
        except httpx.TimeoutException as exc:
            logger.warning(
                "LLM request timed out correlation_id=%s timeout=%.1fs",
                correlation_id,
                self._settings.llm_timeout_seconds,
            )
            raise LLMProviderError(
                status_code=504,
                code="LLM_TIMEOUT",
                message="The AI interviewer timed out while analyzing your response. Please try again.",
                request_id=correlation_id,
            ) from exc
        except httpx.RequestError as exc:
            logger.error(
                "LLM connection error correlation_id=%s error_type=%s",
                correlation_id,
                type(exc).__name__,
            )
            raise LLMProviderError(
                status_code=502,
                code="LLM_CONNECTION_ERROR",
                message="Unable to reach the AI language model service. Please try again.",
                request_id=correlation_id,
            ) from exc

        req_id = response.headers.get("x-request-id") or response.headers.get("request-id") or correlation_id

        if response.status_code >= 400:
            logger.warning(
                "LLM provider returned error status=%d correlation_id=%s request_id=%s",
                response.status_code,
                correlation_id,
                req_id,
            )
            if response.status_code in (401, 403):
                raise LLMProviderError(
                    status_code=502,
                    code="LLM_AUTH_ERROR",
                    message="The LLM provider rejected the server credentials. Verify backend/.env.",
                    request_id=req_id,
                )
            if response.status_code == 429:
                raise LLMProviderError(
                    status_code=429,
                    code="LLM_RATE_LIMITED",
                    message="AI service rate limit reached. Please wait a moment and try again.",
                    request_id=req_id,
                )
            raise LLMProviderError(
                status_code=502,
                code="LLM_UPSTREAM_ERROR",
                message="The AI language model service returned an error. Please try again.",
                request_id=req_id,
            )

        try:
            body = response.json()
        except ValueError as exc:
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message="The AI provider returned an invalid JSON payload.",
                request_id=req_id,
            ) from exc

        choices = body.get("choices") if isinstance(body, dict) else None
        if not isinstance(choices, list) or not choices:
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message="The AI provider response did not include any completion choices.",
                request_id=str(body.get("id") or req_id) if isinstance(body, dict) else req_id,
            )

        message_obj = choices[0].get("message") if isinstance(choices[0], dict) else None
        content = message_obj.get("content") if isinstance(message_obj, dict) else None
        if not isinstance(content, str) or not content.strip():
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message="The AI provider returned an empty response.",
                request_id=str(body.get("id") or req_id),
            )

        return LLMResult(
            content=content,
            model=str(body.get("model") or self._settings.llm_model),
            request_id=str(body.get("id") or req_id),
        )
