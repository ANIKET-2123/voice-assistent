"""Automated tests for Phase 5 SQLite persistence, recovery, snapshots, and CSV export."""

from __future__ import annotations

import csv
import io
import json
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from app.config import Settings
from app.database import DatabaseManager, run_migrations
from app.database.models import ConversationSessionModel
from app.main import create_app, get_llm_provider
from app.services.conversation.llm_provider import LLMResult


def _settings(db_url: str) -> Settings:
    return Settings(
        sarvam_api_key="test-phase5-secret",
        llm_api_url="https://api.sarvam.ai/v2/chat/completions",
        llm_model="sarvam-105b-conversations",
        database_url=db_url,
        app_env="test",
        log_level="WARNING",
    )


class QueuedLLM:
    def __init__(self, responses: list[str]) -> None:
        self._q: deque[str] = deque(responses)

    async def complete_json(self, **_kwargs) -> LLMResult:
        return LLMResult(content=self._q.popleft(), model="mock", request_id="mock-p5")


def _reply(**overrides) -> str:
    base = {
        "answer_interpretation": "Answer recorded",
        "normalized_interpretation": "Normalized meaning",
        "is_relevant": True,
        "is_sufficient": True,
        "needs_clarification": False,
        "wants_to_skip": False,
        "structured_answer": "Daily",
        "suggested_follow_up": None,
        "next_action": "next_question",
        "confidence": 0.93,
        "detected_language": "en-IN",
        "is_code_mixed": False,
        "requested_language_switch": None,
    }
    base.update(overrides)
    return json.dumps(base)


def test_database_initialization_and_idempotent_migrations(tmp_path: Path) -> None:
    db_file = tmp_path / "nested" / "voicesathi_test.db"
    mgr = DatabaseManager(f"sqlite:///{db_file.as_posix()}")
    first = run_migrations(mgr.engine)
    second = run_migrations(mgr.engine)
    assert "001_initial_phase5_schema" in first
    assert second == []
    assert db_file.exists()
    tables = set(inspect(mgr.engine).get_table_names())
    assert {
        "schema_migrations",
        "surveys",
        "conversation_sessions",
        "conversation_messages",
        "structured_answers",
        "language_switch_history",
    }.issubset(tables)
    assert mgr.ping() is True
    mgr.dispose()


def test_foreign_key_constraint_and_transaction_rollback(tmp_path: Path) -> None:
    db_file = tmp_path / "fk_test.db"
    mgr = DatabaseManager(f"sqlite:///{db_file.as_posix()}")
    run_migrations(mgr.engine)

    # Inserting a session pointing to a non-existent survey must fail FK check and roll back
    with pytest.raises(IntegrityError):
        with mgr.session_scope() as db:
            db.add(
                ConversationSessionModel(
                    id="bad-sess",
                    survey_id="non-existent-survey",
                    survey_version=1,
                    survey_snapshot={},
                    preferred_language="en-IN",
                    conversation_state="LISTENING",
                    session_status="active",
                    next_action="wait_for_response",
                    last_assistant_message="",
                    last_prompt_type="question",
                    created_at="2026-01-01T00:00:00+00:00",
                    last_activity_at="2026-01-01T00:00:00+00:00",
                )
            )

    with mgr.engine.connect() as conn:
        count = conn.execute(text("SELECT COUNT(*) FROM conversation_sessions")).scalar()
        assert count == 0
    mgr.dispose()


@pytest.mark.asyncio
async def test_session_recovery_across_app_restart(tmp_path: Path) -> None:
    db_url = f"sqlite:///{(tmp_path / 'restart.db').as_posix()}"

    # --- App instance #1: start session, answer Q1, switch language to Hindi ---
    app1 = create_app(settings_override=_settings(db_url))
    app1.dependency_overrides[get_llm_provider] = lambda: QueuedLLM(
        [
            _reply(
                structured_answer="Daily",
                normalized_interpretation="Uses transit every day.",
                detected_language="hi-IN",
                is_code_mixed=True,
            )
        ]
    )
    async with AsyncClient(transport=ASGITransport(app=app1), base_url="http://test") as c1:
        health = await c1.get("/api/health")
        assert health.json()["phase"] == 6
        assert health.json()["database_ok"] is True

        start = await c1.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "en-IN"},
        )
        sid = start.json()["session_id"]

        await c1.post(
            f"/api/conversations/{sid}/respond",
            json={"response_text": "Main daily bus leta hoon"},
        )
        await c1.post(
            f"/api/conversations/{sid}/language",
            json={"language_code": "hi-IN"},
        )
    app1.state.db_manager.dispose()

    # --- App instance #2 (simulates full backend restart against same SQLite DB) ---
    app2 = create_app(settings_override=_settings(db_url))
    app2.dependency_overrides[get_llm_provider] = lambda: QueuedLLM(
        [_reply(structured_answer=4, detected_language="hi-IN")]
    )
    async with AsyncClient(transport=ASGITransport(app=app2), base_url="http://test") as c2:
        active = await c2.get("/api/conversations/active")
        assert active.status_code == 200
        assert any(item["session_id"] == sid for item in active.json()["items"])

        resumed = await c2.post(f"/api/conversations/{sid}/resume")
        assert resumed.status_code == 200
        body = resumed.json()
        assert body["preferred_language"] == "hi-IN"
        assert body["current_question_id"] == "q_satisfaction"
        assert "q_frequency" in body["answers"]
        assert body["answers"]["q_frequency"]["raw_response"] == "Main daily bus leta hoon"
        assert len(body["language_switch_history"]) == 1

        # Continue answering after restart!
        r2 = await c2.post(f"/api/conversations/{sid}/respond", json={"response_text": "4"})
        assert r2.status_code == 200
        assert r2.json()["current_question_id"] == "q_delays"

        # History & answers endpoints with pagination
        hist = await c2.get(f"/api/conversations/{sid}/history?limit=2&offset=0")
        assert hist.status_code == 200
        assert len(hist.json()["items"]) == 2
        assert hist.json()["total"] >= 5

        ans = await c2.get(f"/api/conversations/{sid}/answers")
        assert ans.status_code == 200
        assert ans.json()["total"] == 2
    app2.state.db_manager.dispose()


@pytest.mark.asyncio
async def test_survey_update_snapshot_isolation_and_deactivation(tmp_path: Path) -> None:
    db_url = f"sqlite:///{(tmp_path / 'snapshot.db').as_posix()}"
    app = create_app(settings_override=_settings(db_url))
    app.dependency_overrides[get_llm_provider] = lambda: QueuedLLM([_reply(structured_answer="Yes")])

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        created = await client.post(
            "/api/surveys",
            json={
                "id": "city-water-2026",
                "title": "Water Supply v1",
                "description": "Original survey",
                "supported_languages": ["en-IN", "hi-IN"],
                "questions": [
                    {"id": "q_orig_1", "text": "Original question 1?", "type": "yes_no", "required": True},
                    {"id": "q_orig_2", "text": "Original question 2?", "type": "open_ended", "required": False},
                ],
            },
        )
        assert created.status_code == 201
        assert created.json()["version"] == 1

        # Start session on v1
        sess = await client.post(
            "/api/conversations/start",
            json={"survey_id": "city-water-2026", "language_code": "en-IN"},
        )
        sid = sess.json()["session_id"]

        # Update survey to v2 with completely different question IDs
        updated = await client.put(
            "/api/surveys/city-water-2026",
            json={
                "title": "Water Supply v2",
                "description": "Updated survey",
                "supported_languages": ["en-IN"],
                "questions": [
                    {"id": "q_new_1", "text": "Brand new v2 question?", "type": "open_ended", "required": True},
                ],
            },
        )
        assert updated.status_code == 200
        assert updated.json()["version"] == 2

        # Active session MUST still advance along its v1 snapshot!
        r1 = await client.post(f"/api/conversations/{sid}/respond", json={"response_text": "Yes"})
        assert r1.status_code == 200
        assert r1.json()["current_question_id"] == "q_orig_2"

        # Deleting a referenced survey returns 409
        del_res = await client.delete("/api/surveys/city-water-2026")
        assert del_res.status_code == 409

        # Deactivating blocks NEW sessions
        deact = await client.patch("/api/surveys/city-water-2026/status", json={"is_active": False})
        assert deact.status_code == 200
        blocked = await client.post(
            "/api/conversations/start",
            json={"survey_id": "city-water-2026", "language_code": "en-IN"},
        )
        assert blocked.status_code == 400
        assert blocked.json()["error"]["code"] == "SURVEY_INACTIVE"
    app.state.db_manager.dispose()


@pytest.mark.asyncio
async def test_unicode_csv_export_and_pagination(tmp_path: Path) -> None:
    db_url = f"sqlite:///{(tmp_path / 'export.db').as_posix()}"
    app = create_app(settings_override=_settings(db_url))
    hindi_text = "सुबह की बस हमेशा देर से आती है।"
    kannada_text = "ಬಸ್ ಪ್ರತಿದಿನ ತಡವಾಗುತ್ತದೆ."
    app.dependency_overrides[get_llm_provider] = lambda: QueuedLLM(
        [
            _reply(
                structured_answer="Daily",
                normalized_interpretation="Morning bus is always late.",
                detected_language="hi-IN",
                is_code_mixed=True,
            ),
            _reply(
                structured_answer="Daily",
                normalized_interpretation="Bus is late every day.",
                detected_language="kn-IN",
            ),
        ]
    )

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        s1 = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "hi-IN"},
        )
        await client.post(
            f"/api/conversations/{s1.json()['session_id']}/respond",
            json={"response_text": hindi_text},
        )
        s2 = await client.post(
            "/api/conversations/start",
            json={"survey_id": "public-transit-2026", "language_code": "kn-IN"},
        )
        await client.post(
            f"/api/conversations/{s2.json()['session_id']}/respond",
            json={"response_text": kannada_text},
        )

        # Paginated responses endpoint
        page = await client.get("/api/surveys/public-transit-2026/responses?limit=1&offset=0")
        assert page.status_code == 200
        assert page.json()["total"] == 2
        assert len(page.json()["items"]) == 1

        # CSV Export with UTF-8 BOM preserving Devanagari & Kannada
        export = await client.get("/api/surveys/public-transit-2026/export")
        assert export.status_code == 200
        assert export.content.startswith(b"\xef\xbb\xbf")
        decoded = export.content.decode("utf-8-sig")
        rows = list(csv.DictReader(io.StringIO(decoded)))
        assert len(rows) == 2
        raw_values = {r["raw_response"] for r in rows}
        assert hindi_text in raw_values
        assert kannada_text in raw_values
        assert "test-phase5-secret" not in decoded
    app.state.db_manager.dispose()


def test_concurrent_session_updates(tmp_path: Path) -> None:
    db_file = tmp_path / "concurrent.db"
    mgr = DatabaseManager(f"sqlite:///{db_file.as_posix()}")
    run_migrations(mgr.engine)
    from app.database.repositories import SQLiteSurveyRepository, SQLiteSessionRepository
    from app.services.conversation import build_default_public_transit_survey
    from app.services.conversation.conversation_state import ConversationSession, ConversationState

    survey_repo = SQLiteSurveyRepository(mgr)
    survey = survey_repo.create(build_default_public_transit_survey())
    sess_repo = SQLiteSessionRepository(mgr)

    def _create_one(idx: int) -> str:
        s = ConversationSession(
            session_id=f"conc-{idx}",
            survey_id=survey.id,
            survey_version=survey.version,
            survey_snapshot=survey,
            language_code="en-IN",
            state=ConversationState.LISTENING,
            current_question_id="q_frequency",
        )
        return sess_repo.create(s).session_id

    with ThreadPoolExecutor(max_workers=6) as pool:
        created_ids = list(pool.map(_create_one, range(12)))

    assert len(created_ids) == 12
    items, total = sess_repo.list_active(limit=50, offset=0)
    assert total == 12
    assert len(items) == 12
    mgr.dispose()


def test_database_ping_works_on_temp_file_db(tmp_path: Path) -> None:
    db_file = tmp_path / "ping_check.db"
    mgr = DatabaseManager(f"sqlite:///{db_file.as_posix()}")
    assert mgr.ping() is True
    mgr.dispose()
