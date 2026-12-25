"""Controlled conversation state machine, survey models, and storage abstractions."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Optional, Protocol

from pydantic import BaseModel, Field


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


class ConversationState(str, Enum):
    """Explicit lifecycle states for a VoiceSathi survey conversation."""

    CREATED = "CREATED"
    GREETING = "GREETING"
    ASKING = "ASKING"
    LISTENING = "LISTENING"
    ANALYZING = "ANALYZING"
    FOLLOW_UP = "FOLLOW_UP"
    NEXT_QUESTION = "NEXT_QUESTION"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"


class QuestionType(str, Enum):
    """Supported survey question types for Phase 3."""

    OPEN_ENDED = "open_ended"
    YES_NO = "yes_no"
    MULTIPLE_CHOICE = "multiple_choice"
    RATING = "rating"


class NextAction(str, Enum):
    """Action decided after greeting or analyzing a participant turn."""

    WAIT_FOR_RESPONSE = "wait_for_response"
    ASK_FOLLOW_UP = "ask_follow_up"
    ASK_CLARIFICATION = "ask_clarification"
    NEXT_QUESTION = "next_question"
    COMPLETE_SURVEY = "complete_survey"


class SurveyQuestion(BaseModel):
    """Single configurable survey question with optional localized prompts and options."""

    id: str = Field(..., min_length=1, max_length=64)
    text: str = Field(..., min_length=1, max_length=500)
    localized_text: dict[str, str] = Field(
        default_factory=dict,
        description="Optional translations keyed by BCP-47 language code.",
    )
    type: QuestionType = QuestionType.OPEN_ENDED
    required: bool = True
    options: list[str] = Field(
        default_factory=list,
        description="Valid choices for multiple_choice questions (canonical labels).",
    )
    localized_options: dict[str, list[str]] = Field(
        default_factory=dict,
        description="Optional translated display options keyed by BCP-47 language code.",
    )
    max_follow_ups: int = Field(default=1, ge=0, le=3)
    follow_up_hint: Optional[str] = Field(
        default=None,
        description="Guidance for contextual follow-up generation.",
    )

    def is_localized_for(self, language_code: str) -> bool:
        """Return True when question text is natively provided for the language."""
        return language_code == "en-IN" or language_code in self.localized_text

    def text_for_language(self, language_code: str) -> str:
        """Return localized question prompt when available, otherwise default text."""
        return self.localized_text.get(language_code) or self.text

    def options_for_language(self, language_code: str) -> list[str]:
        """Return localized answer options when available, otherwise canonical options."""
        localized = self.localized_options.get(language_code)
        if localized and len(localized) == len(self.options):
            return localized
        return self.options


class SurveyConfig(BaseModel):
    """Complete configurable survey definition with multilingual localization."""

    id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1, max_length=160)
    localized_title: dict[str, str] = Field(default_factory=dict)
    description: str = Field(..., min_length=1, max_length=600)
    localized_description: dict[str, str] = Field(default_factory=dict)
    supported_languages: list[str] = Field(..., min_length=1)
    welcome_message: str = Field(
        default="Welcome! Thank you for taking a few moments to share your feedback.",
        max_length=500,
    )
    localized_welcome: dict[str, str] = Field(default_factory=dict)
    completion_message: str = Field(
        default="Thank you for completing the survey! Your feedback helps us improve.",
        max_length=500,
    )
    localized_completion: dict[str, str] = Field(default_factory=dict)
    questions: list[SurveyQuestion] = Field(..., min_length=1)
    version: int = Field(default=1, ge=1)
    is_active: bool = True
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)

    def title_for_language(self, language_code: str) -> str:
        return self.localized_title.get(language_code) or self.title

    def description_for_language(self, language_code: str) -> str:
        return self.localized_description.get(language_code) or self.description

    def welcome_for_language(self, language_code: str) -> str:
        return self.localized_welcome.get(language_code) or self.welcome_message

    def completion_for_language(self, language_code: str) -> str:
        return self.localized_completion.get(language_code) or self.completion_message

    def is_localized_for(self, language_code: str) -> bool:
        if language_code == "en-IN":
            return True
        return all(q.is_localized_for(language_code) for q in self.questions)


class ResponseAnalysis(BaseModel):
    """Strict structured JSON schema expected from the LLM response analyzer."""

    answer_interpretation: str = Field(
        ..., description="Concise neutral summary of what the participant said."
    )
    is_relevant: bool = Field(
        ..., description="Whether the response relates to the current survey question."
    )
    is_sufficient: bool = Field(
        ..., description="Whether the response adequately answers the question."
    )
    needs_clarification: bool = Field(
        ..., description="Whether a brief clarification or follow-up is warranted."
    )
    wants_to_skip: bool = Field(
        default=False, description="True only if participant explicitly requests to skip."
    )
    structured_answer: Any = Field(
        default=None,
        description="Extracted value (string, bool, choice, or integer 1-5 for rating).",
    )
    suggested_follow_up: Optional[str] = Field(
        default=None,
        description="Contextual follow-up or clarification tied strictly to the current question.",
    )
    next_action: NextAction = Field(
        default=NextAction.NEXT_QUESTION,
        description="Recommended next conversation step.",
    )
    confidence: float = Field(default=0.8, ge=0.0, le=1.0)
    # Phase 4: multilingual intelligence fields (optional defaults preserve Phase 3 compatibility)
    detected_language: Optional[str] = Field(
        default=None,
        description="BCP-47 language detected from the participant's text.",
    )
    is_code_mixed: bool = Field(
        default=False,
        description="True when multiple languages are mixed (e.g. Hinglish, Kanglish).",
    )
    requested_language_switch: Optional[str] = Field(
        default=None,
        description="Target BCP-47 code ONLY if participant explicitly asked to switch languages.",
    )
    normalized_interpretation: Optional[str] = Field(
        default=None,
        description="Normalized meaning preserving original entities without inventing facts.",
    )


class StructuredAnswer(BaseModel):
    """Collected structured answer stored for a single survey question."""

    question_id: str
    question_text: str
    question_type: QuestionType
    raw_response: str
    structured_value: Any = None
    interpretation: str = ""
    normalized_interpretation: str = ""
    original_language: Optional[str] = None
    is_code_mixed: bool = False
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    skipped: bool = False
    follow_ups_asked: int = 0
    answered_at: str = Field(default_factory=utc_now_iso)


class ConversationMessage(BaseModel):
    """Single message turn inside a conversation session."""

    role: str = Field(..., pattern="^(assistant|participant)$")
    text: str
    state: ConversationState
    question_id: Optional[str] = None
    timestamp: str = Field(default_factory=utc_now_iso)


class ConversationSession(BaseModel):
    """Mutable session record designed for drop-in SQLite replacement in Phase 5."""

    session_id: str
    survey_id: str
    survey_version: int = 1
    survey_snapshot: Optional[SurveyConfig] = None
    language_code: str
    participant_name: Optional[str] = None
    # Phase 4: explicit preferred vs. detected language tracking
    detected_language: Optional[str] = None
    detected_language_confidence: Optional[float] = None
    is_code_mixed_last_turn: bool = False
    language_switch_history: list[dict[str, str]] = Field(default_factory=list)
    last_language_switch_message: Optional[str] = None
    state: ConversationState = ConversationState.CREATED
    current_question_index: int = 0
    current_question_id: Optional[str] = None
    last_assistant_message: str = ""
    last_prompt_type: str = "question"  # "question" | "follow_up" | "greeting" | "completion"
    next_action: NextAction = NextAction.WAIT_FOR_RESPONSE
    follow_up_count: int = 0
    asked_follow_ups: dict[str, list[str]] = Field(default_factory=dict)
    messages: list[ConversationMessage] = Field(default_factory=list)
    answers: dict[str, StructuredAnswer] = Field(default_factory=dict)
    last_analysis: Optional[ResponseAnalysis] = None
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)
    completed_at: Optional[str] = None


class SessionRepository(Protocol):
    """Storage boundary for conversation sessions (in-memory in Phase 3, SQLite in Phase 5)."""

    def create(self, session: ConversationSession) -> ConversationSession: ...

    def get(self, session_id: str) -> Optional[ConversationSession]: ...

    def save(self, session: ConversationSession) -> ConversationSession: ...

    def list_by_survey(self, survey_id: str) -> list[ConversationSession]: ...


class InMemorySessionRepository:
    """Thread-safe-enough single-process in-memory session store for Phase 3."""

    def __init__(self) -> None:
        self._sessions: dict[str, ConversationSession] = {}

    def create(self, session: ConversationSession) -> ConversationSession:
        self._sessions[session.session_id] = session.model_copy(deep=True)
        return session.model_copy(deep=True)

    def get(self, session_id: str) -> Optional[ConversationSession]:
        existing = self._sessions.get(session_id)
        return existing.model_copy(deep=True) if existing is not None else None

    def save(self, session: ConversationSession) -> ConversationSession:
        session.updated_at = utc_now_iso()
        self._sessions[session.session_id] = session.model_copy(deep=True)
        return session.model_copy(deep=True)

    def list_by_survey(self, survey_id: str) -> list[ConversationSession]:
        return [
            s.model_copy(deep=True)
            for s in self._sessions.values()
            if s.survey_id == survey_id
        ]
