"""SQLite-backed SessionRepository with full reconstruction and survey snapshots."""

from __future__ import annotations

from typing import Optional

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from app.database.database import DatabaseError, DatabaseManager
from app.database.models import (
    ConversationMessageModel,
    ConversationSessionModel,
    LanguageSwitchModel,
    StructuredAnswerModel,
)
from app.services.conversation.conversation_state import (
    ConversationMessage,
    ConversationSession,
    ConversationState,
    NextAction,
    QuestionType,
    ResponseAnalysis,
    StructuredAnswer,
    SurveyConfig,
    utc_now_iso,
)


def _derive_session_status(state: ConversationState) -> str:
    if state == ConversationState.COMPLETED:
        return "completed"
    if state == ConversationState.FAILED:
        return "failed"
    return "active"


def _row_to_session(row: ConversationSessionModel) -> ConversationSession:
    messages = [
        ConversationMessage(
            role=m.role,
            text=m.content,
            state=ConversationState(m.message_type),
            question_id=m.question_id,
            timestamp=m.created_at,
        )
        for m in row.messages
    ]
    answers = {
        a.question_id: StructuredAnswer(
            question_id=a.question_id,
            question_text=a.question_text,
            question_type=QuestionType(a.question_type),
            raw_response=a.raw_response,
            structured_value=a.structured_value,
            interpretation=a.interpretation,
            normalized_interpretation=a.normalized_interpretation,
            original_language=a.original_language,
            is_code_mixed=a.is_code_mixed,
            confidence=a.confidence,
            skipped=a.skipped,
            follow_ups_asked=a.follow_ups_asked,
            answered_at=a.created_at,
        )
        for a in row.answers
    }
    switch_history = [
        {
            "from": sw.previous_language,
            "to": sw.new_language,
            "reason": sw.switch_source,
            "timestamp": sw.timestamp,
        }
        for sw in row.language_switches
    ]
    snapshot = (
        SurveyConfig.model_validate(row.survey_snapshot)
        if row.survey_snapshot
        else None
    )
    last_analysis = (
        ResponseAnalysis.model_validate(row.last_analysis)
        if row.last_analysis
        else None
    )
    return ConversationSession(
        session_id=row.id,
        survey_id=row.survey_id,
        survey_version=row.survey_version,
        survey_snapshot=snapshot,
        language_code=row.preferred_language,
        participant_name=row.participant_name,
        detected_language=row.detected_language,
        detected_language_confidence=row.detected_language_confidence,
        is_code_mixed_last_turn=row.is_code_mixed_last_turn,
        language_switch_history=switch_history,
        last_language_switch_message=row.last_language_switch_message,
        state=ConversationState(row.conversation_state),
        current_question_index=row.current_question_index,
        current_question_id=row.current_question_id,
        last_assistant_message=row.last_assistant_message,
        last_prompt_type=row.last_prompt_type,
        next_action=NextAction(row.next_action),
        follow_up_count=row.follow_up_count,
        asked_follow_ups=dict(row.asked_follow_ups or {}),
        messages=messages,
        answers=answers,
        last_analysis=last_analysis,
        created_at=row.created_at,
        updated_at=row.last_activity_at,
        completed_at=row.completed_at,
    )


class SQLiteSessionRepository:
    """Persistent SQLAlchemy implementation satisfying SessionRepository protocol."""

    def __init__(self, db_manager: DatabaseManager) -> None:
        self._db = db_manager

    def create(self, session_obj: ConversationSession) -> ConversationSession:
        now = utc_now_iso()
        if session_obj.survey_snapshot is None:
            raise DatabaseError(
                status_code=500,
                code="MISSING_SURVEY_SNAPSHOT",
                message="Cannot persist session without a survey version snapshot.",
            )
        row = ConversationSessionModel(
            id=session_obj.session_id,
            survey_id=session_obj.survey_id,
            survey_version=session_obj.survey_version,
            survey_snapshot=session_obj.survey_snapshot.model_dump(),
            preferred_language=session_obj.language_code,
            participant_name=session_obj.participant_name,
            detected_language=session_obj.detected_language,
            detected_language_confidence=session_obj.detected_language_confidence,
            is_code_mixed_last_turn=session_obj.is_code_mixed_last_turn,
            current_question_index=session_obj.current_question_index,
            current_question_id=session_obj.current_question_id,
            conversation_state=session_obj.state.value,
            session_status=_derive_session_status(session_obj.state),
            next_action=session_obj.next_action.value,
            last_assistant_message=session_obj.last_assistant_message,
            last_prompt_type=session_obj.last_prompt_type,
            last_language_switch_message=session_obj.last_language_switch_message,
            last_analysis=(
                session_obj.last_analysis.model_dump()
                if session_obj.last_analysis
                else None
            ),
            follow_up_count=session_obj.follow_up_count,
            asked_follow_ups=dict(session_obj.asked_follow_ups or {}),
            created_at=session_obj.created_at or now,
            last_activity_at=session_obj.updated_at or now,
            completed_at=session_obj.completed_at,
        )
        for msg in session_obj.messages:
            row.messages.append(
                ConversationMessageModel(
                    role=msg.role,
                    content=msg.text,
                    message_type=msg.state.value,
                    language_code=session_obj.language_code,
                    question_id=msg.question_id,
                    created_at=msg.timestamp or now,
                )
            )
        for ans in session_obj.answers.values():
            row.answers.append(
                StructuredAnswerModel(
                    question_id=ans.question_id,
                    question_text=ans.question_text,
                    question_type=ans.question_type.value,
                    raw_response=ans.raw_response,
                    interpretation=ans.interpretation,
                    normalized_interpretation=ans.normalized_interpretation,
                    structured_value=ans.structured_value,
                    original_language=ans.original_language,
                    is_code_mixed=ans.is_code_mixed,
                    confidence=ans.confidence,
                    skipped=ans.skipped,
                    follow_ups_asked=ans.follow_ups_asked,
                    created_at=ans.answered_at or now,
                )
            )
        for sw in session_obj.language_switch_history:
            row.language_switches.append(
                LanguageSwitchModel(
                    previous_language=sw.get("from", ""),
                    new_language=sw.get("to", ""),
                    switch_source=sw.get("reason", "unknown"),
                    timestamp=sw.get("timestamp", now),
                )
            )
        try:
            with self._db.session_scope() as db:
                db.add(row)
                db.flush()
                return _row_to_session(row)
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to persist conversation session.",
            ) from exc

    def get(self, session_id: str) -> Optional[ConversationSession]:
        try:
            with self._db.session_scope() as db:
                row = db.get(ConversationSessionModel, session_id)
                if row is None:
                    return None
                # Eagerly hydrate relationships before closing scope
                _ = (row.messages, row.answers, row.language_switches)
                return _row_to_session(row)
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to retrieve conversation session from database.",
            ) from exc

    def save(self, session_obj: ConversationSession) -> ConversationSession:
        now = utc_now_iso()
        session_obj.updated_at = now
        try:
            with self._db.session_scope() as db:
                row = db.get(ConversationSessionModel, session_obj.session_id)
                if row is None:
                    raise DatabaseError(
                        status_code=404,
                        code="SESSION_NOT_FOUND",
                        message=f"Conversation session '{session_obj.session_id}' was not found.",
                    )

                row.preferred_language = session_obj.language_code
                row.detected_language = session_obj.detected_language
                row.detected_language_confidence = session_obj.detected_language_confidence
                row.is_code_mixed_last_turn = session_obj.is_code_mixed_last_turn
                row.current_question_index = session_obj.current_question_index
                row.current_question_id = session_obj.current_question_id
                row.conversation_state = session_obj.state.value
                row.session_status = _derive_session_status(session_obj.state)
                row.next_action = session_obj.next_action.value
                row.last_assistant_message = session_obj.last_assistant_message
                row.last_prompt_type = session_obj.last_prompt_type
                row.last_language_switch_message = session_obj.last_language_switch_message
                row.last_analysis = (
                    session_obj.last_analysis.model_dump()
                    if session_obj.last_analysis
                    else None
                )
                row.follow_up_count = session_obj.follow_up_count
                row.asked_follow_ups = dict(session_obj.asked_follow_ups or {})
                row.last_activity_at = now
                row.completed_at = session_obj.completed_at

                # Append only new messages (keeps auto-increment ordering intact)
                existing_msg_count = len(row.messages)
                if len(session_obj.messages) > existing_msg_count:
                    for msg in session_obj.messages[existing_msg_count:]:
                        row.messages.append(
                            ConversationMessageModel(
                                role=msg.role,
                                content=msg.text,
                                message_type=msg.state.value,
                                language_code=session_obj.language_code,
                                question_id=msg.question_id,
                                created_at=msg.timestamp or now,
                            )
                        )

                # Upsert structured answers keyed by question_id
                existing_answers = {a.question_id: a for a in row.answers}
                for qid, ans in session_obj.answers.items():
                    if qid in existing_answers:
                        target = existing_answers[qid]
                        target.raw_response = ans.raw_response
                        target.interpretation = ans.interpretation
                        target.normalized_interpretation = ans.normalized_interpretation
                        target.structured_value = ans.structured_value
                        target.original_language = ans.original_language
                        target.is_code_mixed = ans.is_code_mixed
                        target.confidence = ans.confidence
                        target.skipped = ans.skipped
                        target.follow_ups_asked = ans.follow_ups_asked
                    else:
                        row.answers.append(
                            StructuredAnswerModel(
                                question_id=ans.question_id,
                                question_text=ans.question_text,
                                question_type=ans.question_type.value,
                                raw_response=ans.raw_response,
                                interpretation=ans.interpretation,
                                normalized_interpretation=ans.normalized_interpretation,
                                structured_value=ans.structured_value,
                                original_language=ans.original_language,
                                is_code_mixed=ans.is_code_mixed,
                                confidence=ans.confidence,
                                skipped=ans.skipped,
                                follow_ups_asked=ans.follow_ups_asked,
                                created_at=ans.answered_at or now,
                            )
                        )

                # Append only new language switch history records
                existing_switch_count = len(row.language_switches)
                if len(session_obj.language_switch_history) > existing_switch_count:
                    for sw in session_obj.language_switch_history[existing_switch_count:]:
                        row.language_switches.append(
                            LanguageSwitchModel(
                                previous_language=sw.get("from", ""),
                                new_language=sw.get("to", ""),
                                switch_source=sw.get("reason", "unknown"),
                                timestamp=sw.get("timestamp", now),
                            )
                        )

                db.flush()
                return _row_to_session(row)
        except DatabaseError:
            raise
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to update conversation session in database.",
            ) from exc

    def list_by_survey(self, survey_id: str) -> list[ConversationSession]:
        try:
            with self._db.session_scope() as db:
                rows = db.scalars(
                    select(ConversationSessionModel)
                    .where(ConversationSessionModel.survey_id == survey_id)
                    .order_by(ConversationSessionModel.last_activity_at.desc())
                ).all()
                return [_row_to_session(r) for r in rows]
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to list sessions for survey.",
            ) from exc

    def list_active(
        self, *, limit: int = 50, offset: int = 0
    ) -> tuple[list[dict], int]:
        """List active/incomplete sessions for resumption (newest activity first)."""
        safe_limit = max(1, min(limit, 200))
        safe_offset = max(0, offset)
        try:
            with self._db.session_scope() as db:
                base_stmt = select(ConversationSessionModel).where(
                    ConversationSessionModel.session_status == "active"
                )
                total = int(
                    db.scalar(select(func.count()).select_from(base_stmt.subquery())) or 0
                )
                rows = db.scalars(
                    base_stmt.order_by(ConversationSessionModel.last_activity_at.desc())
                    .offset(safe_offset)
                    .limit(safe_limit)
                ).all()

                items = []
                for r in rows:
                    snapshot_title = (
                        r.survey_snapshot.get("title", r.survey_id)
                        if isinstance(r.survey_snapshot, dict)
                        else r.survey_id
                    )
                    total_q = (
                        len(r.survey_snapshot.get("questions", []))
                        if isinstance(r.survey_snapshot, dict)
                        else 0
                    )
                    items.append(
                        {
                            "session_id": r.id,
                            "survey_id": r.survey_id,
                            "survey_title": snapshot_title,
                            "survey_version": r.survey_version,
                            "preferred_language": r.preferred_language,
                            "participant_name": r.participant_name or "Anonymous",
                            "state": r.conversation_state,
                            "current_question_id": r.current_question_id,
                            "current_question_index": r.current_question_index,
                            "total_questions": total_q,
                            "answered_count": len(r.answers),
                            "follow_up_count": r.follow_up_count,
                            "created_at": r.created_at,
                            "last_activity_at": r.last_activity_at,
                        }
                    )
                return items, total
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to list active sessions from database.",
            ) from exc
