"""Pydantic response schemas for VoiceSathi API."""

from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel, Field


class RootHealthResponse(BaseModel):
    status: str = "ok"
    service: str = "voicesathi-api"
    phase: int = 1
    version: str = "0.1.0"


class LanguageOption(BaseModel):
    code: str
    name: str


class TTSSpeakerOption(BaseModel):
    id: str
    name: str
    style: str
    recommended_language: str
    description: str


class DetailedHealthResponse(BaseModel):
    status: str
    service: str
    version: str
    phase: int
    environment: str
    sarvam_configured: bool = Field(
        description="Whether a non-placeholder SARVAM_API_KEY is present in the server environment."
    )
    stt_model: str
    max_audio_size_bytes: int
    max_recording_seconds: int
    supported_languages: list[LanguageOption]
    supported_modes: list[str]
    # Phase 2 TTS metadata
    tts_model: str
    tts_default_speaker: str
    tts_default_format: str
    tts_max_text_length: int
    tts_supported_languages: list[LanguageOption]
    tts_speakers: list[TTSSpeakerOption]
    tts_supported_formats: list[str]
    # Phase 3 LLM metadata
    llm_configured: bool
    llm_model: str
    # Phase 5 Database metadata
    database_ok: bool
    database_engine: str


class TranscriptionResponse(BaseModel):
    request_id: str
    transcript: str
    language_code: Optional[str] = None
    language_name: Optional[str] = None
    language_probability: Optional[float] = None
    mode: str
    model: str
    audio_format: str
    audio_size_bytes: int
    processing_time_ms: int


class TTSRequest(BaseModel):
    text: str = Field(..., description="Survey prompt or text to convert into speech.")
    language_code: str = Field(..., description="BCP-47 language code supported by Bulbul v4 Flash.")
    speaker: str = Field(..., description="Verified Bulbul v4 Flash persona speaker ID.")
    output_format: Optional[str] = Field(
        default=None,
        description="Output audio codec (wav, mp3, flac, aac, opus). Defaults to server setting.",
    )
    pace: float = Field(
        default=1.0,
        ge=0.6,
        le=1.5,
        description="Speaking speed multiplier between 0.6 and 1.5.",
    )


class TTSResponse(BaseModel):
    request_id: str
    audio_base64: str
    audio_format: str
    mime_type: str
    sample_rate: int
    audio_size_bytes: int
    model: str
    speaker: str
    language_code: str
    language_name: str
    text_length: int
    pace: float
    processing_time_ms: int


class ErrorDetail(BaseModel):
    code: str
    message: str
    request_id: Optional[str] = None
    details: Optional[Any] = None


class ErrorResponse(BaseModel):
    error: ErrorDetail


# --- Phase 3: Surveys & Conversation Engine schemas ---


class SurveyCreateRequest(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    title: str = Field(..., min_length=1, max_length=160)
    description: str = Field(..., min_length=1, max_length=600)
    supported_languages: list[str] = Field(default_factory=lambda: ["en-IN"])
    welcome_message: Optional[str] = Field(default=None, max_length=500)
    completion_message: Optional[str] = Field(default=None, max_length=500)
    localized_title: dict[str, str] = Field(default_factory=dict)
    localized_description: dict[str, str] = Field(default_factory=dict)
    localized_welcome: dict[str, str] = Field(default_factory=dict)
    localized_completion: dict[str, str] = Field(default_factory=dict)
    questions: list[dict[str, Any]] = Field(..., min_length=1)


class SurveyUpdateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    description: str = Field(..., min_length=1, max_length=600)
    supported_languages: list[str] = Field(default_factory=lambda: ["en-IN"])
    welcome_message: Optional[str] = Field(default=None, max_length=500)
    completion_message: Optional[str] = Field(default=None, max_length=500)
    localized_title: Optional[dict[str, str]] = None
    localized_description: Optional[dict[str, str]] = None
    localized_welcome: Optional[dict[str, str]] = None
    localized_completion: Optional[dict[str, str]] = None
    questions: list[dict[str, Any]] = Field(..., min_length=1)


class SurveyStatusRequest(BaseModel):
    is_active: bool


class SurveySummaryResponse(BaseModel):
    id: str
    title: str
    description: str
    supported_languages: list[str]
    question_count: int
    version: int = 1
    is_active: bool = True
    session_count: int = 0
    created_at: str
    updated_at: str


class PaginatedHistoryResponse(BaseModel):
    session_id: str
    items: list[dict[str, Any]]
    total: int
    limit: int
    offset: int


class PaginatedResponsesResponse(BaseModel):
    survey_id: str
    items: list[dict[str, Any]]
    total: int
    limit: int
    offset: int


class ActiveSessionsResponse(BaseModel):
    items: list[dict[str, Any]]
    total: int
    limit: int
    offset: int


class ConversationStartRequest(BaseModel):
    survey_id: str = Field(..., min_length=1, max_length=64)
    language_code: str = Field(default="en-IN", min_length=2, max_length=16)
    participant_name: Optional[str] = Field(
        default=None,
        max_length=120,
        description="Optional participant display name (null/blank means Anonymous).",
    )


class ConversationRespondRequest(BaseModel):
    response_text: str = Field(
        ...,
        max_length=2000,
        description="Participant's transcribed or typed answer (may be empty for silence).",
    )
    detected_language: Optional[str] = Field(
        default=None,
        max_length=16,
        description="Optional BCP-47 language detected by Phase 1 STT.",
    )
    detected_language_confidence: Optional[float] = Field(
        default=None,
        ge=0.0,
        le=1.0,
        description="Optional STT language detection confidence score.",
    )


class ConversationLanguageSwitchRequest(BaseModel):
    language_code: str = Field(
        ...,
        min_length=2,
        max_length=16,
        description="Target BCP-47 language code to continue the survey in.",
    )


class ActiveQuestionView(BaseModel):
    id: str
    text: str
    type: str
    required: bool
    options: list[str]
    canonical_options: list[str] = Field(default_factory=list)
    localized_fallback: bool = False
    max_follow_ups: int
    index: int
    total: int


class ConversationProgressView(BaseModel):
    answered_count: int
    total_questions: int
    current_index: int
    percent: int


class ConversationResponse(BaseModel):
    session_id: str
    survey_id: str
    survey_title: str
    language_code: str
    preferred_language: str
    participant_name: Optional[str] = None
    detected_language: Optional[str] = None
    detected_language_confidence: Optional[float] = None
    is_code_mixed: bool = False
    language_fallback_used: bool = False
    language_switch_message: Optional[str] = None
    language_switch_history: list[dict[str, str]] = Field(default_factory=list)
    recommended_speaker: str = "shubh_enhi_ads"
    state: str
    assistant_message: str
    current_question_id: Optional[str] = None
    current_question: Optional[ActiveQuestionView] = None
    follow_up_count: int
    max_follow_ups: int
    next_action: str
    answers: dict[str, dict[str, Any]]
    messages: list[dict[str, Any]]
    is_complete: bool
    progress: ConversationProgressView
    last_analysis: Optional[dict[str, Any]] = None
    created_at: str
    updated_at: str
    completed_at: Optional[str] = None


# --- AI Survey Creator API request schemas ---


class SurveyCreatorGenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=2000)
    preferred_languages: list[str] = Field(default_factory=lambda: ["en-IN"])


class SurveyCreatorRefineRequest(BaseModel):
    current_draft: dict[str, Any]
    instruction: str = Field(..., min_length=1, max_length=1500)


class SurveyCreatorSaveDraftRequest(BaseModel):
    draft_id: Optional[str] = Field(default=None, max_length=64)
    draft: dict[str, Any]
    conversation_history: list[dict[str, Any]] = Field(default_factory=list)


class SurveyCreatorPublishRequest(BaseModel):
    draft_id: Optional[str] = Field(default=None, max_length=64)
    draft: dict[str, Any]
    approved: bool = Field(
        default=False,
        description="Must be explicitly true to publish an AI-generated survey.",
    )
