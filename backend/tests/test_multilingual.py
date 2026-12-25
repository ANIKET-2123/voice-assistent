"""Automated tests for Phase 4 Multilingual Conversational Intelligence (mocked, zero credits)."""

from __future__ import annotations

import json
from collections import deque
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.main import create_app, get_llm_provider
from app.services.conversation.llm_provider import LLMResult
from app.services.language_manager import (
    detect_language_switch_request,
    is_likely_code_mixed,
    reconcile_language_detection,
    validate_tts_language_speaker,
)


def _settings(**overrides) -> Settings:
    defaults = {
        "sarvam_api_key": "test-phase4-secret",
        "llm_api_url": "https://api.sarvam.ai/v2/chat/completions",
        "llm_model": "sarvam-105b-conversations",
        "app_env": "test",
        "log_level": "WARNING",
        "database_url": "sqlite:///:memory:",
    }
    defaults.update(overrides)
    return Settings(**defaults)


class QueuedLLM:
    def __init__(self, responses: list[str]) -> None:
        self._q: deque[str] = deque(responses)
        self.calls: list[dict[str, str]] = []

    async def complete_json(
        self, *, system_prompt: str, user_prompt: str, correlation_id: str, **_kwargs
    ) -> LLMResult:
        self.calls.append({"system": system_prompt, "user": user_prompt})
        return LLMResult(content=self._q.popleft(), model="mock", request_id=correlation_id)


def _reply(**overrides: Any) -> str:
    base = {
        "answer_interpretation": "Clear response",
        "normalized_interpretation": "Participant uses public transport daily.",
        "is_relevant": True,
        "is_sufficient": True,
        "needs_clarification": False,
        "wants_to_skip": False,
        "structured_answer": "Daily",
        "suggested_follow_up": None,
        "next_action": "next_question",
        "confidence": 0.92,
        "detected_language": "en-IN",
        "is_code_mixed": False,
        "requested_language_switch": None,
    }
    base.update(overrides)
    return json.dumps(base)


@pytest.mark.asyncio
async def test_languages_endpoint_returns_all_11_verified_languages() -> None:
    app = create_app(settings_override=_settings())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/api/languages")
    assert res.status_code == 200
    langs = res.json()
    assert len(langs) == 11
    codes = {item["code"] for item in langs}
    assert codes == {
        "en-IN", "hi-IN", "kn-IN", "ta-IN", "te-IN",
        "bn-IN", "mr-IN", "ml-IN", "gu-IN", "pa-IN", "od-IN",
    }
    by_code = {item["code"]: item for item in langs}
    assert by_code["en-IN"]["survey_localized"] is True
    assert by_code["hi-IN"]["survey_localized"] is True
    assert by_code["kn-IN"]["survey_localized"] is True
    assert by_code["ta-IN"]["survey_localized"] is False


def test_explicit_language_switch_detection() -> None:
    assert detect_language_switch_request("Speak in Hindi.") == "hi-IN"
    assert detect_language_switch_request("Kannada please.") == "kn-IN"
    assert detect_language_switch_request("Can you explain that in English?") == "en-IN"
    assert detect_language_switch_request("हिन्दी में बात करें") == "hi-IN"
    assert detect_language_switch_request("ಕನ್ನಡದಲ್ಲಿ ಹೇಳಿ") == "kn-IN"
    assert detect_language_switch_request("I ride the bus every morning to work.") is None


def test_language_detection_never_auto_switches_on_low_confidence() -> None:
    res_low = reconcile_language_detection(
        preferred_language="en-IN",
        text="hmm okay",
        stt_language_code="ta-IN",
        stt_confidence=0.38,
        llm_detected_language=None,
    )
    assert res_low.detected_language == "ta-IN"
    assert res_low.confidence == pytest.approx(0.38)
    assert res_low.recommended_language == "en-IN"
    assert res_low.should_auto_switch is False

    res_high = reconcile_language_detection(
        preferred_language="en-IN",
        text="ನಾನು ಪ್ರತಿದಿನ ಬಸ್‌ನಲ್ಲಿ ಹೋಗುತ್ತೇನೆ",
        stt_language_code="kn-IN",
        stt_confidence=0.94,
    )
    assert res_high.detected_language == "kn-IN"
    assert res_high.source == "stt_metadata"
    assert res_high.should_auto_switch is False


def test_code_mixing_script_heuristic() -> None:
    assert is_likely_code_mixed("मैं daily office bus से जाता हूँ") is True
    assert is_likely_code_mixed("Bus daily late aagutte, especially office time mein.") is False  # Latin-only -> LLM catches it
    assert is_likely_code_mixed("I take the bus every morning") is False


def test_tts_language_and_speaker_compatibility() -> None:
    allowed = frozenset({"shubh_enhi_ads", "simran_en_customer", "kavya_hi_conversational"})
    ok, err = validate_tts_language_speaker(
        language_code="kn-IN", speaker_id="simran_en_customer", allowed_speaker_ids=allowed
    )
    assert ok is True and err is None

    bad_lang, err_lang = validate_tts_language_speaker(
        language_code="fr-FR", speaker_id="simran_en_customer", allowed_speaker_ids=allowed
    )
    assert bad_lang is False and "not supported" in (err_lang or "")

    bad_speaker, err_spk = validate_tts_language_speaker(
        language_code="hi-IN", speaker_id="priya", allowed_speaker_ids=allowed
    )
    assert bad_speaker is False and err_spk is not None


@pytest.mark.asyncio
async def test_language_switching_preserves_answers_and_localizes_options() -> None:
    mock_llm = QueuedLLM(
        [
            _reply(structured_answer="Daily", detected_language="en-IN"),
        ]
    )
    app = create_app(settings_override=_settings())
    app.dependency_overrides[get_llm_provider] = lambda: mock_llm

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        sid = start.json()["session_id"]
        assert start.json()["current_question"]["options"] == [
            "Daily", "Few times a week", "Occasionally", "Rarely"
        ]

        # Switch to Hindi right on Q1 to verify localized options!
        sw_hi = await client.post(
            f"/api/conversations/{sid}/language",
            json={"language_code": "hi-IN"},
        )
        assert sw_hi.status_code == 200
        hi_body = sw_hi.json()
        assert hi_body["preferred_language"] == "hi-IN"
        assert "हिन्दी" in hi_body["language_switch_message"]
        assert hi_body["current_question"]["options"] == [
            "रोज़ाना", "सप्ताह में कुछ बार", "कभी-कभी", "बहुत कम"
        ]
        assert hi_body["current_question"]["localized_fallback"] is False

        # Answer Q1
        r1 = await client.post(
            f"/api/conversations/{sid}/respond",
            json={"response_text": "रोज़ाना"},
        )
        assert r1.status_code == 200
        assert "q_frequency" in r1.json()["answers"]

        # Request Kannada verbally ("Kannada please.") -> preserves Q1 answer & moves prompt to Kannada!
        sw_kn = await client.post(
            f"/api/conversations/{sid}/respond",
            json={"response_text": "Kannada please."},
        )
        assert sw_kn.status_code == 200
        kn_body = sw_kn.json()
        assert kn_body["preferred_language"] == "kn-IN"
        assert "ಕನ್ನಡ" in kn_body["language_switch_message"]
        assert kn_body["current_question_id"] == "q_satisfaction"
        assert "q_frequency" in kn_body["answers"]
        assert len(kn_body["language_switch_history"]) == 2


@pytest.mark.asyncio
async def test_code_mixed_response_preserves_original_and_normalized_interpretation() -> None:
    mock_llm = QueuedLLM(
        [
            _reply(structured_answer="Daily"),
            _reply(structured_answer=2),
            _reply(
                answer_interpretation="Buses are frequently late during office hours.",
                normalized_interpretation="Participant reports frequent bus delays during office commute hours.",
                structured_answer=True,
                is_relevant=True,
                is_sufficient=True,
                needs_clarification=True,
                suggested_follow_up="Which route or time faces the worst delay?",
                next_action="ask_follow_up",
                detected_language="kn-IN",
                is_code_mixed=True,
            ),
        ]
    )
    app = create_app(settings_override=_settings())
    app.dependency_overrides[get_llm_provider] = lambda: mock_llm

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        sid = start.json()["session_id"]
        await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Daily"})
        await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "2"})

        raw_codemix = "Bus daily late aagutte, especially office time mein."
        res = await client.post(
            f"/api/conversations/{sid}/respond",
            json={
                "response_text": raw_codemix,
                "detected_language": "kn-IN",
                "detected_language_confidence": 0.62,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["is_code_mixed"] is True
        ans = body["answers"]["q_delays"]
        assert ans["raw_response"] == raw_codemix
        assert "office commute hours" in ans["normalized_interpretation"]
        assert ans["structured_value"] is True
        assert ans["is_code_mixed"] is True
        # Low STT confidence (0.62) must NOT auto-switch preferred session language!
        assert body["preferred_language"] == "en-IN"


@pytest.mark.asyncio
async def test_unlocalized_language_reports_fallback_honestly() -> None:
    app = create_app(settings_override=_settings())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "ta-IN"},
        )
    assert start.status_code == 201
    body = start.json()
    assert body["preferred_language"] == "ta-IN"
    assert body["language_fallback_used"] is True
    assert body["current_question"]["localized_fallback"] is True


@pytest.mark.asyncio
async def test_switch_to_unsupported_language_returns_400() -> None:
    app = create_app(settings_override=_settings())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        sid = start.json()["session_id"]
        bad = await client.post(
            f"/api/conversations/{sid}/language",
            json={"language_code": "es-ES"},
        )
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "UNSUPPORTED_LANGUAGE"
