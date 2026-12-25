"""SQLAlchemy 2.x ORM models for VoiceSathi Phase 5 persistence.

These models stay strictly inside `app/database/` and never leak into
`ConversationEngine` or API routes.
"""

from __future__ import annotations

from sqlalchemy import (
    Boolean,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.database import Base


class SchemaMigrationModel(Base):
    """Tracks applied database schema migration versions."""

    __tablename__ = "schema_migrations"

    version: Mapped[str] = mapped_column(String(64), primary_key=True)
    applied_at: Mapped[str] = mapped_column(String(64), nullable=False)


class SurveyModel(Base):
    """Persistent survey definitions including localization, version, and active status."""

    __tablename__ = "surveys"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    supported_languages: Mapped[list] = mapped_column(JSON, nullable=False)
    questions: Mapped[list] = mapped_column(JSON, nullable=False)
    localization_data: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, index=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)

    sessions: Mapped[list["ConversationSessionModel"]] = relationship(
        back_populates="survey",
        passive_deletes=True,
    )


class ConversationSessionModel(Base):
    """Persistent conversation session with embedded survey version snapshot."""

    __tablename__ = "conversation_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    survey_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("surveys.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    survey_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    survey_snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)

    preferred_language: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    participant_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    detected_language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    detected_language_confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    is_code_mixed_last_turn: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    current_question_index: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    current_question_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    conversation_state: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    session_status: Mapped[str] = mapped_column(String(32), nullable=False, default="active", index=True)
    next_action: Mapped[str] = mapped_column(String(32), nullable=False, default="wait_for_response")
    last_assistant_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    last_prompt_type: Mapped[str] = mapped_column(String(32), nullable=False, default="question")
    last_language_switch_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_analysis: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    follow_up_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    asked_follow_ups: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)

    created_at: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    last_activity_at: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    completed_at: Mapped[str | None] = mapped_column(String(64), nullable=True)

    survey: Mapped["SurveyModel"] = relationship(back_populates="sessions")
    messages: Mapped[list["ConversationMessageModel"]] = relationship(
        back_populates="session",
        cascade="all, delete-orphan",
        order_by="ConversationMessageModel.id",
    )
    answers: Mapped[list["StructuredAnswerModel"]] = relationship(
        back_populates="session",
        cascade="all, delete-orphan",
        order_by="StructuredAnswerModel.id",
    )
    language_switches: Mapped[list["LanguageSwitchModel"]] = relationship(
        back_populates="session",
        cascade="all, delete-orphan",
        order_by="LanguageSwitchModel.id",
    )


class ConversationMessageModel(Base):
    """Ordered conversation history turns belonging to a session."""

    __tablename__ = "conversation_messages"
    __table_args__ = (
        Index("ix_messages_session_id_id", "session_id", "id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("conversation_sessions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    message_type: Mapped[str] = mapped_column(String(32), nullable=False)
    language_code: Mapped[str] = mapped_column(String(16), nullable=False)
    question_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)

    session: Mapped["ConversationSessionModel"] = relationship(back_populates="messages")


class StructuredAnswerModel(Base):
    """Structured extracted answer per (session_id, question_id)."""

    __tablename__ = "structured_answers"
    __table_args__ = (
        UniqueConstraint("session_id", "question_id", name="uq_answers_session_question"),
        Index("ix_answers_session_id", "session_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("conversation_sessions.id", ondelete="CASCADE"),
        nullable=False,
    )
    question_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    question_type: Mapped[str] = mapped_column(String(32), nullable=False)
    raw_response: Mapped[str] = mapped_column(Text, nullable=False, default="")
    interpretation: Mapped[str] = mapped_column(Text, nullable=False, default="")
    normalized_interpretation: Mapped[str] = mapped_column(Text, nullable=False, default="")
    structured_value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(
        JSON, nullable=True
    )
    original_language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    is_code_mixed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    skipped: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    follow_ups_asked: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)

    session: Mapped["ConversationSessionModel"] = relationship(back_populates="answers")


class LanguageSwitchModel(Base):
    """Audit trail of mid-session language switches."""

    __tablename__ = "language_switch_history"
    __table_args__ = (
        Index("ix_lang_switch_session_id", "session_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("conversation_sessions.id", ondelete="CASCADE"),
        nullable=False,
    )
    previous_language: Mapped[str] = mapped_column(String(16), nullable=False)
    new_language: Mapped[str] = mapped_column(String(16), nullable=False)
    switch_source: Mapped[str] = mapped_column(String(32), nullable=False)
    timestamp: Mapped[str] = mapped_column(String(64), nullable=False)

    session: Mapped["ConversationSessionModel"] = relationship(back_populates="language_switches")


class SurveyDraftModel(Base):
    """Unpublished AI-generated survey drafts stored inside the same SQLite database."""

    __tablename__ = "survey_drafts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    draft_payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    conversation_history: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="draft", index=True)
    published_survey_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)
