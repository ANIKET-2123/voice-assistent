"""VoiceSathi FastAPI Application – Phase 1: Speech Recognition."""

from __future__ import annotations

import logging
import time
import uuid
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, File, Form, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

from app.config import (
    ALLOWED_AUDIO_MIME_TYPES,
    ALLOWED_TRANSCRIPTION_MODES,
    ALLOWED_TTS_AUDIO_CODECS,
    EXTENSION_TO_MIME,
    SUPPORTED_LANGUAGES,
    TTS_SPEAKERS,
    TTS_SUPPORTED_LANGUAGES,
    Settings,
    get_settings,
)
from app.database import (
    DatabaseError,
    DatabaseManager,
    SQLiteAnswerRepository,
    SQLiteMessageRepository,
    SQLiteSessionRepository,
    SQLiteSurveyRepository,
    run_migrations,
)
from app.schemas import (
    ActiveQuestionView,
    ActiveSessionsResponse,
    ConversationLanguageSwitchRequest,
    ConversationProgressView,
    ConversationRespondRequest,
    ConversationResponse,
    ConversationStartRequest,
    DetailedHealthResponse,
    ErrorResponse,
    LanguageOption,
    PaginatedHistoryResponse,
    PaginatedResponsesResponse,
    RootHealthResponse,
    SurveyCreateRequest,
    SurveyCreatorGenerateRequest,
    SurveyCreatorPublishRequest,
    SurveyCreatorRefineRequest,
    SurveyCreatorSaveDraftRequest,
    SurveyStatusRequest,
    SurveySummaryResponse,
    SurveyUpdateRequest,
    TTSRequest,
    TTSResponse,
    TTSSpeakerOption,
    TranscriptionResponse,
)
from app.services import SpeechToTextProvider, TextToSpeechProvider
from app.services.language_manager import (
    LanguageMetadata,
    list_languages as list_registered_languages,
    recommend_speaker_for_language,
    validate_tts_language_speaker,
)
from app.services.analytics import (
    AnalyticsFilterError,
    AnalyticsService,
    resolve_analytics_filters,
)
from app.services.survey_creator import (
    GeneratedSurveyDraft,
    SurveyCreatorMessage,
    SurveyCreatorService,
)
from app.services.conversation import (
    ConversationEngine,
    ConversationError,
    ConversationSession,
    ConversationState,
    LLMProvider,
    LLMProviderError,
    ResponseAnalyzer,
    SarvamLLMProvider,
    SurveyConfig,
    SurveyError,
    SurveyManager,
    SurveyQuestion,
    build_default_public_transit_survey,
)
from app.services.sarvam_stt import SarvamSTTError, SarvamSTTService
from app.services.sarvam_tts import SarvamTTSError, SarvamTTSService


def _configure_logging(level_name: str) -> None:
    level = getattr(logging, level_name.upper(), logging.INFO)
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )


def _error_response(
    *,
    status_code: int,
    code: str,
    message: str,
    request_id: Optional[str] = None,
    details: Optional[object] = None,
) -> JSONResponse:
    payload = ErrorResponse(
        error={
            "code": code,
            "message": message,
            "request_id": request_id,
            "details": details,
        }
    )
    return JSONResponse(status_code=status_code, content=payload.model_dump())


def normalize_audio_metadata(
    raw_content_type: Optional[str],
    raw_filename: Optional[str],
) -> tuple[str, str]:
    """Validate and normalize uploaded audio MIME type and filename.

    Browser MediaRecorder often emits codec parameters such as
    ``audio/webm;codecs=opus`` or ``audio/mp4;codecs=mp4a.40.2``.
    We strip parameters before validation and forward the canonical MIME type
    along with a matching extension to Sarvam AI.
    """
    base_mime = (raw_content_type or "").split(";", 1)[0].strip().lower()
    ext = Path(raw_filename or "").suffix.lower()

    if base_mime in {"", "application/octet-stream"} and ext in EXTENSION_TO_MIME:
        base_mime = EXTENSION_TO_MIME[ext]

    if base_mime not in ALLOWED_AUDIO_MIME_TYPES:
        raise SarvamSTTError(
            status_code=415,
            code="UNSUPPORTED_MEDIA_TYPE",
            message=(
                f"Unsupported audio format '{base_mime or 'unknown'}'. "
                "Supported formats include WebM, WAV, MP3, OGG, OPUS, M4A, MP4, AAC, FLAC, AIFF, AMR, WMA, and PCM."
            ),
        )

    canonical_ext = ALLOWED_AUDIO_MIME_TYPES[base_mime]
    # Forward video/webm as audio/webm when audio-only container is sent by Chromium/Safari
    forwarded_mime = "audio/webm" if base_mime == "video/webm" else base_mime
    safe_stem = Path(raw_filename or "recording").stem
    safe_stem = "".join(ch for ch in safe_stem if ch.isalnum() or ch in ("-", "_")) or "recording"
    safe_filename = f"{safe_stem[:48]}{ext if ext in EXTENSION_TO_MIME else canonical_ext}"
    return forwarded_mime, safe_filename


def get_stt_service(settings: Settings = Depends(get_settings)) -> SpeechToTextProvider:
    """Dependency factory for the active Speech-to-Text provider."""
    return SarvamSTTService(settings=settings)


def get_tts_service(settings: Settings = Depends(get_settings)) -> TextToSpeechProvider:
    """Dependency factory for the active Text-to-Speech provider."""
    return SarvamTTSService(settings=settings)


def get_llm_provider(settings: Settings = Depends(get_settings)) -> LLMProvider:
    """Dependency factory for the interchangeable LLM provider."""
    return SarvamLLMProvider(settings=settings)


def _build_conversation_response(
    session: ConversationSession, survey: SurveyConfig
) -> ConversationResponse:
    total = len(survey.questions)
    active_q_view: Optional[ActiveQuestionView] = None
    max_follow_ups = 0
    if 0 <= session.current_question_index < total and session.current_question_id:
        q = survey.questions[session.current_question_index]
        max_follow_ups = q.max_follow_ups
        active_q_view = ActiveQuestionView(
            id=q.id,
            text=q.text_for_language(session.language_code),
            type=q.type.value,
            required=q.required,
            options=q.options_for_language(session.language_code),
            canonical_options=q.options,
            localized_fallback=not q.is_localized_for(session.language_code),
            max_follow_ups=q.max_follow_ups,
            index=session.current_question_index,
            total=total,
        )

    is_complete = session.state == ConversationState.COMPLETED
    answered_count = len(session.answers)
    percent = 100 if is_complete else (int((answered_count / total) * 100) if total else 0)

    return ConversationResponse(
        session_id=session.session_id,
        survey_id=session.survey_id,
        survey_title=survey.title_for_language(session.language_code),
        language_code=session.language_code,
        preferred_language=session.language_code,
        participant_name=session.participant_name,
        detected_language=session.detected_language,
        detected_language_confidence=session.detected_language_confidence,
        is_code_mixed=session.is_code_mixed_last_turn,
        language_fallback_used=not survey.is_localized_for(session.language_code),
        language_switch_message=session.last_language_switch_message,
        language_switch_history=session.language_switch_history,
        recommended_speaker=recommend_speaker_for_language(session.language_code),
        state=session.state.value,
        assistant_message=session.last_assistant_message,
        current_question_id=session.current_question_id,
        current_question=active_q_view,
        follow_up_count=session.follow_up_count,
        max_follow_ups=max_follow_ups,
        next_action=session.next_action.value,
        answers={k: v.model_dump() for k, v in session.answers.items()},
        messages=[m.model_dump() for m in session.messages],
        is_complete=is_complete,
        progress=ConversationProgressView(
            answered_count=answered_count,
            total_questions=total,
            current_index=min(session.current_question_index, max(total - 1, 0)),
            percent=percent,
        ),
        last_analysis=session.last_analysis.model_dump() if session.last_analysis else None,
        created_at=session.created_at,
        updated_at=session.updated_at,
        completed_at=session.completed_at,
    )


def create_app(settings_override: Optional[Settings] = None) -> FastAPI:
    """Application factory enabling clean configuration overrides for tests."""
    settings = settings_override or get_settings()
    _configure_logging(settings.log_level)
    logger = logging.getLogger("voicesathi.api")

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "VoiceSathi backend: Phase 1 Speech Recognition (Sarvam Saaras v4), "
            "Phase 2 AI Voice Generation (Sarvam Bulbul v4 Flash), and "
            "Phase 3 AI Survey Conversation Engine."
        ),
    )

    # Phase 5: Persistent SQLite storage with controlled schema migrations
    db_manager = DatabaseManager(settings.database_url)
    run_migrations(db_manager.engine)

    survey_repo = SQLiteSurveyRepository(db_manager)
    session_repo = SQLiteSessionRepository(db_manager)
    message_repo = SQLiteMessageRepository(db_manager)
    answer_repo = SQLiteAnswerRepository(db_manager)

    # Seed default sample survey idempotently if missing
    if survey_repo.get("public-transit-2026") is None:
        survey_repo.create(build_default_public_transit_survey())

    survey_manager = SurveyManager(survey_repo)
    analytics_service = AnalyticsService(
        db_manager=db_manager,
        abandoned_threshold_hours=settings.abandoned_threshold_hours,
        ai_insights_enabled=settings.enable_ai_insights,
    )
    survey_creator_service = SurveyCreatorService(
        db_manager=db_manager,
        survey_manager=survey_manager,
    )
    app.state.db_manager = db_manager
    app.state.analytics_service = analytics_service
    app.state.survey_creator_service = survey_creator_service

    def get_survey_manager() -> SurveyManager:
        return survey_manager

    def get_conversation_engine(
        llm_provider: LLMProvider = Depends(get_llm_provider),
    ) -> ConversationEngine:
        return ConversationEngine(
            survey_manager=survey_manager,
            session_repository=session_repo,
            response_analyzer=ResponseAnalyzer(llm_provider),
        )

    if settings_override is not None:
        app.dependency_overrides[get_settings] = lambda: settings_override

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-Request-ID"],
    )

    @app.exception_handler(SarvamSTTError)
    async def handle_sarvam_error(_request: Request, exc: SarvamSTTError) -> JSONResponse:
        return _error_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
            request_id=exc.request_id,
        )

    @app.exception_handler(SarvamTTSError)
    async def handle_sarvam_tts_error(_request: Request, exc: SarvamTTSError) -> JSONResponse:
        return _error_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
            request_id=exc.request_id,
        )

    @app.exception_handler(SurveyError)
    async def handle_survey_error(_request: Request, exc: SurveyError) -> JSONResponse:
        return _error_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
        )

    @app.exception_handler(ConversationError)
    async def handle_conversation_error(_request: Request, exc: ConversationError) -> JSONResponse:
        return _error_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
        )

    @app.exception_handler(LLMProviderError)
    async def handle_llm_error(_request: Request, exc: LLMProviderError) -> JSONResponse:
        return _error_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
            request_id=exc.request_id,
        )

    @app.exception_handler(DatabaseError)
    async def handle_database_error(_request: Request, exc: DatabaseError) -> JSONResponse:
        return _error_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
        )

    @app.exception_handler(AnalyticsFilterError)
    async def handle_analytics_filter_error(
        _request: Request, exc: AnalyticsFilterError
    ) -> JSONResponse:
        return _error_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        return _error_response(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Invalid request parameters.",
            details=exc.errors(),
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled backend exception: %s", type(exc).__name__)
        return _error_response(
            status_code=500,
            code="INTERNAL_SERVER_ERROR",
            message="An unexpected server error occurred.",
        )

    @app.get("/", response_model=RootHealthResponse, tags=["Health"])
    async def root_health(cfg: Settings = Depends(get_settings)) -> RootHealthResponse:
        """Lightweight liveness check."""
        return RootHealthResponse(
            status="ok",
            service="voicesathi-api",
            phase=cfg.phase,
            version=cfg.app_version,
        )

    @app.get("/api/health", response_model=DetailedHealthResponse, tags=["Health"])
    async def api_health(cfg: Settings = Depends(get_settings)) -> DetailedHealthResponse:
        """Backend and configuration readiness check (never exposes credentials)."""
        return DetailedHealthResponse(
            status="ok" if cfg.is_sarvam_configured else "degraded",
            service="voicesathi-api",
            version=cfg.app_version,
            phase=cfg.phase,
            environment=cfg.app_env,
            sarvam_configured=cfg.is_sarvam_configured,
            stt_model=cfg.sarvam_stt_model,
            max_audio_size_bytes=cfg.max_audio_size_bytes,
            max_recording_seconds=cfg.max_recording_seconds,
            supported_languages=[
                LanguageOption(code=code, name=name)
                for code, name in SUPPORTED_LANGUAGES.items()
            ],
            supported_modes=sorted(ALLOWED_TRANSCRIPTION_MODES),
            tts_model=cfg.sarvam_tts_model,
            tts_default_speaker=cfg.tts_default_speaker,
            tts_default_format=cfg.tts_default_codec,
            tts_max_text_length=cfg.tts_max_text_length,
            tts_supported_languages=[
                LanguageOption(code=code, name=name)
                for code, name in TTS_SUPPORTED_LANGUAGES.items()
            ],
            tts_speakers=[
                TTSSpeakerOption(**entry) for entry in TTS_SPEAKERS
            ] + [
                TTSSpeakerOption(
                    id=extra_id,
                    name=extra_id,
                    style="Custom",
                    recommended_language="en-IN",
                    description="Configured via SARVAM_TTS_EXTRA_SPEAKERS.",
                )
                for extra_id in cfg.sarvam_tts_extra_speakers
                if extra_id not in {entry["id"] for entry in TTS_SPEAKERS}
            ],
            tts_supported_formats=sorted(ALLOWED_TTS_AUDIO_CODECS.keys()),
            llm_configured=cfg.is_llm_configured,
            llm_model=cfg.llm_model,
            database_ok=db_manager.ping(),
            database_engine="sqlite" if cfg.database_url.startswith("sqlite") else "sqlalchemy",
        )

    @app.post(
        "/api/transcribe",
        response_model=TranscriptionResponse,
        responses={
            400: {"model": ErrorResponse},
            413: {"model": ErrorResponse},
            415: {"model": ErrorResponse},
            422: {"model": ErrorResponse},
            429: {"model": ErrorResponse},
            502: {"model": ErrorResponse},
            503: {"model": ErrorResponse},
            504: {"model": ErrorResponse},
        },
        tags=["Speech Recognition"],
    )
    async def transcribe_audio(
        file: UploadFile = File(..., description="Audio recording file up to 29 seconds."),
        language_code: str = Form(
            "unknown",
            description="BCP-47 language code or 'unknown' for automatic detection.",
        ),
        mode: str = Form(
            "transcribe",
            description="Transcription mode: 'transcribe' (native script) or 'codemix'.",
        ),
        cfg: Settings = Depends(get_settings),
        stt_service: SpeechToTextProvider = Depends(get_stt_service),
    ) -> TranscriptionResponse:
        """Validate uploaded audio, forward to Sarvam Saaras v4, and return transcript."""
        correlation_id = f"vs-{uuid.uuid4().hex[:12]}"
        started_at = time.perf_counter()

        normalized_lang = language_code.strip() or "unknown"
        if normalized_lang not in SUPPORTED_LANGUAGES:
            return _error_response(
                status_code=400,
                code="UNSUPPORTED_LANGUAGE",
                message=f"Unsupported language code '{normalized_lang}'.",
                request_id=correlation_id,
            )

        normalized_mode = mode.strip().lower() or "transcribe"
        if normalized_mode not in ALLOWED_TRANSCRIPTION_MODES:
            return _error_response(
                status_code=400,
                code="UNSUPPORTED_MODE",
                message=(
                    f"Unsupported transcription mode '{normalized_mode}'. "
                    "Phase 1 supports 'transcribe' and 'codemix'."
                ),
                request_id=correlation_id,
            )

        try:
            forwarded_mime, safe_filename = normalize_audio_metadata(
                raw_content_type=file.content_type,
                raw_filename=file.filename,
            )
        except SarvamSTTError as exc:
            exc.request_id = correlation_id
            raise

        # Read at most max_audio_size_bytes + 1 so oversized uploads are rejected safely
        try:
            audio_bytes = await file.read(cfg.max_audio_size_bytes + 1)
        finally:
            await file.close()

        if len(audio_bytes) == 0:
            raise SarvamSTTError(
                status_code=400,
                code="EMPTY_AUDIO",
                message="The uploaded audio recording is empty. Please record again and speak clearly.",
                request_id=correlation_id,
            )

        if len(audio_bytes) > cfg.max_audio_size_bytes:
            max_mb = cfg.max_audio_size_bytes / (1024 * 1024)
            raise SarvamSTTError(
                status_code=413,
                code="FILE_TOO_LARGE",
                message=f"Audio file exceeds the maximum allowed size of {max_mb:.1f} MB.",
                request_id=correlation_id,
            )

        result = await stt_service.transcribe(
            audio_bytes=audio_bytes,
            filename=safe_filename,
            content_type=forwarded_mime,
            language_code=normalized_lang,
            mode=normalized_mode,
            correlation_id=correlation_id,
        )

        elapsed_ms = int((time.perf_counter() - started_at) * 1000)
        detected_name = (
            SUPPORTED_LANGUAGES.get(result.language_code, result.language_code)
            if result.language_code
            else None
        )

        logger.info(
            "Transcription completed correlation_id=%s request_id=%s detected_lang=%s elapsed_ms=%d",
            correlation_id,
            result.request_id,
            result.language_code,
            elapsed_ms,
        )

        return TranscriptionResponse(
            request_id=result.request_id,
            transcript=result.transcript,
            language_code=result.language_code,
            language_name=detected_name,
            language_probability=result.language_probability,
            mode=result.mode,
            model=result.model,
            audio_format=forwarded_mime,
            audio_size_bytes=len(audio_bytes),
            processing_time_ms=elapsed_ms,
        )

    @app.post(
        "/api/tts",
        response_model=TTSResponse,
        responses={
            400: {"model": ErrorResponse},
            422: {"model": ErrorResponse},
            429: {"model": ErrorResponse},
            502: {"model": ErrorResponse},
            503: {"model": ErrorResponse},
            504: {"model": ErrorResponse},
        },
        tags=["Voice Generation"],
    )
    async def synthesize_speech(
        payload: TTSRequest,
        cfg: Settings = Depends(get_settings),
        tts_service: TextToSpeechProvider = Depends(get_tts_service),
    ) -> TTSResponse:
        """Validate TTS request, generate audio via Bulbul v4 Flash, and return in-memory audio."""
        correlation_id = f"vs-tts-{uuid.uuid4().hex[:12]}"
        started_at = time.perf_counter()

        clean_text = payload.text.strip()
        if not clean_text:
            raise SarvamTTSError(
                status_code=400,
                code="EMPTY_TEXT",
                message="Please enter text to generate speech.",
                request_id=correlation_id,
            )

        if len(clean_text) > cfg.tts_max_text_length:
            raise SarvamTTSError(
                status_code=400,
                code="TEXT_TOO_LONG",
                message=(
                    f"Input text exceeds the maximum allowed length of "
                    f"{cfg.tts_max_text_length} characters."
                ),
                request_id=correlation_id,
            )

        normalized_lang = payload.language_code.strip()
        normalized_speaker = payload.speaker.strip()
        is_compatible, compat_error = validate_tts_language_speaker(
            language_code=normalized_lang,
            speaker_id=normalized_speaker,
            allowed_speaker_ids=cfg.allowed_tts_speaker_ids,
        )
        if not is_compatible:
            is_lang_err = normalized_lang not in TTS_SUPPORTED_LANGUAGES
            raise SarvamTTSError(
                status_code=400,
                code="UNSUPPORTED_LANGUAGE" if is_lang_err else "INVALID_SPEAKER",
                message=compat_error or "Incompatible TTS language and speaker.",
                request_id=correlation_id,
            )

        normalized_codec = (payload.output_format or cfg.tts_default_codec).strip().lower()
        if normalized_codec not in ALLOWED_TTS_AUDIO_CODECS:
            raise SarvamTTSError(
                status_code=400,
                code="UNSUPPORTED_AUDIO_FORMAT",
                message=(
                    f"Unsupported audio format '{normalized_codec}'. "
                    f"Supported formats: {', '.join(sorted(ALLOWED_TTS_AUDIO_CODECS.keys()))}."
                ),
                request_id=correlation_id,
            )

        result = await tts_service.synthesize(
            text=clean_text,
            language_code=normalized_lang,
            speaker=normalized_speaker,
            output_format=normalized_codec,
            pace=payload.pace,
            correlation_id=correlation_id,
        )

        elapsed_ms = int((time.perf_counter() - started_at) * 1000)

        logger.info(
            "TTS completed correlation_id=%s request_id=%s lang=%s speaker=%s codec=%s bytes=%d elapsed_ms=%d",
            correlation_id,
            result.request_id,
            result.language_code,
            result.speaker,
            result.audio_format,
            len(result.audio_bytes),
            elapsed_ms,
        )

        return TTSResponse(
            request_id=result.request_id,
            audio_base64=result.audio_base64,
            audio_format=result.audio_format,
            mime_type=result.mime_type,
            sample_rate=result.sample_rate,
            audio_size_bytes=len(result.audio_bytes),
            model=result.model,
            speaker=result.speaker,
            language_code=result.language_code,
            language_name=TTS_SUPPORTED_LANGUAGES[result.language_code],
            text_length=len(clean_text),
            pace=result.pace,
            processing_time_ms=elapsed_ms,
        )

    # --- Phase 4: Centralized Language Registry ---

    @app.get(
        "/api/languages",
        response_model=list[LanguageMetadata],
        tags=["Languages"],
    )
    async def list_languages() -> list[LanguageMetadata]:
        """Return centralized language registry with STT/TTS/localization matrix."""
        return list_registered_languages()

    # --- Phase 3: Surveys & AI Survey Conversation Engine ---

    @app.post(
        "/api/surveys",
        response_model=SurveyConfig,
        status_code=201,
        responses={400: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
        tags=["Surveys"],
    )
    async def create_survey(
        payload: SurveyCreateRequest,
        manager: SurveyManager = Depends(get_survey_manager),
    ) -> SurveyConfig:
        """Create a new configurable survey."""
        parsed_questions = [SurveyQuestion.model_validate(q) for q in payload.questions]
        return manager.create_survey(
            survey_id=payload.id,
            title=payload.title,
            description=payload.description,
            supported_languages=payload.supported_languages,
            welcome_message=payload.welcome_message,
            completion_message=payload.completion_message,
            localized_title=payload.localized_title,
            localized_description=payload.localized_description,
            localized_welcome=payload.localized_welcome,
            localized_completion=payload.localized_completion,
            questions=parsed_questions,
        )

    @app.get(
        "/api/surveys",
        response_model=list[SurveySummaryResponse],
        tags=["Surveys"],
    )
    async def list_surveys(
        active_only: bool = Query(default=False),
        manager: SurveyManager = Depends(get_survey_manager),
    ) -> list[SurveySummaryResponse]:
        """List available surveys (optionally active only)."""
        counts = survey_repo.count_sessions_by_survey()
        return [
            SurveySummaryResponse(
                id=s.id,
                title=s.title,
                description=s.description,
                supported_languages=s.supported_languages,
                question_count=len(s.questions),
                version=s.version,
                is_active=s.is_active,
                session_count=counts.get(s.id, 0),
                created_at=s.created_at,
                updated_at=s.updated_at,
            )
            for s in manager.list_surveys(active_only=active_only)
        ]

    @app.put(
        "/api/surveys/{survey_id}",
        response_model=SurveyConfig,
        responses={400: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
        tags=["Surveys"],
    )
    async def update_survey(
        survey_id: str,
        payload: SurveyUpdateRequest,
        manager: SurveyManager = Depends(get_survey_manager),
    ) -> SurveyConfig:
        """Update survey definition (bumps version; active sessions retain their snapshot)."""
        parsed_questions = [SurveyQuestion.model_validate(q) for q in payload.questions]
        return manager.update_survey(
            survey_id=survey_id,
            title=payload.title,
            description=payload.description,
            supported_languages=payload.supported_languages,
            welcome_message=payload.welcome_message,
            completion_message=payload.completion_message,
            localized_title=payload.localized_title,
            localized_description=payload.localized_description,
            localized_welcome=payload.localized_welcome,
            localized_completion=payload.localized_completion,
            questions=parsed_questions,
        )

    @app.patch(
        "/api/surveys/{survey_id}/status",
        response_model=SurveyConfig,
        responses={404: {"model": ErrorResponse}},
        tags=["Surveys"],
    )
    async def update_survey_status(
        survey_id: str,
        payload: SurveyStatusRequest,
        manager: SurveyManager = Depends(get_survey_manager),
    ) -> SurveyConfig:
        """Activate or deactivate a survey."""
        return manager.set_survey_active(survey_id, payload.is_active)

    @app.delete(
        "/api/surveys/{survey_id}",
        status_code=204,
        responses={404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
        tags=["Surveys"],
    )
    async def delete_survey(
        survey_id: str,
        manager: SurveyManager = Depends(get_survey_manager),
    ) -> Response:
        """Delete a survey only when no sessions reference it."""
        manager.delete_survey(survey_id)
        return Response(status_code=204)

    @app.get(
        "/api/surveys/{survey_id}/responses",
        response_model=PaginatedResponsesResponse,
        responses={404: {"model": ErrorResponse}},
        tags=["Surveys"],
    )
    async def list_survey_responses(
        survey_id: str,
        limit: int = Query(default=50, ge=1, le=500),
        offset: int = Query(default=0, ge=0),
        completed_only: bool = Query(default=False),
        manager: SurveyManager = Depends(get_survey_manager),
    ) -> PaginatedResponsesResponse:
        """Retrieve paginated structured responses for a survey."""
        manager.get_survey(survey_id)
        items, total = answer_repo.list_by_survey(
            survey_id, limit=limit, offset=offset, completed_only=completed_only
        )
        return PaginatedResponsesResponse(
            survey_id=survey_id,
            items=items,
            total=total,
            limit=limit,
            offset=offset,
        )

    @app.get(
        "/api/surveys/{survey_id}/export",
        responses={404: {"model": ErrorResponse}},
        tags=["Surveys"],
    )
    async def export_survey_csv(
        survey_id: str,
        manager: SurveyManager = Depends(get_survey_manager),
    ) -> Response:
        """Export survey responses as UTF-8 with BOM CSV preserving Indic Unicode scripts."""
        manager.get_survey(survey_id)
        csv_bytes = answer_repo.export_survey_csv(survey_id)
        safe_id = "".join(ch for ch in survey_id if ch.isalnum() or ch in ("-", "_")) or "survey"
        return Response(
            content=csv_bytes,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="voicesathi-{safe_id}-responses.csv"'
            },
        )

    @app.get(
        "/api/surveys/{survey_id}",
        response_model=SurveyConfig,
        responses={404: {"model": ErrorResponse}},
        tags=["Surveys"],
    )
    async def get_survey(
        survey_id: str,
        manager: SurveyManager = Depends(get_survey_manager),
    ) -> SurveyConfig:
        """Retrieve a full survey configuration."""
        return manager.get_survey(survey_id)

    @app.post(
        "/api/conversations/start",
        response_model=ConversationResponse,
        status_code=201,
        responses={400: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
        tags=["Conversations"],
    )
    async def start_conversation(
        payload: ConversationStartRequest,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> ConversationResponse:
        """Start a new survey conversation session."""
        session, survey = engine.start_session(
            survey_id=payload.survey_id,
            language_code=payload.language_code,
            participant_name=payload.participant_name,
        )
        return _build_conversation_response(session, survey)

    @app.post(
        "/api/conversations/{session_id}/respond",
        response_model=ConversationResponse,
        responses={
            400: {"model": ErrorResponse},
            404: {"model": ErrorResponse},
            409: {"model": ErrorResponse},
            429: {"model": ErrorResponse},
            502: {"model": ErrorResponse},
            503: {"model": ErrorResponse},
            504: {"model": ErrorResponse},
        },
        tags=["Conversations"],
    )
    async def respond_to_conversation(
        session_id: str,
        payload: ConversationRespondRequest,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> ConversationResponse:
        """Submit a participant's transcribed or typed response."""
        session, survey = await engine.respond(
            session_id=session_id,
            participant_text=payload.response_text,
            stt_language_code=payload.detected_language,
            stt_language_confidence=payload.detected_language_confidence,
        )
        return _build_conversation_response(session, survey)

    @app.post(
        "/api/conversations/{session_id}/language",
        response_model=ConversationResponse,
        responses={
            400: {"model": ErrorResponse},
            404: {"model": ErrorResponse},
            409: {"model": ErrorResponse},
        },
        tags=["Conversations"],
    )
    async def switch_conversation_language(
        session_id: str,
        payload: ConversationLanguageSwitchRequest,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> ConversationResponse:
        """Switch the active session's preferred language while preserving history and answers."""
        session, survey = engine.switch_language(
            session_id=session_id,
            target_language=payload.language_code,
            reason="api_switch",
        )
        return _build_conversation_response(session, survey)

    # Register static `/active` route BEFORE parameterized `/{session_id}`!
    @app.get(
        "/api/conversations/active",
        response_model=ActiveSessionsResponse,
        tags=["Conversations"],
    )
    async def list_active_conversations(
        limit: int = Query(default=50, ge=1, le=200),
        offset: int = Query(default=0, ge=0),
    ) -> ActiveSessionsResponse:
        """List active and interrupted (incomplete) sessions available to resume."""
        items, total = session_repo.list_active(limit=limit, offset=offset)
        return ActiveSessionsResponse(items=items, total=total, limit=limit, offset=offset)

    @app.get(
        "/api/conversations/{session_id}",
        response_model=ConversationResponse,
        responses={404: {"model": ErrorResponse}},
        tags=["Conversations"],
    )
    async def get_conversation(
        session_id: str,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> ConversationResponse:
        """Retrieve current conversation session state and collected answers."""
        session, survey = engine.get_session_with_survey(session_id)
        return _build_conversation_response(session, survey)

    @app.post(
        "/api/conversations/{session_id}/resume",
        response_model=ConversationResponse,
        responses={404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
        tags=["Conversations"],
    )
    async def resume_conversation(
        session_id: str,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> ConversationResponse:
        """Resume an incomplete or interrupted survey session from its persisted state."""
        session, survey = engine.resume_session(session_id)
        return _build_conversation_response(session, survey)

    @app.get(
        "/api/conversations/{session_id}/history",
        response_model=PaginatedHistoryResponse,
        responses={404: {"model": ErrorResponse}},
        tags=["Conversations"],
    )
    async def get_conversation_history(
        session_id: str,
        limit: int = Query(default=100, ge=1, le=500),
        offset: int = Query(default=0, ge=0),
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> PaginatedHistoryResponse:
        """Retrieve paginated ordered message history for a session."""
        engine.get_session_with_survey(session_id)
        messages, total = message_repo.list_by_session(session_id, limit=limit, offset=offset)
        return PaginatedHistoryResponse(
            session_id=session_id,
            items=[m.model_dump() for m in messages],
            total=total,
            limit=limit,
            offset=offset,
        )

    @app.get(
        "/api/conversations/{session_id}/answers",
        responses={404: {"model": ErrorResponse}},
        tags=["Conversations"],
    )
    async def get_conversation_answers(
        session_id: str,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> dict:
        """Retrieve all persisted structured answers for a session."""
        engine.get_session_with_survey(session_id)
        answers = answer_repo.list_by_session(session_id)
        return {
            "session_id": session_id,
            "total": len(answers),
            "items": [a.model_dump() for a in answers],
        }

    @app.post(
        "/api/conversations/{session_id}/repeat",
        response_model=ConversationResponse,
        responses={
            400: {"model": ErrorResponse},
            404: {"model": ErrorResponse},
            409: {"model": ErrorResponse},
        },
        tags=["Conversations"],
    )
    async def repeat_conversation_question(
        session_id: str,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> ConversationResponse:
        """Repeat the current survey question."""
        session, survey = engine.repeat_question(session_id=session_id)
        return _build_conversation_response(session, survey)

    @app.post(
        "/api/conversations/{session_id}/skip",
        response_model=ConversationResponse,
        responses={
            400: {"model": ErrorResponse},
            404: {"model": ErrorResponse},
            409: {"model": ErrorResponse},
        },
        tags=["Conversations"],
    )
    async def skip_conversation_question(
        session_id: str,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> ConversationResponse:
        """Skip the current question when permitted (optional questions)."""
        session, survey = engine.skip_question(session_id=session_id)
        return _build_conversation_response(session, survey)

    @app.post(
        "/api/conversations/{session_id}/complete",
        response_model=ConversationResponse,
        responses={
            400: {"model": ErrorResponse},
            404: {"model": ErrorResponse},
        },
        tags=["Conversations"],
    )
    async def complete_conversation(
        session_id: str,
        engine: ConversationEngine = Depends(get_conversation_engine),
    ) -> ConversationResponse:
        """Complete a survey session once all required questions are answered."""
        session, survey = engine.complete_session(session_id=session_id)
        return _build_conversation_response(session, survey)

    # --- Phase 6: Analytics Dashboard & Survey Intelligence ---

    @app.get("/api/analytics/overview", tags=["Analytics"])
    async def analytics_overview(
        preset: str = Query(default="30d"),
        date_from: Optional[str] = Query(default=None),
        date_to: Optional[str] = Query(default=None),
        language_code: Optional[str] = Query(default=None),
        session_status: Optional[str] = Query(default="all"),
    ) -> dict:
        """Platform-level survey KPIs derived strictly from SQLite records."""
        filters = resolve_analytics_filters(
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            language_code=language_code,
            session_status=session_status,
        )
        return analytics_service.get_overview(filters)

    @app.get("/api/analytics/trends", tags=["Analytics"])
    async def analytics_trends(
        survey_id: Optional[str] = Query(default=None),
        preset: str = Query(default="30d"),
        date_from: Optional[str] = Query(default=None),
        date_to: Optional[str] = Query(default=None),
        language_code: Optional[str] = Query(default=None),
        session_status: Optional[str] = Query(default="all"),
    ) -> dict:
        """Daily UTC session start, completion, and response volume trends."""
        filters = resolve_analytics_filters(
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            language_code=language_code,
            session_status=session_status,
        )
        return analytics_service.get_trends(filters, survey_id=survey_id)

    @app.get("/api/analytics/languages", tags=["Analytics"])
    async def analytics_languages(
        survey_id: Optional[str] = Query(default=None),
        preset: str = Query(default="30d"),
        date_from: Optional[str] = Query(default=None),
        date_to: Optional[str] = Query(default=None),
        session_status: Optional[str] = Query(default="all"),
    ) -> dict:
        """Multilingual analytics: preferred vs original language, code-mixing, and switches."""
        filters = resolve_analytics_filters(
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            session_status=session_status,
        )
        return analytics_service.get_languages(filters, survey_id=survey_id)

    @app.get(
        "/api/analytics/surveys/{survey_id}/summary",
        responses={404: {"model": ErrorResponse}},
        tags=["Analytics"],
    )
    async def analytics_survey_summary(
        survey_id: str,
        preset: str = Query(default="30d"),
        date_from: Optional[str] = Query(default=None),
        date_to: Optional[str] = Query(default=None),
        language_code: Optional[str] = Query(default=None),
        session_status: Optional[str] = Query(default="all"),
        survey_version: Optional[int] = Query(default=None, ge=1),
    ) -> dict:
        """Survey-level summary metrics honoring version snapshots."""
        filters = resolve_analytics_filters(
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            language_code=language_code,
            session_status=session_status,
            survey_version=survey_version,
        )
        summary = analytics_service.get_survey_summary(survey_id, filters)
        if summary is None:
            raise SurveyError(
                status_code=404,
                code="SURVEY_NOT_FOUND",
                message=f"Survey '{survey_id}' was not found.",
            )
        return summary

    @app.get(
        "/api/analytics/surveys/{survey_id}/questions",
        responses={404: {"model": ErrorResponse}},
        tags=["Analytics"],
    )
    async def analytics_survey_questions(
        survey_id: str,
        preset: str = Query(default="30d"),
        date_from: Optional[str] = Query(default=None),
        date_to: Optional[str] = Query(default=None),
        language_code: Optional[str] = Query(default=None),
        session_status: Optional[str] = Query(default="all"),
        survey_version: Optional[int] = Query(default=None, ge=1),
    ) -> dict:
        """Snapshot-aware question-level completion, skip rates, and distributions."""
        filters = resolve_analytics_filters(
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            language_code=language_code,
            session_status=session_status,
            survey_version=survey_version,
        )
        result = analytics_service.get_survey_questions(survey_id, filters)
        if result is None:
            raise SurveyError(
                status_code=404,
                code="SURVEY_NOT_FOUND",
                message=f"Survey '{survey_id}' was not found.",
            )
        return result

    @app.get(
        "/api/analytics/surveys/{survey_id}/responses",
        responses={404: {"model": ErrorResponse}},
        tags=["Analytics"],
    )
    async def analytics_survey_responses(
        survey_id: str,
        preset: str = Query(default="30d"),
        date_from: Optional[str] = Query(default=None),
        date_to: Optional[str] = Query(default=None),
        language_code: Optional[str] = Query(default=None),
        session_status: Optional[str] = Query(default="all"),
        survey_version: Optional[int] = Query(default=None, ge=1),
        limit: int = Query(default=50, ge=1, le=500),
        offset: int = Query(default=0, ge=0),
    ) -> dict:
        """Paginated anonymized responses scoped by analytics filters."""
        filters = resolve_analytics_filters(
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            language_code=language_code,
            session_status=session_status,
            survey_version=survey_version,
        )
        result = analytics_service.get_survey_responses(
            survey_id, filters, limit=limit, offset=offset
        )
        if result is None:
            raise SurveyError(
                status_code=404,
                code="SURVEY_NOT_FOUND",
                message=f"Survey '{survey_id}' was not found.",
            )
        return result

    @app.get(
        "/api/analytics/surveys/{survey_id}/insights",
        responses={404: {"model": ErrorResponse}, 502: {"model": ErrorResponse}, 503: {"model": ErrorResponse}},
        tags=["Analytics"],
    )
    async def analytics_survey_insights(
        survey_id: str,
        preset: str = Query(default="30d"),
        date_from: Optional[str] = Query(default=None),
        date_to: Optional[str] = Query(default=None),
        language_code: Optional[str] = Query(default=None),
        session_status: Optional[str] = Query(default="all"),
        survey_version: Optional[int] = Query(default=None, ge=1),
        enable_ai: bool = Query(default=False),
        llm_provider: LLMProvider = Depends(get_llm_provider),
    ) -> dict:
        """Optional cached AI qualitative insights (strictly gated by ENABLE_AI_INSIGHTS)."""
        filters = resolve_analytics_filters(
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            language_code=language_code,
            session_status=session_status,
            survey_version=survey_version,
        )
        result = await analytics_service.get_survey_insights(
            survey_id,
            filters,
            llm_provider=llm_provider,
            enable_ai=enable_ai,
        )
        if result is None:
            raise SurveyError(
                status_code=404,
                code="SURVEY_NOT_FOUND",
                message=f"Survey '{survey_id}' was not found.",
            )
        return result

    # --- AI-Powered Survey Creation Assistant ---

    @app.post(
        "/api/survey-creator/generate",
        responses={400: {"model": ErrorResponse}, 502: {"model": ErrorResponse}, 503: {"model": ErrorResponse}, 504: {"model": ErrorResponse}},
        tags=["AI Survey Creator"],
    )
    async def survey_creator_generate(
        payload: SurveyCreatorGenerateRequest,
        llm_provider: LLMProvider = Depends(get_llm_provider),
    ) -> dict:
        """Generate a validated survey draft from natural language requirements."""
        correlation_id = f"vs-create-{uuid.uuid4().hex[:10]}"
        assistant_message, draft = await survey_creator_service.generate_draft(
            prompt=payload.prompt,
            preferred_languages=payload.preferred_languages,
            llm_provider=llm_provider,
            correlation_id=correlation_id,
        )
        return {
            "assistant_message": assistant_message,
            "draft": draft.model_dump(),
            "status": "draft",
        }

    @app.post(
        "/api/survey-creator/refine",
        responses={400: {"model": ErrorResponse}, 502: {"model": ErrorResponse}, 503: {"model": ErrorResponse}, 504: {"model": ErrorResponse}},
        tags=["AI Survey Creator"],
    )
    async def survey_creator_refine(
        payload: SurveyCreatorRefineRequest,
        llm_provider: LLMProvider = Depends(get_llm_provider),
    ) -> dict:
        """Iteratively refine an unpublished draft through natural conversation."""
        correlation_id = f"vs-refine-{uuid.uuid4().hex[:10]}"
        current = GeneratedSurveyDraft.model_validate(payload.current_draft)
        assistant_message, updated = await survey_creator_service.refine_draft(
            current_draft=current,
            instruction=payload.instruction,
            llm_provider=llm_provider,
            correlation_id=correlation_id,
        )
        return {
            "assistant_message": assistant_message,
            "draft": updated.model_dump(),
            "status": "draft",
        }

    @app.post(
        "/api/survey-creator/voice-input",
        responses={400: {"model": ErrorResponse}, 413: {"model": ErrorResponse}, 415: {"model": ErrorResponse}, 502: {"model": ErrorResponse}, 503: {"model": ErrorResponse}, 504: {"model": ErrorResponse}},
        tags=["AI Survey Creator"],
    )
    async def survey_creator_voice_input(
        file: UploadFile = File(...),
        language_code: str = Form("unknown"),
        cfg: Settings = Depends(get_settings),
        stt_service: SpeechToTextProvider = Depends(get_stt_service),
    ) -> dict:
        """Transcribe admin voice instructions reusing the existing STT service."""
        correlation_id = f"vs-sc-stt-{uuid.uuid4().hex[:10]}"
        forwarded_mime, safe_filename = normalize_audio_metadata(
            raw_content_type=file.content_type,
            raw_filename=file.filename,
        )
        try:
            audio_bytes = await file.read(cfg.max_audio_size_bytes + 1)
        finally:
            await file.close()
        if not audio_bytes:
            raise SarvamSTTError(
                status_code=400,
                code="EMPTY_AUDIO",
                message="The uploaded audio recording is empty.",
                request_id=correlation_id,
            )
        if len(audio_bytes) > cfg.max_audio_size_bytes:
            raise SarvamSTTError(
                status_code=413,
                code="FILE_TOO_LARGE",
                message="Audio recording exceeds maximum allowed size.",
                request_id=correlation_id,
            )
        res = await stt_service.transcribe(
            audio_bytes=audio_bytes,
            filename=safe_filename,
            content_type=forwarded_mime,
            language_code=language_code.strip() or "unknown",
            mode="codemix",
            correlation_id=correlation_id,
        )
        return {
            "request_id": res.request_id,
            "transcript": res.transcript,
            "language_code": res.language_code,
            "language_probability": res.language_probability,
        }

    @app.post("/api/survey-creator/save-draft", tags=["AI Survey Creator"])
    async def survey_creator_save_draft(
        payload: SurveyCreatorSaveDraftRequest,
    ) -> dict:
        """Save an unpublished survey draft inside the existing SQLite database."""
        draft = GeneratedSurveyDraft.model_validate(payload.draft)
        history = [SurveyCreatorMessage.model_validate(m) for m in payload.conversation_history]
        saved = survey_creator_service.save_draft(
            draft_id=payload.draft_id,
            draft=draft,
            conversation_history=history,
        )
        return saved.model_dump()

    @app.post(
        "/api/survey-creator/publish",
        responses={400: {"model": ErrorResponse}},
        tags=["AI Survey Creator"],
    )
    async def survey_creator_publish(
        payload: SurveyCreatorPublishRequest,
    ) -> dict:
        """Publish an AI-generated survey ONLY after explicit administrator approval."""
        draft = GeneratedSurveyDraft.model_validate(payload.draft)
        published = survey_creator_service.publish_draft(
            draft=draft,
            approved=payload.approved,
            draft_id=payload.draft_id,
        )
        return {
            "status": "published",
            "survey": published.model_dump(),
        }

    @app.get("/api/survey-creator/drafts", tags=["AI Survey Creator"])
    async def survey_creator_list_drafts() -> list[dict]:
        """List saved AI survey drafts from SQLite."""
        return [d.model_dump() for d in survey_creator_service.list_drafts()]

    return app


app = create_app()
