"""SQLite-backed AnswerRepository supporting pagination and human-readable Unicode CSV export."""

from __future__ import annotations

import csv
import io
import json
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from app.database.database import DatabaseError, DatabaseManager
from app.database.models import ConversationSessionModel, StructuredAnswerModel
from app.services.conversation.conversation_state import QuestionType, StructuredAnswer

# Human-facing CSV uses `participant_name` ("Anonymous" when unset) instead of internal session IDs.
CSV_COLUMNS = (
    "participant_name",
    "survey_title",
    "survey_id",
    "question_id",
    "question_text",
    "raw_response",
    "normalized_interpretation",
    "structured_value",
    "original_language",
    "preferred_language",
    "is_code_mixed",
    "confidence",
    "skipped",
    "timestamp",
)


def _format_csv_value(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, bool):
        return "true" if val else "false"
    if isinstance(val, (dict, list)):
        return json.dumps(val, ensure_ascii=False)
    return str(val)


def _display_participant_name(raw_name: str | None) -> str:
    cleaned = (raw_name or "").strip()
    return cleaned if cleaned else "Anonymous"


class SQLiteAnswerRepository:
    """Queries structured survey responses across sessions and builds CSV exports."""

    def __init__(self, db_manager: DatabaseManager) -> None:
        self._db = db_manager

    def list_by_session(self, session_id: str) -> list[StructuredAnswer]:
        try:
            with self._db.session_scope() as session:
                rows = session.scalars(
                    select(StructuredAnswerModel)
                    .where(StructuredAnswerModel.session_id == session_id)
                    .order_by(StructuredAnswerModel.id.asc())
                ).all()
                return [
                    StructuredAnswer(
                        question_id=r.question_id,
                        question_text=r.question_text,
                        question_type=QuestionType(r.question_type),
                        raw_response=r.raw_response,
                        structured_value=r.structured_value,
                        interpretation=r.interpretation,
                        normalized_interpretation=r.normalized_interpretation,
                        original_language=r.original_language,
                        is_code_mixed=r.is_code_mixed,
                        confidence=r.confidence,
                        skipped=r.skipped,
                        follow_ups_asked=r.follow_ups_asked,
                        answered_at=r.created_at,
                    )
                    for r in rows
                ]
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to read session answers from database.",
            ) from exc

    def list_by_survey(
        self,
        survey_id: str,
        *,
        limit: int = 50,
        offset: int = 0,
        completed_only: bool = False,
    ) -> tuple[list[dict[str, Any]], int]:
        safe_limit = max(1, min(limit, 500))
        safe_offset = max(0, offset)
        try:
            with self._db.session_scope() as session:
                base_stmt = (
                    select(StructuredAnswerModel, ConversationSessionModel)
                    .join(
                        ConversationSessionModel,
                        StructuredAnswerModel.session_id == ConversationSessionModel.id,
                    )
                    .where(ConversationSessionModel.survey_id == survey_id)
                )
                if completed_only:
                    base_stmt = base_stmt.where(
                        ConversationSessionModel.session_status == "completed"
                    )

                count_stmt = select(func.count()).select_from(base_stmt.subquery())
                total = int(session.scalar(count_stmt) or 0)

                rows = session.execute(
                    base_stmt.order_by(StructuredAnswerModel.id.desc())
                    .offset(safe_offset)
                    .limit(safe_limit)
                ).all()

                items = [
                    {
                        "participant_name": _display_participant_name(sess.participant_name),
                        "session_id": sess.id,
                        "survey_id": sess.survey_id,
                        "survey_version": sess.survey_version,
                        "session_status": sess.session_status,
                        "question_id": ans.question_id,
                        "question_text": ans.question_text,
                        "question_type": ans.question_type,
                        "raw_response": ans.raw_response,
                        "normalized_interpretation": ans.normalized_interpretation or ans.interpretation,
                        "structured_value": ans.structured_value,
                        "original_language": ans.original_language,
                        "preferred_language": sess.preferred_language,
                        "is_code_mixed": ans.is_code_mixed,
                        "confidence": ans.confidence,
                        "skipped": ans.skipped,
                        "timestamp": ans.created_at,
                    }
                    for ans, sess in rows
                ]
                return items, total
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to read survey responses from database.",
            ) from exc

    def export_survey_csv(self, survey_id: str) -> bytes:
        """Build UTF-8 with BOM CSV using participant_name (never raw internal session IDs)."""
        try:
            with self._db.session_scope() as session:
                rows = session.execute(
                    select(StructuredAnswerModel, ConversationSessionModel)
                    .join(
                        ConversationSessionModel,
                        StructuredAnswerModel.session_id == ConversationSessionModel.id,
                    )
                    .where(ConversationSessionModel.survey_id == survey_id)
                    .order_by(
                        ConversationSessionModel.created_at.asc(),
                        StructuredAnswerModel.id.asc(),
                    )
                ).all()

                buffer = io.StringIO()
                writer = csv.writer(buffer)
                writer.writerow(CSV_COLUMNS)
                for ans, sess in rows:
                    snap_title = (
                        sess.survey_snapshot.get("title", sess.survey_id)
                        if isinstance(sess.survey_snapshot, dict)
                        else sess.survey_id
                    )
                    writer.writerow(
                        [
                            _display_participant_name(sess.participant_name),
                            snap_title,
                            sess.survey_id,
                            ans.question_id,
                            ans.question_text,
                            ans.raw_response,
                            ans.normalized_interpretation or ans.interpretation,
                            _format_csv_value(ans.structured_value),
                            ans.original_language or "",
                            sess.preferred_language,
                            "true" if ans.is_code_mixed else "false",
                            f"{ans.confidence:.3f}",
                            "true" if ans.skipped else "false",
                            ans.created_at,
                        ]
                    )

                # UTF-8 BOM ensures Excel/Sheets render Devanagari, Kannada, Tamil, etc. cleanly
                return buffer.getvalue().encode("utf-8-sig")
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to export survey responses from database.",
            ) from exc
