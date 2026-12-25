"""SQLite-backed SurveyRepository supporting versioning, active status, and localization."""

from __future__ import annotations

from typing import Optional

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.database.database import DatabaseError, DatabaseManager
from app.database.models import ConversationSessionModel, SurveyModel
from app.services.conversation.conversation_state import (
    SurveyConfig,
    SurveyQuestion,
    utc_now_iso,
)


def _model_to_survey(row: SurveyModel) -> SurveyConfig:
    loc = row.localization_data if isinstance(row.localization_data, dict) else {}
    return SurveyConfig(
        id=row.id,
        title=row.title,
        localized_title=loc.get("localized_title", {}),
        description=row.description,
        localized_description=loc.get("localized_description", {}),
        supported_languages=list(row.supported_languages or []),
        welcome_message=loc.get(
            "welcome_message",
            "Welcome! Thank you for taking part in this voice survey.",
        ),
        localized_welcome=loc.get("localized_welcome", {}),
        completion_message=loc.get(
            "completion_message",
            "Thank you for completing the survey! Your feedback has been recorded.",
        ),
        localized_completion=loc.get("localized_completion", {}),
        questions=[SurveyQuestion.model_validate(q) for q in (row.questions or [])],
        version=row.version,
        is_active=row.is_active,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _extract_localization(survey: SurveyConfig) -> dict:
    return {
        "localized_title": survey.localized_title,
        "localized_description": survey.localized_description,
        "welcome_message": survey.welcome_message,
        "localized_welcome": survey.localized_welcome,
        "completion_message": survey.completion_message,
        "localized_completion": survey.localized_completion,
    }


class SQLiteSurveyRepository:
    """Persistent SQLAlchemy implementation satisfying SurveyRepository protocol."""

    def __init__(self, db_manager: DatabaseManager) -> None:
        self._db = db_manager

    def create(self, survey: SurveyConfig) -> SurveyConfig:
        now = utc_now_iso()
        model = SurveyModel(
            id=survey.id,
            title=survey.title,
            description=survey.description,
            supported_languages=list(survey.supported_languages),
            questions=[q.model_dump() for q in survey.questions],
            localization_data=_extract_localization(survey),
            version=survey.version,
            is_active=survey.is_active,
            created_at=survey.created_at or now,
            updated_at=now,
        )
        try:
            with self._db.session_scope() as session:
                session.add(model)
                session.flush()
                return _model_to_survey(model)
        except IntegrityError as exc:
            raise DatabaseError(
                status_code=409,
                code="SURVEY_ALREADY_EXISTS",
                message=f"A survey with ID '{survey.id}' already exists.",
            ) from exc
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to persist survey due to a database error.",
            ) from exc

    def get(self, survey_id: str) -> Optional[SurveyConfig]:
        try:
            with self._db.session_scope() as session:
                row = session.get(SurveyModel, survey_id)
                return _model_to_survey(row) if row is not None else None
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to retrieve survey from database.",
            ) from exc

    def list_all(self, *, active_only: bool = False) -> list[SurveyConfig]:
        try:
            with self._db.session_scope() as session:
                stmt = select(SurveyModel).order_by(SurveyModel.created_at.desc())
                if active_only:
                    stmt = stmt.where(SurveyModel.is_active.is_(True))
                rows = session.scalars(stmt).all()
                return [_model_to_survey(r) for r in rows]
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to list surveys from database.",
            ) from exc

    def update(self, survey: SurveyConfig) -> SurveyConfig:
        """Update survey definition and increment version without altering active session snapshots."""
        try:
            with self._db.session_scope() as session:
                row = session.get(SurveyModel, survey.id)
                if row is None:
                    raise DatabaseError(
                        status_code=404,
                        code="SURVEY_NOT_FOUND",
                        message=f"Survey '{survey.id}' was not found.",
                    )
                row.title = survey.title
                row.description = survey.description
                row.supported_languages = list(survey.supported_languages)
                row.questions = [q.model_dump() for q in survey.questions]
                row.localization_data = _extract_localization(survey)
                row.version = (row.version or 1) + 1
                row.is_active = survey.is_active
                row.updated_at = utc_now_iso()
                session.flush()
                return _model_to_survey(row)
        except DatabaseError:
            raise
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to update survey in database.",
            ) from exc

    def set_active(self, survey_id: str, is_active: bool) -> Optional[SurveyConfig]:
        try:
            with self._db.session_scope() as session:
                row = session.get(SurveyModel, survey_id)
                if row is None:
                    return None
                row.is_active = is_active
                row.updated_at = utc_now_iso()
                session.flush()
                return _model_to_survey(row)
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to update survey status in database.",
            ) from exc

    def delete(self, survey_id: str) -> bool:
        """Delete survey only when no sessions reference it."""
        try:
            with self._db.session_scope() as session:
                row = session.get(SurveyModel, survey_id)
                if row is None:
                    return False
                count = session.scalar(
                    select(func.count(ConversationSessionModel.id)).where(
                        ConversationSessionModel.survey_id == survey_id
                    )
                )
                if count and count > 0:
                    raise DatabaseError(
                        status_code=409,
                        code="SURVEY_HAS_SESSIONS",
                        message=(
                            f"Cannot delete survey '{survey_id}' because {count} session(s) "
                            "reference it. Deactivate the survey instead."
                        ),
                    )
                session.delete(row)
                return True
        except DatabaseError:
            raise
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to delete survey from database.",
            ) from exc

    def count_sessions_by_survey(self) -> dict[str, int]:
        try:
            with self._db.session_scope() as session:
                rows = session.execute(
                    select(
                        ConversationSessionModel.survey_id,
                        func.count(ConversationSessionModel.id),
                    ).group_by(ConversationSessionModel.survey_id)
                ).all()
                return {str(sid): int(cnt) for sid, cnt in rows}
        except SQLAlchemyError:
            return {}
