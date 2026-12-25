"""Strict Pydantic schemas for the AI-Powered Survey Creator."""

from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel, Field

from app.services.conversation.conversation_state import QuestionType, utc_now_iso


class GeneratedQuestion(BaseModel):
    """Single validated question produced or refined by the AI Survey Creator."""

    question_id: str = Field(..., min_length=1, max_length=64)
    question_text: str = Field(..., min_length=1, max_length=500)
    question_type: QuestionType = QuestionType.OPEN_ENDED
    required: bool = True
    localized_question_text: dict[str, str] = Field(default_factory=dict)
    answer_options: list[str] = Field(default_factory=list)
    localized_options: dict[str, list[str]] = Field(default_factory=dict)
    validation_rules: dict[str, Any] = Field(default_factory=dict)
    maximum_follow_ups: int = Field(default=1, ge=0, le=3)


class GeneratedSurveyDraft(BaseModel):
    """Strict schema validated before presenting any AI-generated survey preview."""

    survey_id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1, max_length=160)
    localized_title: dict[str, str] = Field(default_factory=dict)
    description: str = Field(..., min_length=1, max_length=600)
    localized_description: dict[str, str] = Field(default_factory=dict)
    target_audience: str = Field(default="General participants", max_length=200)
    supported_languages: list[str] = Field(default_factory=lambda: ["en-IN"])
    estimated_completion_time: str = Field(default="2–3 minutes", max_length=64)
    welcome_message: str = Field(
        default="Welcome! Thank you for taking part in this voice survey.",
        max_length=500,
    )
    completion_message: str = Field(
        default="Thank you for completing this survey! Your voice matters.",
        max_length=500,
    )
    maximum_follow_ups: int = Field(default=1, ge=0, le=3)
    questions: list[GeneratedQuestion] = Field(..., min_length=1)


class SurveyCreatorMessage(BaseModel):
    role: str = Field(..., pattern="^(admin|assistant)$")
    text: str
    timestamp: str = Field(default_factory=utc_now_iso)


class SurveyDraftRecord(BaseModel):
    """Persisted unpublished draft inside the existing SQLite database."""

    draft_id: str
    title: str
    description: str
    status: str = "draft"  # draft | published
    published_survey_id: Optional[str] = None
    draft: GeneratedSurveyDraft
    conversation_history: list[SurveyCreatorMessage] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)
