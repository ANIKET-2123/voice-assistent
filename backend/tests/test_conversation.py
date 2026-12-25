"""Automated tests for Phase 3 AI Survey Conversation Engine (mocked LLM, zero credits)."""

from __future__ import annotations

import json
from collections import deque
from typing import Any

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.main import create_app, get_llm_provider
from app.services.conversation.llm_provider import (
    LLMProviderError,
    LLMResult,
    SarvamLLMProvider,
)


def _make_settings(**overrides) -> Settings:
    defaults = {
        "sarvam_api_key": "test-phase3-key-secret",
        "llm_api_url": "https://api.sarvam.ai/v2/chat/completions",
        "llm_model": "sarvam-105b-conversations",
        "llm_timeout_seconds": 5.0,
        "app_env": "test",
        "log_level": "WARNING",
        "database_url": "sqlite:///:memory:",
    }
    defaults.update(overrides)
    return Settings(**defaults)


def _json_reply(**overrides: Any) -> str:
    payload = {
        "answer_interpretation": "Participant answered clearly.",
        "is_relevant": True,
        "is_sufficient": True,
        "needs_clarification": False,
        "wants_to_skip": False,
        "structured_answer": "Daily",
        "suggested_follow_up": None,
        "next_action": "next_question",
        "confidence": 0.94,
    }
    payload.update(overrides)
    return json.dumps(payload)


class QueuedMockLLM:
    """Deterministic mock LLMProvider returning queued JSON responses or raising errors."""

    def __init__(self, responses: list[Any]) -> None:
        self._queue: deque[Any] = deque(responses)
        self.calls: list[dict[str, str]] = []

    async def complete_json(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        correlation_id: str,
        temperature: float = 0.2,
        max_tokens: int = 700,
    ) -> LLMResult:
        self.calls.append(
            {
                "system_prompt": system_prompt,
                "user_prompt": user_prompt,
                "correlation_id": correlation_id,
            }
        )
        if not self._queue:
            raise AssertionError("QueuedMockLLM ran out of responses.")
        item = self._queue.popleft()
        if isinstance(item, Exception):
            raise item
        return LLMResult(content=str(item), model="mock-llm", request_id=f"mock-{len(self.calls)}")


@pytest.mark.asyncio
async def test_health_exposes_phase_3_llm_metadata_without_key() -> None:
    settings = _make_settings()
    app = create_app(settings_override=settings)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["phase"] == 6
    assert body["llm_configured"] is True
    assert body["llm_model"] == "sarvam-105b-conversations"
    assert settings.sarvam_api_key not in res.text


@pytest.mark.asyncio
async def test_survey_list_create_and_retrieve() -> None:
    app = create_app(settings_override=_make_settings())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        listing = await client.get("/api/surveys")
        assert listing.status_code == 200
        surveys = listing.json()
        assert any(s["id"] == "public-transit-2026" for s in surveys)

        detail = await client.get("/api/surveys/public-transit-2026")
        assert detail.status_code == 200
        assert len(detail.json()["questions"]) == 4

        created = await client.post(
            "/api/surveys",
            json={
                "id": "campus-food-2026",
                "title": "Campus Dining Survey",
                "description": "Quick feedback on cafeteria quality.",
                "supported_languages": ["en-IN", "hi-IN"],
                "questions": [
                    {"id": "q1", "text": "Rate the food 1-5.", "type": "rating", "required": True},
                    {"id": "q2", "text": "Any suggestions?", "type": "open_ended", "required": False},
                ],
            },
        )
        assert created.status_code == 201
        assert created.json()["id"] == "campus-food-2026"

        fetched = await client.get("/api/surveys/campus-food-2026")
        assert fetched.status_code == 200
        assert fetched.json()["title"] == "Campus Dining Survey"

        missing = await client.get("/api/surveys/does-not-exist")
        assert missing.status_code == 404
        assert missing.json()["error"]["code"] == "SURVEY_NOT_FOUND"


@pytest.mark.asyncio
async def test_full_conversation_flow_with_followup_and_completion() -> None:
    mock_llm = QueuedMockLLM(
        [
            # Q1: multiple_choice sufficient -> next_question
            _json_reply(
                answer_interpretation="Uses public transport daily.",
                structured_answer="Daily",
                next_action="next_question",
            ),
            # Q2: rating=2 triggers contextual follow-up (max_follow_ups=1)
            _json_reply(
                answer_interpretation="Rated 2 out of 5 due to dissatisfaction.",
                is_relevant=True,
                is_sufficient=True,
                needs_clarification=True,
                structured_answer=2,
                suggested_follow_up="Sorry to hear that. What caused the low rating?",
                next_action="ask_follow_up",
            ),
            # Follow-up answer to Q2 -> moves to Q3
            _json_reply(
                answer_interpretation="Buses are often late in the morning.",
                structured_answer=2,
                next_action="next_question",
            ),
            # Q3: yes_no sufficient -> next_question
            _json_reply(
                answer_interpretation="Confirmed frequent delays.",
                structured_answer=True,
                next_action="next_question",
            ),
            # Q4 (optional open_ended) -> complete_survey
            _json_reply(
                answer_interpretation="Requests real-time bus tracking app.",
                structured_answer="Real-time bus tracking",
                next_action="complete_survey",
            ),
        ]
    )
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_llm_provider] = lambda: mock_llm

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        assert start.status_code == 201
        s = start.json()
        sid = s["session_id"]
        assert s["state"] == "LISTENING"
        assert s["current_question_id"] == "q_frequency"
        assert "VoiceSathi" in s["assistant_message"]

        # Q1
        r1 = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "I take the bus every day"})
        assert r1.status_code == 200
        assert r1.json()["current_question_id"] == "q_satisfaction"
        assert r1.json()["answers"]["q_frequency"]["structured_value"] == "Daily"

        # Q2 triggers follow-up
        r2 = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "2"})
        assert r2.status_code == 200
        assert r2.json()["current_question_id"] == "q_satisfaction"
        assert r2.json()["follow_up_count"] == 1
        assert r2.json()["next_action"] == "ask_follow_up"

        # Q2 follow-up answer advances to Q3
        r2b = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Morning buses are late"})
        assert r2b.status_code == 200
        assert r2b.json()["current_question_id"] == "q_delays"

        # Q3 advances to Q4
        r3 = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Yes, almost every morning"})
        assert r3.status_code == 200
        assert r3.json()["current_question_id"] == "q_improvement"

        # Q4 completes survey
        r4 = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Add real-time bus tracking"})
        assert r4.status_code == 200
        final = r4.json()
        assert final["state"] == "COMPLETED"
        assert final["is_complete"] is True
        assert final["progress"]["percent"] == 100
        assert len(final["answers"]) == 4

        # Responding again after completion returns 409
        after = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Extra"})
        assert after.status_code == 409
        assert after.json()["error"]["code"] == "SESSION_COMPLETED"


@pytest.mark.asyncio
async def test_max_follow_ups_and_duplicate_clarification_guardrail() -> None:
    mock_llm = QueuedMockLLM(
        [
            # First turn: vague/irrelevant -> clarification #1 (allowed, max_follow_ups=1)
            _json_reply(
                is_relevant=False,
                is_sufficient=False,
                needs_clarification=True,
                structured_answer=None,
                suggested_follow_up="Could you choose Daily, Few times a week, Occasionally, or Rarely?",
                next_action="ask_clarification",
            ),
            # Second turn: LLM STILL asks for clarification, but cap (1) is reached -> forced advance!
            _json_reply(
                is_relevant=False,
                is_sufficient=False,
                needs_clarification=True,
                structured_answer=None,
                suggested_follow_up="Could you choose Daily, Few times a week, Occasionally, or Rarely?",
                next_action="ask_clarification",
            ),
        ]
    )
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_llm_provider] = lambda: mock_llm

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        sid = start.json()["session_id"]

        t1 = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "I like apples"})
        assert t1.status_code == 200
        assert t1.json()["current_question_id"] == "q_frequency"
        assert t1.json()["follow_up_count"] == 1

        t2 = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Still not sure"})
        assert t2.status_code == 200
        assert t2.json()["current_question_id"] == "q_satisfaction"
        assert t2.json()["follow_up_count"] == 0


@pytest.mark.asyncio
async def test_repeat_skip_rules_and_invalid_session() -> None:
    mock_llm = QueuedMockLLM(
        [
            _json_reply(structured_answer="Daily"),
            _json_reply(structured_answer=4),
            _json_reply(structured_answer=False),
        ]
    )
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_llm_provider] = lambda: mock_llm

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        missing = await client.get("/api/conversations/conv-missing")
        assert missing.status_code == 404
        assert missing.json()["error"]["code"] == "SESSION_NOT_FOUND"

        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "hi-IN"},
        )
        sid = start.json()["session_id"]

        # Repeat keeps same question & does not advance
        rep = await client.post(f"/api/conversations/{sid}/repeat")
        assert rep.status_code == 200
        assert rep.json()["current_question_id"] == "q_frequency"

        # Skipping required question -> 400
        bad_skip = await client.post(f"/api/conversations/{sid}/skip")
        assert bad_skip.status_code == 400
        assert bad_skip.json()["error"]["code"] == "SKIP_NOT_ALLOWED"

        # Premature completion before required questions -> 400
        early_done = await client.post(f"/api/conversations/{sid}/complete")
        assert early_done.status_code == 400
        assert early_done.json()["error"]["code"] == "REQUIRED_QUESTIONS_INCOMPLETE"

        # Answer required Q1, Q2, Q3
        await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "रोज़ाना"})
        await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "4"})
        await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "नहीं"})

        # Skip optional Q4 -> completes cleanly!
        skipped = await client.post(f"/api/conversations/{sid}/skip")
        assert skipped.status_code == 200
        assert skipped.json()["is_complete"] is True
        assert skipped.json()["answers"]["q_improvement"]["skipped"] is True


@pytest.mark.asyncio
async def test_silence_empty_response_handled_without_calling_llm() -> None:
    mock_llm = QueuedMockLLM([])
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_llm_provider] = lambda: mock_llm

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        sid = start.json()["session_id"]

        res = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "   "})
        assert res.status_code == 200
        assert res.json()["next_action"] == "ask_clarification"
        assert res.json()["follow_up_count"] == 1
        assert len(mock_llm.calls) == 0


@pytest.mark.asyncio
async def test_llm_timeout_and_malformed_output_return_structured_errors() -> None:
    mock_llm = QueuedMockLLM(
        [
            LLMProviderError(status_code=504, code="LLM_TIMEOUT", message="Timed out"),
            "this is definitely not json",
        ]
    )
    app = create_app(settings_override=_make_settings())
    app.dependency_overrides[get_llm_provider] = lambda: mock_llm

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        sid = start.json()["session_id"]

        timeout_res = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Daily"})
        assert timeout_res.status_code == 504
        assert timeout_res.json()["error"]["code"] == "LLM_TIMEOUT"

        malformed_res = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Daily"})
        assert malformed_res.status_code == 502
        assert malformed_res.json()["error"]["code"] == "MALFORMED_LLM_OUTPUT"

        # Session stays recoverable in LISTENING after transient errors
        session_check = await client.get(f"/api/conversations/{sid}")
        assert session_check.status_code == 200
        assert session_check.json()["state"] == "LISTENING"


@pytest.mark.asyncio
async def test_sarvam_llm_provider_sends_v2_request_and_hides_key() -> None:
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["key"] = request.headers.get("api-subscription-key")
        captured["body"] = json.loads(request.read().decode("utf-8"))
        return httpx.Response(
            status_code=200,
            json={
                "id": "chat-req-2026",
                "model": "sarvam-105b-conversations",
                "choices": [{"message": {"role": "assistant", "content": _json_reply()}}],
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = SarvamLLMProvider(settings=_make_settings(), client=client)
        result = await provider.complete_json(
            system_prompt="System rules",
            user_prompt="Analyze response",
            correlation_id="vs-llm-1",
        )

    assert captured["url"] == "https://api.sarvam.ai/v2/chat/completions"
    assert captured["key"] == "test-phase3-key-secret"
    assert captured["body"]["model"] == "sarvam-105b-conversations"
    assert result.request_id == "chat-req-2026"
    assert json.loads(result.content)["structured_answer"] == "Daily"


@pytest.mark.asyncio
async def test_sarvam_llm_provider_missing_key_raises_503() -> None:
    provider = SarvamLLMProvider(settings=_make_settings(sarvam_api_key="", llm_api_key=""))
    with pytest.raises(LLMProviderError) as exc_info:
        await provider.complete_json(
            system_prompt="sys", user_prompt="usr", correlation_id="vs-llm-missing"
        )
    assert exc_info.value.status_code == 503
    assert exc_info.value.code == "LLM_NOT_CONFIGURED"
