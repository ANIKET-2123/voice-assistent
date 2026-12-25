"""Regression tests for SurveyManager.get_survey() contract across SQLite and in-memory repos."""

from __future__ import annotations

from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.database import DatabaseManager, SQLiteSessionRepository, SQLiteSurveyRepository, run_migrations
from app.main import create_app
from app.services.conversation import (
    ConversationEngine,
    ConversationError,
    ConversationState,
    InMemorySessionRepository,
    InMemorySurveyRepository,
    ResponseAnalyzer,
    SurveyError,
    SurveyManager,
    SurveyQuestion,
    build_default_public_transit_survey,
)
from app.services.conversation.conversation_state import QuestionType
from app.services.conversation.llm_provider import LLMResult


class _StubLLM:
    async def complete_json(self, **_kwargs) -> LLMResult:
        return LLMResult(content="{}", model="stub", request_id="stub-1")


def _make_settings(db_url: str) -> Settings:
    return Settings(
        sarvam_api_key="test-regression-secret",
        database_url=db_url,
        app_env="test",
        log_level="WARNING",
    )


def test_survey_manager_get_survey_in_memory_and_missing() -> None:
    default_survey = build_default_public_transit_survey()
    manager = SurveyManager(InMemorySurveyRepository([default_survey]))

    fetched = manager.get_survey("public-transit-2026")
    assert fetched.id == "public-transit-2026"
    assert len(fetched.questions) == 4

    with pytest.raises(SurveyError) as exc_info:
        manager.get_survey("does-not-exist")
    assert exc_info.value.status_code == 404
    assert exc_info.value.code == "SURVEY_NOT_FOUND"


def test_conversation_engine_start_session_with_in_memory_repo() -> None:
    survey = build_default_public_transit_survey()
    survey_repo = InMemorySurveyRepository([survey])
    session_repo = InMemorySessionRepository()
    engine = ConversationEngine(
        survey_manager=SurveyManager(survey_repo),
        session_repository=session_repo,
        response_analyzer=ResponseAnalyzer(_StubLLM()),
    )

    session, used_survey = engine.start_session(
        survey_id="public-transit-2026",
        language_code="en-IN",
    )
    assert session.state == ConversationState.LISTENING
    assert session.current_question_id == "q_frequency"
    assert session.survey_snapshot is not None
    assert used_survey.id == "public-transit-2026"

    # Inactive survey cannot start new session
    survey_repo.set_active("public-transit-2026", False)
    with pytest.raises(ConversationError) as exc_info:
        engine.start_session(survey_id="public-transit-2026", language_code="en-IN")
    assert exc_info.value.status_code == 400
    assert exc_info.value.code == "SURVEY_INACTIVE"

    # Existing session snapshot remains intact even after deactivation & update
    survey_repo.update(
        survey.model_copy(
            update={
                "questions": [
                    SurveyQuestion(id="q_new", text="New?", type=QuestionType.OPEN_ENDED)
                ]
            }
        )
    )
    recovered, rec_survey = engine.get_session_with_survey(session.session_id)
    assert recovered.current_question_id == "q_frequency"
    assert rec_survey.questions[0].id == "q_frequency"


def test_conversation_engine_start_session_with_sqlite_repo(tmp_path: Path) -> None:
    db_file = tmp_path / "engine_sqlite.db"
    mgr = DatabaseManager(f"sqlite:///{db_file.as_posix()}")
    run_migrations(mgr.engine)

    survey_repo = SQLiteSurveyRepository(mgr)
    survey_repo.create(build_default_public_transit_survey())
    session_repo = SQLiteSessionRepository(mgr)
    survey_manager = SurveyManager(survey_repo)

    fetched = survey_manager.get_survey("public-transit-2026")
    assert fetched.id == "public-transit-2026"

    with pytest.raises(SurveyError) as missing_exc:
        survey_manager.get_survey("missing-sqlite-survey")
    assert missing_exc.value.status_code == 404

    engine = ConversationEngine(
        survey_manager=survey_manager,
        session_repository=session_repo,
        response_analyzer=ResponseAnalyzer(_StubLLM()),
    )
    session, used = engine.start_session(
        survey_id="public-transit-2026",
        language_code="hi-IN",
    )
    assert session.state == ConversationState.LISTENING
    assert session.current_question_id == "q_frequency"
    assert session.language_code == "hi-IN"
    assert used.id == "public-transit-2026"

    # Resume works from SQLite
    resumed, _ = engine.resume_session(session.session_id)
    assert resumed.session_id == session.session_id
    assert resumed.current_question_id == "q_frequency"
    mgr.dispose()


@pytest.mark.asyncio
async def test_api_conversations_start_and_analytics_operational(tmp_path: Path) -> None:
    db_url = f"sqlite:///{(tmp_path / 'api_reg.db').as_posix()}"
    app = create_app(settings_override=_make_settings(db_url))

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        surveys = await client.get("/api/surveys")
        assert surveys.status_code == 200
        assert any(s["id"] == "public-transit-2026" for s in surveys.json())

        start = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        assert start.status_code in (200, 201)
        body = start.json()
        assert body["state"] == "LISTENING"
        assert body["current_question_id"] == "q_frequency"
        assert body["current_question"]["text"].startswith("How often do you use")

        # Missing survey returns structured 404
        missing = await client.post(
            "/api/conversations/start",
            json={"survey_id": "nonexistent-survey", "language_code": "en-IN"},
        )
        assert missing.status_code == 404
        assert missing.json()["error"]["code"] == "SURVEY_NOT_FOUND"

        # Analytics still operational and counts the new session
        ov = await client.get("/api/analytics/overview?preset=all")
        assert ov.status_code == 200
        assert ov.json()["total_sessions"] == 1
        assert ov.json()["incomplete_sessions"] == 1
    app.state.db_manager.dispose()
