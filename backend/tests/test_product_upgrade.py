"""Automated tests for Product Experience Upgrade: participant_name, CSV export, migration, and AI Survey Creator."""

from __future__ import annotations

import csv
import io
import json
from collections import deque
from pathlib import Path
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import inspect, text

from app.config import Settings
from app.database import DatabaseManager, run_migrations
from app.main import create_app, get_llm_provider, get_stt_service
from app.services import STTResult
from app.services.conversation.llm_provider import LLMProviderError, LLMResult


def _settings(db_url: str) -> Settings:
    return Settings(
        sarvam_api_key="test-upgrade-secret",
        llm_api_url="https://api.sarvam.ai/v2/chat/completions",
        llm_model="sarvam-105b-conversations",
        database_url=db_url,
        app_env="test",
        log_level="WARNING",
    )


class QueuedLLM:
    def __init__(self, responses: list[Any]) -> None:
        self._q: deque[Any] = deque(responses)

    async def complete_json(self, **_kwargs) -> LLMResult:
        item = self._q.popleft()
        if isinstance(item, Exception):
            raise item
        return LLMResult(content=str(item), model="mock-creator", request_id="mc-1")


class MockSTT:
    async def transcribe(self, **_kwargs) -> STTResult:
        return STTResult(
            request_id="stt-sc-1",
            transcript="Create a 2-question campus shuttle survey in English and Hindi.",
            language_code="en-IN",
            language_probability=0.96,
            model="saaras:v4",
            mode="codemix",
        )


def _sample_generated_draft(num_questions: int = 2, *, extra_q: bool = False) -> dict[str, Any]:
    questions = [
        {
            "question_id": "q_freq",
            "question_text": "How often do you use the campus shuttle?",
            "question_type": "multiple_choice",
            "required": True,
            "localized_question_text": {"hi-IN": "आप कैंपस शटल का उपयोग कितनी बार करते हैं?"},
            "answer_options": ["Daily", "Weekly", "Rarely"],
            "localized_options": {"hi-IN": ["रोज़ाना", "सप्ताह में", "कभी-कभी"]},
            "validation_rules": {},
            "maximum_follow_ups": 1,
        },
        {
            "question_id": "q_clean",
            "question_text": "Rate shuttle cleanliness from 1 to 5.",
            "question_type": "rating",
            "required": True,
            "localized_question_text": {"kn-IN": "ಶಟಲ್ ಸ್ವಚ್ಛತೆಗೆ 1 ರಿಂದ 5 ರೇಟಿಂಗ್ ನೀಡಿ."},
            "answer_options": [],
            "localized_options": {},
            "validation_rules": {"min": 1, "max": 5},
            "maximum_follow_ups": 1,
        },
    ]
    if extra_q:
        questions.append(
            {
                "question_id": "q_price",
                "question_text": "Are ticket prices affordable?",
                "question_type": "yes_no",
                "required": True,
                "localized_question_text": {},
                "answer_options": [],
                "localized_options": {},
                "validation_rules": {},
                "maximum_follow_ups": 1,
            }
        )
    return {
        "survey_id": "campus-shuttle-2026",
        "title": "Campus Shuttle Satisfaction",
        "localized_title": {"hi-IN": "कैंपस शटल संतुष्टि सर्वे"},
        "description": "Feedback from college students on shuttle service.",
        "localized_description": {},
        "target_audience": "College students",
        "supported_languages": ["en-IN", "hi-IN", "kn-IN"],
        "estimated_completion_time": "2 minutes",
        "welcome_message": "Welcome to the campus shuttle survey!",
        "completion_message": "Thanks for sharing your feedback!",
        "maximum_follow_ups": 1,
        "questions": questions[:num_questions] if not extra_q else questions,
    }


@pytest.mark.asyncio
async def test_migration_002_preserves_existing_sessions_and_adds_participant_name(
    tmp_path: Path,
) -> None:
    db_file = tmp_path / "legacy_p5.db"
    db_url = f"sqlite:///{db_file.as_posix()}"

    # Create a legacy pre-002 schema WITHOUT `participant_name` and seed a row
    mgr = DatabaseManager(db_url)
    with mgr.engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE schema_migrations (version VARCHAR(64) PRIMARY KEY, applied_at VARCHAR(64) NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO schema_migrations VALUES ('001_initial_phase5_schema', '2026-01-01T00:00:00+00:00')"
            )
        )
        conn.execute(
            text(
                """CREATE TABLE surveys (
                    id VARCHAR(64) PRIMARY KEY, title VARCHAR(160) NOT NULL, description TEXT NOT NULL,
                    supported_languages JSON NOT NULL, questions JSON NOT NULL, localization_data JSON NOT NULL,
                    version INTEGER NOT NULL, is_active BOOLEAN NOT NULL, created_at VARCHAR(64) NOT NULL, updated_at VARCHAR(64) NOT NULL
                )"""
            )
        )
        conn.execute(
            text(
                """CREATE TABLE conversation_sessions (
                    id VARCHAR(64) PRIMARY KEY, survey_id VARCHAR(64) NOT NULL, survey_version INTEGER NOT NULL,
                    survey_snapshot JSON NOT NULL, preferred_language VARCHAR(16) NOT NULL,
                    detected_language VARCHAR(16), detected_language_confidence FLOAT, is_code_mixed_last_turn BOOLEAN NOT NULL,
                    current_question_index INTEGER NOT NULL, current_question_id VARCHAR(64),
                    conversation_state VARCHAR(32) NOT NULL, session_status VARCHAR(32) NOT NULL,
                    next_action VARCHAR(32) NOT NULL, last_assistant_message TEXT NOT NULL,
                    last_prompt_type VARCHAR(32) NOT NULL, last_language_switch_message TEXT,
                    last_analysis JSON, follow_up_count INTEGER NOT NULL, asked_follow_ups JSON NOT NULL,
                    created_at VARCHAR(64) NOT NULL, last_activity_at VARCHAR(64) NOT NULL, completed_at VARCHAR(64)
                )"""
            )
        )
        conn.execute(
            text(
                """CREATE TABLE conversation_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id VARCHAR(64) NOT NULL, role VARCHAR(32) NOT NULL,
                    content TEXT NOT NULL, message_type VARCHAR(32) NOT NULL, language_code VARCHAR(16) NOT NULL,
                    question_id VARCHAR(64), created_at VARCHAR(64) NOT NULL
                )"""
            )
        )
        conn.execute(
            text(
                """CREATE TABLE structured_answers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id VARCHAR(64) NOT NULL, question_id VARCHAR(64) NOT NULL,
                    question_text TEXT NOT NULL, question_type VARCHAR(32) NOT NULL, raw_response TEXT NOT NULL,
                    interpretation TEXT NOT NULL, normalized_interpretation TEXT NOT NULL, structured_value JSON,
                    original_language VARCHAR(16), is_code_mixed BOOLEAN NOT NULL, confidence FLOAT NOT NULL,
                    skipped BOOLEAN NOT NULL, follow_ups_asked INTEGER NOT NULL, created_at VARCHAR(64) NOT NULL
                )"""
            )
        )
        conn.execute(
            text(
                """CREATE TABLE language_switch_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id VARCHAR(64) NOT NULL,
                    previous_language VARCHAR(16) NOT NULL, new_language VARCHAR(16) NOT NULL,
                    switch_source VARCHAR(32) NOT NULL, timestamp VARCHAR(64) NOT NULL
                )"""
            )
        )
        legacy_questions = json.dumps(
            [{"id": "q1", "text": "Old Q?", "type": "open_ended", "required": True, "options": [], "max_follow_ups": 1}]
        )
        legacy_snapshot = json.dumps(
            {
                "id": "legacy-s1",
                "title": "Legacy Survey",
                "description": "Desc",
                "supported_languages": ["en-IN"],
                "questions": json.loads(legacy_questions),
            }
        )
        conn.execute(
            text(
                """INSERT INTO surveys VALUES (
                    'legacy-s1', 'Legacy Survey', 'Desc', :langs, :questions,
                    '{}', 1, 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                )"""
            ),
            {"langs": '["en-IN"]', "questions": legacy_questions},
        )
        conn.execute(
            text(
                """INSERT INTO conversation_sessions VALUES (
                    'legacy-sess-1', 'legacy-s1', 1, :snapshot,
                    'en-IN', NULL, NULL, 0, 0, 'q1', 'LISTENING', 'active', 'wait_for_response',
                    'Old Q?', 'question', NULL, NULL, 0, '{}',
                    '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00', NULL
                )"""
            ),
            {"snapshot": legacy_snapshot},
        )

    applied = run_migrations(mgr.engine)
    assert "002_add_participant_name" in applied
    assert "003_add_survey_drafts" in applied
    cols = {c["name"] for c in inspect(mgr.engine).get_columns("conversation_sessions")}
    assert "participant_name" in cols
    mgr.dispose()

    # Boot full app against migrated DB -> legacy session remains recoverable!
    app = create_app(settings_override=_settings(db_url))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resumed = await client.post("/api/conversations/legacy-sess-1/resume")
        assert resumed.status_code == 200
        assert resumed.json()["participant_name"] is None
        assert resumed.json()["current_question_id"] == "q1"
    app.state.db_manager.dispose()


@pytest.mark.asyncio
async def test_participant_name_unicode_anonymous_and_csv_export(tmp_path: Path) -> None:
    db_url = f"sqlite:///{(tmp_path / 'names_csv.db').as_posix()}"
    app = create_app(settings_override=_settings(db_url))
    reply = json.dumps(
        {
            "answer_interpretation": "Rides daily.",
            "normalized_interpretation": "Uses public transport every day.",
            "is_relevant": True,
            "is_sufficient": True,
            "needs_clarification": False,
            "wants_to_skip": False,
            "structured_answer": "Daily",
            "suggested_follow_up": None,
            "next_action": "next_question",
            "confidence": 0.95,
            "detected_language": "en-IN",
            "is_code_mixed": False,
            "requested_language_switch": None,
        }
    )
    app.dependency_overrides[get_llm_provider] = lambda: QueuedLLM([reply, reply, reply])

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. Named participant (ASCII)
        s1 = await client.post(
            "/api/conversations/start",
            json={
                "survey_id": "public-transit-2026",
                "language_code": "en-IN",
                "participant_name": "Aniket",
            },
        )
        assert s1.status_code == 201
        assert s1.json()["participant_name"] == "Aniket"
        assert "Aniket" in s1.json()["assistant_message"]
        sid1 = s1.json()["session_id"]
        await client.post(f"/api/conversations/{sid1}/respond", json={"response_text": "Daily"})

        # 2. Named participant (Devanagari Unicode)
        s2 = await client.post(
            "/api/conversations/start",
            json={
                "survey_id": "public-transit-2026",
                "language_code": "hi-IN",
                "participant_name": "अनिकेत",
            },
        )
        sid2 = s2.json()["session_id"]
        assert s2.json()["participant_name"] == "अनिकेत"
        await client.post(f"/api/conversations/{sid2}/respond", json={"response_text": "रोज़ाना"})

        # 3. Anonymous ("Prefer not to say")
        s3 = await client.post(
            "/api/conversations/start",
            json={
                "survey_id": "public-transit-2026",
                "language_code": "en-IN",
                "participant_name": "Prefer not to say",
            },
        )
        sid3 = s3.json()["session_id"]
        assert s3.json()["participant_name"] is None
        await client.post(f"/api/conversations/{sid3}/respond", json={"response_text": "Daily"})

        # CSV export uses participant_name, never raw session IDs!
        exp = await client.get("/api/surveys/public-transit-2026/export")
        assert exp.status_code == 200
        assert exp.content.startswith(b"\xef\xbb\xbf")
        decoded = exp.content.decode("utf-8-sig")
        assert sid1 not in decoded
        assert sid2 not in decoded
        assert sid3 not in decoded
        rows = list(csv.DictReader(io.StringIO(decoded)))
        assert list(rows[0].keys())[0] == "participant_name"
        assert "session_id" not in rows[0]
        names = {r["participant_name"] for r in rows}
        assert names == {"Aniket", "अनिकेत", "Anonymous"}

        # Aggregate analytics stays anonymized (no participant_name exposed)
        agg_resp = await client.get("/api/analytics/surveys/public-transit-2026/responses?preset=all")
        assert "participant_name" not in agg_resp.json()["items"][0]
    app.state.db_manager.dispose()


@pytest.mark.asyncio
async def test_ai_survey_creator_generate_refine_draft_and_approval_gate(tmp_path: Path) -> None:
    db_url = f"sqlite:///{(tmp_path / 'creator.db').as_posix()}"
    app = create_app(settings_override=_settings(db_url))
    mock_llm = QueuedLLM(
        [
            json.dumps(
                {
                    "assistant_message": "Created a 2-question shuttle survey draft.",
                    "draft": _sample_generated_draft(2),
                }
            ),
            json.dumps(
                {
                    "assistant_message": "Added a yes/no question about ticket prices.",
                    "draft": _sample_generated_draft(3, extra_q=True),
                }
            ),
            LLMProviderError(status_code=504, code="LLM_TIMEOUT", message="Timed out"),
            "not valid json at all",
        ]
    )
    app.dependency_overrides[get_llm_provider] = lambda: mock_llm
    app.dependency_overrides[get_stt_service] = lambda: MockSTT()

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. Voice input reuses STT service
        voice = await client.post(
            "/api/survey-creator/voice-input",
            files={"file": ("prompt.webm", b"\x1a\x45\xdf\xa3audio", "audio/webm")},
            data={"language_code": "en-IN"},
        )
        assert voice.status_code == 200
        assert "campus shuttle" in voice.json()["transcript"].lower()

        # 2. Generate draft (unpublished!)
        gen = await client.post(
            "/api/survey-creator/generate",
            json={
                "prompt": voice.json()["transcript"],
                "preferred_languages": ["en-IN", "hi-IN", "kn-IN"],
            },
        )
        assert gen.status_code == 200
        draft = gen.json()["draft"]
        assert gen.json()["status"] == "draft"
        assert len(draft["questions"]) == 2

        # Not yet published in participant survey list!
        surveys_before = [s["id"] for s in (await client.get("/api/surveys")).json()]
        assert "campus-shuttle-2026" not in surveys_before

        # 3. Refine draft conversationally
        ref = await client.post(
            "/api/survey-creator/refine",
            json={"current_draft": draft, "instruction": "Add a question about ticket prices."},
        )
        assert ref.status_code == 200
        refined = ref.json()["draft"]
        assert len(refined["questions"]) == 3

        # 4. Save draft inside SQLite
        saved = await client.post(
            "/api/survey-creator/save-draft",
            json={"draft": refined, "conversation_history": []},
        )
        assert saved.status_code == 200
        did = saved.json()["draft_id"]
        drafts = (await client.get("/api/survey-creator/drafts")).json()
        assert any(d["draft_id"] == did for d in drafts)

        # 5. Publish WITHOUT explicit approval -> BLOCKED (400 APPROVAL_REQUIRED)
        blocked = await client.post(
            "/api/survey-creator/publish",
            json={"draft_id": did, "draft": refined, "approved": False},
        )
        assert blocked.status_code == 400
        assert blocked.json()["error"]["code"] == "APPROVAL_REQUIRED"

        # 6. Publish WITH explicit approval -> becomes live survey!
        pub = await client.post(
            "/api/survey-creator/publish",
            json={"draft_id": did, "draft": refined, "approved": True},
        )
        assert pub.status_code == 200
        assert pub.json()["status"] == "published"
        surveys_after = [s["id"] for s in (await client.get("/api/surveys")).json()]
        assert "campus-shuttle-2026" in surveys_after

        # 7. LLM failure & malformed output return clean structured errors
        timeout = await client.post(
            "/api/survey-creator/generate",
            json={"prompt": "Anything", "preferred_languages": ["en-IN"]},
        )
        assert timeout.status_code == 504
        malformed = await client.post(
            "/api/survey-creator/generate",
            json={"prompt": "Anything", "preferred_languages": ["en-IN"]},
        )
        assert malformed.status_code == 502
        assert malformed.json()["error"]["code"] == "MALFORMED_LLM_OUTPUT"
    app.state.db_manager.dispose()
