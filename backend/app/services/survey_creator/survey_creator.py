"""Orchestrator for AI survey drafts, human-approved publishing, and SQLite persistence."""

from __future__ import annotations

import uuid
from typing import Optional

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.database.database import DatabaseError, DatabaseManager
from app.database.models import SurveyDraftModel
from app.services.conversation.conversation_state import (
    SurveyConfig,
    SurveyQuestion,
    utc_now_iso,
)
from app.services.conversation.llm_provider import LLMProvider
from app.services.conversation.survey_manager import SurveyError, SurveyManager
from app.services.survey_creator.survey_creator_schemas import (
    GeneratedSurveyDraft,
    SurveyCreatorMessage,
    SurveyDraftRecord,
)
from app.services.survey_creator.survey_generation import SurveyGenerator
from app.services.survey_creator.survey_refinement import SurveyRefiner


def _draft_to_questions(draft: GeneratedSurveyDraft) -> list[SurveyQuestion]:
    return [
        SurveyQuestion(
            id=q.question_id,
            text=q.question_text,
            localized_text=dict(q.localized_question_text),
            type=q.question_type,
            required=q.required,
            options=list(q.answer_options),
            localized_options=dict(q.localized_options),
            max_follow_ups=q.maximum_follow_ups,
        )
        for q in draft.questions
    ]


def _row_to_record(row: SurveyDraftModel) -> SurveyDraftRecord:
    return SurveyDraftRecord(
        draft_id=row.id,
        title=row.title,
        description=row.description,
        status=row.status,
        published_survey_id=row.published_survey_id,
        draft=GeneratedSurveyDraft.model_validate(row.draft_payload),
        conversation_history=[
            SurveyCreatorMessage.model_validate(m) for m in (row.conversation_history or [])
        ],
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


class SurveyCreatorService:
    """Manages AI generation, iterative refinement, draft persistence, and approved publishing."""

    def __init__(
        self,
        *,
        db_manager: DatabaseManager,
        survey_manager: SurveyManager,
    ) -> None:
        self._db = db_manager
        self._surveys = survey_manager

    async def generate_draft(
        self,
        *,
        prompt: str,
        preferred_languages: list[str],
        llm_provider: LLMProvider,
        correlation_id: str,
    ) -> tuple[str, GeneratedSurveyDraft]:
        generator = SurveyGenerator(llm_provider)
        return await generator.generate(
            prompt=prompt,
            preferred_languages=preferred_languages,
            correlation_id=correlation_id,
        )

    async def refine_draft(
        self,
        *,
        current_draft: GeneratedSurveyDraft,
        instruction: str,
        llm_provider: LLMProvider,
        correlation_id: str,
    ) -> tuple[str, GeneratedSurveyDraft]:
        refiner = SurveyRefiner(llm_provider)
        return await refiner.refine(
            current_draft=current_draft,
            instruction=instruction,
            correlation_id=correlation_id,
        )

    def save_draft(
        self,
        *,
        draft_id: Optional[str],
        draft: GeneratedSurveyDraft,
        conversation_history: list[SurveyCreatorMessage],
    ) -> SurveyDraftRecord:
        now = utc_now_iso()
        effective_id = (draft_id or "").strip() or f"draft-{uuid.uuid4().hex[:10]}"
        try:
            with self._db.session_scope() as db:
                row = db.get(SurveyDraftModel, effective_id)
                if row is None:
                    row = SurveyDraftModel(
                        id=effective_id,
                        title=draft.title,
                        description=draft.description,
                        draft_payload=draft.model_dump(),
                        conversation_history=[m.model_dump() for m in conversation_history],
                        status="draft",
                        published_survey_id=None,
                        created_at=now,
                        updated_at=now,
                    )
                    db.add(row)
                else:
                    row.title = draft.title
                    row.description = draft.description
                    row.draft_payload = draft.model_dump()
                    row.conversation_history = [m.model_dump() for m in conversation_history]
                    row.updated_at = now
                db.flush()
                return _row_to_record(row)
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to save survey draft to database.",
            ) from exc

    def list_drafts(self) -> list[SurveyDraftRecord]:
        try:
            with self._db.session_scope() as db:
                rows = db.scalars(
                    select(SurveyDraftModel).order_by(SurveyDraftModel.updated_at.desc())
                ).all()
                return [_row_to_record(r) for r in rows]
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to list survey drafts from database.",
            ) from exc

    def publish_draft(
        self,
        *,
        draft: GeneratedSurveyDraft,
        approved: bool,
        draft_id: Optional[str] = None,
    ) -> SurveyConfig:
        """Publish an AI-generated survey ONLY after explicit human approval."""
        if not approved:
            raise SurveyError(
                status_code=400,
                code="APPROVAL_REQUIRED",
                message=(
                    "Explicit administrator approval is required before publishing an "
                    "AI-generated survey."
                ),
            )

        questions = _draft_to_questions(draft)
        target_id = draft.survey_id.strip() or f"survey-{uuid.uuid4().hex[:8]}"

        try:
            existing = self._surveys.get_survey(target_id)
        except SurveyError:
            existing = None

        if existing is None:
            published = self._surveys.create_survey(
                survey_id=target_id,
                title=draft.title,
                description=draft.description,
                supported_languages=draft.supported_languages,
                welcome_message=draft.welcome_message,
                completion_message=draft.completion_message,
                localized_title=draft.localized_title,
                localized_description=draft.localized_description,
                questions=questions,
            )
        else:
            published = self._surveys.update_survey(
                survey_id=target_id,
                title=draft.title,
                description=draft.description,
                supported_languages=draft.supported_languages,
                welcome_message=draft.welcome_message,
                completion_message=draft.completion_message,
                localized_title=draft.localized_title,
                localized_description=draft.localized_description,
                questions=questions,
            )

        if draft_id:
            try:
                with self._db.session_scope() as db:
                    row = db.get(SurveyDraftModel, draft_id)
                    if row is not None:
                        row.status = "published"
                        row.published_survey_id = published.id
                        row.draft_payload = draft.model_dump()
                        row.updated_at = utc_now_iso()
            except SQLAlchemyError:
                pass

        return published
