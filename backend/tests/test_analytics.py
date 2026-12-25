"""Automated tests for Phase 6 Analytics Dashboard & Survey Intelligence (isolated SQLite DBs)."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.database.models import (
    ConversationSessionModel,
    LanguageSwitchModel,
    StructuredAnswerModel,
)
from app.main import create_app, get_llm_provider
from app.services.conversation import build_default_public_transit_survey
from app.services.conversation.llm_provider import LLMProviderError, LLMResult


def _settings(db_url: str, *, enable_ai: bool = False) -> Settings:
    return Settings(
        sarvam_api_key="test-phase6-secret",
        llm_api_url="https://api.sarvam.ai/v2/chat/completions",
        llm_model="sarvam-105b-conversations",
        database_url=db_url,
        enable_ai_insights=enable_ai,
        abandoned_threshold_hours=24,
        app_env="test",
        log_level="WARNING",
    )


class MockInsightsLLM:
    def __init__(self, reply: str | Exception) -> None:
        self.reply = reply
        self.calls = 0

    async def complete_json(self, **_kwargs) -> LLMResult:
        self.calls += 1
        if isinstance(self.reply, Exception):
            raise self.reply
        return LLMResult(content=self.reply, model="mock-insights", request_id=f"ins-{self.calls}")


def _seed_sample_data(app) -> None:
    """Insert deterministic sessions & answers directly into the isolated test SQLite DB."""
    db_mgr = app.state.db_manager
    survey = build_default_public_transit_survey()
    snap = survey.model_dump()
    now = datetime.now(timezone.utc)
    recent_at = (now - timedelta(hours=2)).isoformat()
    done_start = (now - timedelta(days=1, minutes=5)).isoformat()
    done_end = (now - timedelta(days=1)).isoformat()
    old_abandoned = (now - timedelta(hours=48)).isoformat()

    with db_mgr.session_scope() as db:
        # Session 1: Completed (en-IN), 300s duration
        db.add(
            ConversationSessionModel(
                id="s1",
                survey_id=survey.id,
                survey_version=1,
                survey_snapshot=snap,
                preferred_language="en-IN",
                detected_language="en-IN",
                current_question_index=3,
                current_question_id=None,
                conversation_state="COMPLETED",
                session_status="completed",
                next_action="complete_survey",
                created_at=done_start,
                last_activity_at=done_end,
                completed_at=done_end,
            )
        )
        # Session 2: Completed (hi-IN), 180s duration, switched from en-IN -> hi-IN
        s2_start = (now - timedelta(minutes=10)).isoformat()
        s2_end = (now - timedelta(minutes=7)).isoformat()
        db.add(
            ConversationSessionModel(
                id="s2",
                survey_id=survey.id,
                survey_version=1,
                survey_snapshot=snap,
                preferred_language="hi-IN",
                detected_language="hi-IN",
                is_code_mixed_last_turn=True,
                current_question_index=3,
                current_question_id=None,
                conversation_state="COMPLETED",
                session_status="completed",
                next_action="complete_survey",
                created_at=s2_start,
                last_activity_at=s2_end,
                completed_at=s2_end,
            )
        )
        # Session 3: Active incomplete (within 24h)
        db.add(
            ConversationSessionModel(
                id="s3",
                survey_id=survey.id,
                survey_version=1,
                survey_snapshot=snap,
                preferred_language="kn-IN",
                current_question_index=1,
                current_question_id="q_satisfaction",
                conversation_state="LISTENING",
                session_status="active",
                next_action="wait_for_response",
                created_at=recent_at,
                last_activity_at=recent_at,
            )
        )
        # Session 4: Abandoned (>24h inactive)
        db.add(
            ConversationSessionModel(
                id="s4",
                survey_id=survey.id,
                survey_version=1,
                survey_snapshot=snap,
                preferred_language="en-IN",
                current_question_index=0,
                current_question_id="q_frequency",
                conversation_state="LISTENING",
                session_status="active",
                next_action="wait_for_response",
                created_at=old_abandoned,
                last_activity_at=old_abandoned,
            )
        )
        db.flush()

        # Language switch on s2
        db.add(
            LanguageSwitchModel(
                session_id="s2",
                previous_language="en-IN",
                new_language="hi-IN",
                switch_source="api_switch",
                timestamp=s2_start,
            )
        )

        # Answers
        answers = [
            ("s1", "q_frequency", "multiple_choice", "Daily", "Daily", "en-IN", False, False, done_end),
            ("s1", "q_satisfaction", "rating", "4", 4, "en-IN", False, False, done_end),
            ("s1", "q_delays", "yes_no", "No", False, "en-IN", False, False, done_end),
            ("s1", "q_improvement", "open_ended", "Clean buses", "Cleanliness", "en-IN", False, False, done_end),
            ("s2", "q_frequency", "multiple_choice", "Daily", "Daily", "hi-IN", True, False, s2_end),
            ("s2", "q_satisfaction", "rating", "2", 2, "hi-IN", False, False, s2_end),
            ("s2", "q_delays", "yes_no", "Yes", True, "hi-IN", False, False, s2_end),
            ("s2", "q_improvement", "open_ended", "", "", "hi-IN", False, True, s2_end),  # Skipped!
            ("s3", "q_frequency", "multiple_choice", "Rarely", "Rarely", "kn-IN", False, False, recent_at),
        ]
        for sid, qid, qtype, raw, val, orig_lang, cm, skip, ts in answers:
            db.add(
                StructuredAnswerModel(
                    session_id=sid,
                    question_id=qid,
                    question_text=qid,
                    question_type=qtype,
                    raw_response=raw,
                    interpretation=raw,
                    normalized_interpretation=raw,
                    structured_value=val,
                    original_language=orig_lang,
                    is_code_mixed=cm,
                    confidence=0.95,
                    skipped=skip,
                    created_at=ts,
                )
            )


@pytest.mark.asyncio
async def test_empty_database_analytics_returns_zero_safe_values(tmp_path: Path) -> None:
    app = create_app(settings_override=_settings(f"sqlite:///{(tmp_path / 'empty.db').as_posix()}"))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        ov = await client.get("/api/analytics/overview?preset=30d")
        assert ov.status_code == 200
        body = ov.json()
        assert body["total_surveys"] == 1
        assert body["total_sessions"] == 0
        assert body["completion_rate_percent"] == 0.0
        assert body["avg_session_duration_seconds"] is None

        qs = await client.get("/api/analytics/surveys/public-transit-2026/questions")
        assert qs.status_code == 200
        assert len(qs.json()["questions"]) == 4
        assert qs.json()["questions"][0]["answered_count"] == 0
    app.state.db_manager.dispose()


@pytest.mark.asyncio
async def test_overview_trends_languages_and_question_distributions(tmp_path: Path) -> None:
    app = create_app(settings_override=_settings(f"sqlite:///{(tmp_path / 'metrics.db').as_posix()}"))
    _seed_sample_data(app)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        ov = (await client.get("/api/analytics/overview?preset=all")).json()
        assert ov["total_sessions"] == 4
        assert ov["completed_sessions"] == 2
        assert ov["incomplete_sessions"] == 1
        assert ov["abandoned_sessions"] == 1
        assert ov["completion_rate_percent"] == 50.0
        assert ov["total_recorded_answers"] == 9
        assert ov["non_skipped_answers"] == 8
        assert ov["code_mixed_response_count"] == 1
        assert ov["avg_session_duration_seconds"] == pytest.approx(240.0)

        trends = (await client.get("/api/analytics/trends?preset=7d")).json()
        assert len(trends["points"]) == 7
        assert sum(p["sessions_started"] for p in trends["points"]) == 4

        langs = (await client.get("/api/analytics/languages?preset=all")).json()
        assert langs["total_language_switches"] == 1
        assert langs["total_code_mixed_responses"] == 1
        pref_map = {l["code"]: l for l in langs["preferred_language_distribution"]}
        assert pref_map["hi-IN"]["native_name"] == "हिन्दी"
        assert pref_map["kn-IN"]["native_name"] == "ಕನ್ನಡ"
        assert pref_map["hi-IN"]["completion_rate_percent"] == 100.0

        qs = (await client.get("/api/analytics/surveys/public-transit-2026/questions?preset=all")).json()
        qmap = {q["question_id"]: q for q in qs["questions"]}
        assert qmap["q_satisfaction"]["distribution"]["average_rating"] == 3.0
        assert qmap["q_satisfaction"]["distribution"]["median_rating"] == 3.0
        assert qmap["q_delays"]["distribution"]["yes_count"] == 1
        assert qmap["q_delays"]["distribution"]["no_count"] == 1
        assert qmap["q_improvement"]["skipped_count"] == 1
        assert qmap["q_improvement"]["skip_rate_percent"] == 50.0

        # Paginated anonymized responses (no raw session_id exposed)
        resp_page = (
            await client.get("/api/analytics/surveys/public-transit-2026/responses?preset=all&limit=3")
        ).json()
        assert resp_page["total"] == 9
        assert len(resp_page["items"]) == 3
        assert "session_id" not in resp_page["items"][0]
        assert "session_ref" in resp_page["items"][0]
    app.state.db_manager.dispose()


@pytest.mark.asyncio
async def test_ai_insights_gating_caching_and_failure_handling(tmp_path: Path) -> None:
    db_url = f"sqlite:///{(tmp_path / 'insights.db').as_posix()}"

    # 1. Disabled by default -> zero LLM calls!
    app_off = create_app(settings_override=_settings(db_url, enable_ai=False))
    _seed_sample_data(app_off)
    mock_off = MockInsightsLLM("{}")
    app_off.dependency_overrides[get_llm_provider] = lambda: mock_off
    async with AsyncClient(transport=ASGITransport(app=app_off), base_url="http://test") as client:
        res = await client.get("/api/analytics/surveys/public-transit-2026/insights?preset=all&enable_ai=true")
        assert res.status_code == 200
        assert res.json()["status"] == "disabled"
        assert mock_off.calls == 0
    app_off.state.db_manager.dispose()

    # 2. Enabled -> calls LLM once, then serves cache!
    valid_payload = json.dumps(
        {
            "summary": "Participants highlighted bus cleanliness.",
            "common_themes": ["Cleanliness"],
            "positive_feedback": [],
            "complaints": [],
            "suggestions": ["Keep buses clean"],
            "emerging_issues": [],
            "representative_quotes": ["Clean buses"],
        }
    )
    app_on = create_app(settings_override=_settings(db_url, enable_ai=True))
    mock_on = MockInsightsLLM(valid_payload)
    app_on.dependency_overrides[get_llm_provider] = lambda: mock_on
    async with AsyncClient(transport=ASGITransport(app=app_on), base_url="http://test") as client:
        r1 = (await client.get("/api/analytics/surveys/public-transit-2026/insights?preset=all&enable_ai=true")).json()
        r2 = (await client.get("/api/analytics/surveys/public-transit-2026/insights?preset=all&enable_ai=true")).json()
        assert r1["status"] == "ok" and r1["cached"] is False
        assert r2["status"] == "ok" and r2["cached"] is True
        assert mock_on.calls == 1
    app_on.state.db_manager.dispose()

    # 3. Upstream failure returns clean structured error
    app_err = create_app(settings_override=_settings(db_url, enable_ai=True))
    mock_err = MockInsightsLLM(LLMProviderError(status_code=504, code="LLM_TIMEOUT", message="Timed out"))
    app_err.dependency_overrides[get_llm_provider] = lambda: mock_err
    async with AsyncClient(transport=ASGITransport(app=app_err), base_url="http://test") as client:
        bad = await client.get("/api/analytics/surveys/public-transit-2026/insights?preset=all&enable_ai=true")
        assert bad.status_code == 504
        assert bad.json()["error"]["code"] == "LLM_TIMEOUT"
    app_err.state.db_manager.dispose()
