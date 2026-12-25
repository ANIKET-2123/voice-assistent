"""Controlled state-machine engine orchestrating VoiceSathi AI survey sessions."""

from __future__ import annotations

import logging
import uuid

from app.services.conversation.conversation_prompts import localized_ack
from app.services.conversation.conversation_state import (
    ConversationMessage,
    ConversationSession,
    ConversationState,
    NextAction,
    SessionRepository,
    StructuredAnswer,
    SurveyConfig,
    SurveyQuestion,
    utc_now_iso,
)
from app.services.conversation.response_analyzer import ResponseAnalyzer
from app.services.conversation.survey_manager import SurveyManager
from app.services.language_manager import (
    detect_language_switch_request,
    is_supported_language,
    reconcile_language_detection,
)

logger = logging.getLogger("voicesathi.conversation")


class ConversationError(Exception):
    """Structured domain exception for conversation session errors."""

    def __init__(self, *, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class ConversationEngine:
    """Drives sequential, stateful multilingual voice/text survey interviews."""

    def __init__(
        self,
        *,
        survey_manager: SurveyManager,
        session_repository: SessionRepository,
        response_analyzer: ResponseAnalyzer,
    ) -> None:
        self._surveys = survey_manager
        self._sessions = session_repository
        self._analyzer = response_analyzer

    def _require_session(self, session_id: str) -> tuple[ConversationSession, SurveyConfig]:
        session = self._sessions.get(session_id)
        if session is None:
            raise ConversationError(
                status_code=404,
                code="SESSION_NOT_FOUND",
                message=f"Conversation session '{session_id}' was not found.",
            )
        # Prefer immutable version snapshot attached at session creation so survey
        # edits never corrupt active or completed sessions.
        survey = (
            session.survey_snapshot
            if session.survey_snapshot is not None
            else self._surveys.get_survey(session.survey_id)
        )
        return session, survey

    def resume_session(self, session_id: str) -> tuple[ConversationSession, SurveyConfig]:
        """Restore an incomplete/interrupted session without altering answers or question index."""
        session, survey = self._require_session(session_id)
        if session.state == ConversationState.COMPLETED:
            raise ConversationError(
                status_code=409,
                code="SESSION_COMPLETED",
                message="This survey session is already completed and cannot be resumed.",
            )
        if session.state == ConversationState.ANALYZING:
            # Recover interrupted analysis turn safely back to LISTENING
            session.state = ConversationState.LISTENING
            session = self._sessions.save(session)
        return session, survey

    def _current_question(
        self, session: ConversationSession, survey: SurveyConfig
    ) -> SurveyQuestion | None:
        if 0 <= session.current_question_index < len(survey.questions):
            return survey.questions[session.current_question_index]
        return None

    def get_session_with_survey(
        self, session_id: str
    ) -> tuple[ConversationSession, SurveyConfig]:
        return self._require_session(session_id)

    def start_session(
        self,
        *,
        survey_id: str,
        language_code: str,
        participant_name: str | None = None,
    ) -> tuple[ConversationSession, SurveyConfig]:
        survey = self._surveys.get_survey(survey_id)
        if not survey.is_active:
            raise ConversationError(
                status_code=400,
                code="SURVEY_INACTIVE",
                message=f"Survey '{survey.id}' is currently inactive and not accepting new sessions.",
            )
        normalized_lang = language_code.strip()
        if (
            not is_supported_language(normalized_lang)
            or normalized_lang not in survey.supported_languages
        ):
            raise ConversationError(
                status_code=400,
                code="UNSUPPORTED_LANGUAGE",
                message=(
                    f"Language '{normalized_lang}' is not supported by survey '{survey.id}'."
                ),
            )

        clean_name = (participant_name or "").strip()[:120] or None
        if clean_name and clean_name.lower() in {"anonymous", "prefer not to say"}:
            clean_name = None

        session_id = f"conv-{uuid.uuid4().hex[:12]}"
        first_q = survey.questions[0]
        base_welcome = survey.welcome_for_language(normalized_lang)
        if clean_name:
            if normalized_lang == "hi-IN":
                welcome = f"नमस्ते {clean_name}! आपसे मिलकर खुशी हुई। {base_welcome}"
            elif normalized_lang == "kn-IN":
                welcome = f"ನಮಸ್ಕಾರ {clean_name}! ನಿಮ್ಮನ್ನು ಭೇಟಿಯಾಗಿ ಸಂತೋಷವಾಯಿತು. {base_welcome}"
            else:
                welcome = f"Nice to meet you, {clean_name}! {base_welcome}"
        else:
            welcome = base_welcome
        first_prompt = first_q.text_for_language(normalized_lang)
        assistant_message = f"{welcome}\n\n{first_prompt}"

        session = ConversationSession(
            session_id=session_id,
            survey_id=survey.id,
            survey_version=survey.version,
            survey_snapshot=survey.model_copy(deep=True),
            language_code=normalized_lang,
            participant_name=clean_name,
            state=ConversationState.GREETING,
            current_question_index=0,
            current_question_id=first_q.id,
            next_action=NextAction.WAIT_FOR_RESPONSE,
        )
        session.messages.append(
            ConversationMessage(
                role="assistant",
                text=welcome,
                state=ConversationState.GREETING,
                question_id=first_q.id,
            )
        )
        session.state = ConversationState.ASKING
        session.messages.append(
            ConversationMessage(
                role="assistant",
                text=first_prompt,
                state=ConversationState.ASKING,
                question_id=first_q.id,
            )
        )
        # Transition cleanly to LISTENING awaiting participant response
        session.state = ConversationState.LISTENING
        session.last_assistant_message = assistant_message
        session.last_prompt_type = "question"

        saved = self._sessions.create(session)
        logger.info(
            "Started survey conversation session_id=%s survey_id=%s lang=%s",
            saved.session_id,
            saved.survey_id,
            saved.language_code,
        )
        return saved, survey

    def switch_language(
        self,
        *,
        session_id: str,
        target_language: str,
        reason: str = "explicit_request",
    ) -> tuple[ConversationSession, SurveyConfig]:
        """Switch the session's preferred language without losing history or answers."""
        session, survey = self._require_session(session_id)
        if session.state == ConversationState.COMPLETED:
            raise ConversationError(
                status_code=409,
                code="SESSION_COMPLETED",
                message="Cannot switch language on a completed survey session.",
            )

        norm_target = target_language.strip()
        if (
            not is_supported_language(norm_target)
            or norm_target not in survey.supported_languages
        ):
            raise ConversationError(
                status_code=400,
                code="UNSUPPORTED_LANGUAGE",
                message=(
                    f"Language '{norm_target}' is not supported by survey '{survey.id}'."
                ),
            )

        previous_lang = session.language_code
        session.language_code = norm_target
        session.language_switch_history.append(
            {
                "from": previous_lang,
                "to": norm_target,
                "reason": reason,
                "timestamp": utc_now_iso(),
            }
        )
        ack = localized_ack(norm_target, "language_switched")
        session.last_language_switch_message = ack

        question = self._current_question(session, survey)
        if question is not None:
            q_text = question.text_for_language(norm_target)
            assistant_text = f"{ack}\n\n{q_text}"
        else:
            assistant_text = ack

        session.last_assistant_message = assistant_text
        session.last_prompt_type = "question"
        session.state = ConversationState.LISTENING
        session.next_action = NextAction.WAIT_FOR_RESPONSE
        session.messages.append(
            ConversationMessage(
                role="assistant",
                text=assistant_text,
                state=ConversationState.ASKING,
                question_id=session.current_question_id,
            )
        )
        logger.info(
            "Switched session language session_id=%s from=%s to=%s reason=%s",
            session.session_id,
            previous_lang,
            norm_target,
            reason,
        )
        return self._sessions.save(session), survey

    async def respond(
        self,
        *,
        session_id: str,
        participant_text: str,
        stt_language_code: str | None = None,
        stt_language_confidence: float | None = None,
    ) -> tuple[ConversationSession, SurveyConfig]:
        session, survey = self._require_session(session_id)
        if session.state == ConversationState.COMPLETED:
            raise ConversationError(
                status_code=409,
                code="SESSION_COMPLETED",
                message="This survey session is already completed.",
            )
        if session.state == ConversationState.FAILED:
            raise ConversationError(
                status_code=409,
                code="SESSION_FAILED",
                message="This survey session is in a failed state and cannot accept responses.",
            )

        question = self._current_question(session, survey)
        if question is None:
            return self._finalize_completion(session, survey), survey

        clean_text = participant_text.strip()
        is_last = session.current_question_index >= len(survey.questions) - 1
        correlation_id = f"vs-turn-{uuid.uuid4().hex[:10]}"

        # Deterministic explicit language-switch check (e.g., "Speak in Hindi", "Kannada please")
        explicit_switch = detect_language_switch_request(clean_text)
        if (
            explicit_switch
            and explicit_switch != session.language_code
            and explicit_switch in survey.supported_languages
            and len(clean_text.split()) <= 10
        ):
            session.messages.append(
                ConversationMessage(
                    role="participant",
                    text=clean_text,
                    state=ConversationState.LISTENING,
                    question_id=question.id,
                )
            )
            session.detected_language = explicit_switch
            session.detected_language_confidence = 0.99
            self._sessions.save(session)
            return self.switch_language(
                session_id=session.session_id,
                target_language=explicit_switch,
                reason="participant_utterance",
            )

        # Record participant turn (transient LLM errors leave session recoverable in LISTENING)
        session.state = ConversationState.ANALYZING
        session.messages.append(
            ConversationMessage(
                role="participant",
                text=clean_text or "[No speech detected]",
                state=ConversationState.LISTENING,
                question_id=question.id,
            )
        )

        analysis = await self._analyzer.analyze(
            session=session,
            question=question,
            participant_text=clean_text,
            is_last_question=is_last,
            correlation_id=correlation_id,
        )
        session.last_analysis = analysis

        # Reconcile STT + LLM language detection conservatively (never auto-switch on low confidence)
        detection = reconcile_language_detection(
            preferred_language=session.language_code,
            text=clean_text,
            stt_language_code=stt_language_code,
            stt_confidence=stt_language_confidence,
            llm_detected_language=analysis.detected_language,
            llm_confidence=analysis.confidence,
            llm_is_code_mixed=analysis.is_code_mixed,
        )
        session.detected_language = detection.detected_language
        session.detected_language_confidence = detection.confidence
        session.is_code_mixed_last_turn = detection.is_multilingual
        session.last_language_switch_message = None

        # Handle LLM-identified explicit language switch inside a longer utterance
        if (
            analysis.requested_language_switch
            and analysis.requested_language_switch != session.language_code
            and is_supported_language(analysis.requested_language_switch)
            and analysis.requested_language_switch in survey.supported_languages
        ):
            self._sessions.save(session)
            return self.switch_language(
                session_id=session.session_id,
                target_language=analysis.requested_language_switch,
                reason="llm_detected_request",
            )

        # Persist structured answer update whenever participant wasn't purely asking to skip
        existing_answer = session.answers.get(question.id)
        normalized_interp = (
            analysis.normalized_interpretation
            or analysis.answer_interpretation
        )
        if analysis.wants_to_skip and not question.required:
            session.answers[question.id] = StructuredAnswer(
                question_id=question.id,
                question_text=question.text,
                question_type=question.type,
                raw_response=clean_text,
                structured_value=None,
                interpretation=analysis.answer_interpretation or "Skipped by participant.",
                normalized_interpretation="Skipped by participant.",
                original_language=detection.detected_language,
                is_code_mixed=detection.is_multilingual,
                confidence=analysis.confidence,
                skipped=True,
                follow_ups_asked=session.follow_up_count,
            )
        elif clean_text:
            combined_raw = (
                f"{existing_answer.raw_response} | {clean_text}"
                if existing_answer and existing_answer.raw_response and not existing_answer.skipped
                else clean_text
            )
            session.answers[question.id] = StructuredAnswer(
                question_id=question.id,
                question_text=question.text,
                question_type=question.type,
                raw_response=combined_raw,
                structured_value=(
                    analysis.structured_answer
                    if analysis.structured_answer is not None
                    else (existing_answer.structured_value if existing_answer else None)
                ),
                interpretation=analysis.answer_interpretation,
                normalized_interpretation=normalized_interp,
                original_language=detection.detected_language,
                is_code_mixed=detection.is_multilingual,
                confidence=analysis.confidence,
                skipped=False,
                follow_ups_asked=session.follow_up_count,
            )

        # Follow-up / clarification path
        if (
            analysis.next_action in {NextAction.ASK_FOLLOW_UP, NextAction.ASK_CLARIFICATION}
            and analysis.suggested_follow_up
            and session.follow_up_count < question.max_follow_ups
        ):
            follow_up_text = analysis.suggested_follow_up.strip()
            session.follow_up_count += 1
            session.asked_follow_ups.setdefault(question.id, []).append(follow_up_text)
            session.state = ConversationState.FOLLOW_UP
            session.next_action = analysis.next_action
            session.last_assistant_message = follow_up_text
            session.last_prompt_type = "follow_up"
            session.messages.append(
                ConversationMessage(
                    role="assistant",
                    text=follow_up_text,
                    state=ConversationState.FOLLOW_UP,
                    question_id=question.id,
                )
            )
            # Ready to listen for the follow-up answer
            session.state = ConversationState.LISTENING
            saved = self._sessions.save(session)
            return saved, survey

        # Advance to next question or complete survey
        if not is_last:
            prefix = (
                f"{localized_ack(session.language_code, 'skipped')}\n\n"
                if analysis.wants_to_skip and not question.required
                else ""
            )
            return self._advance_to_next(session, survey, prefix=prefix), survey

        return self._finalize_completion(session, survey), survey

    def repeat_question(self, *, session_id: str) -> tuple[ConversationSession, SurveyConfig]:
        session, survey = self._require_session(session_id)
        if session.state == ConversationState.COMPLETED:
            raise ConversationError(
                status_code=409,
                code="SESSION_COMPLETED",
                message="This survey session is already completed.",
            )
        question = self._current_question(session, survey)
        if question is None:
            raise ConversationError(
                status_code=400,
                code="NO_ACTIVE_QUESTION",
                message="There is no active question to repeat.",
            )

        q_text = question.text_for_language(session.language_code)
        prompt = f"{localized_ack(session.language_code, 'repeat_prefix')}{q_text}"
        session.last_assistant_message = prompt
        session.last_prompt_type = "question"
        session.state = ConversationState.LISTENING
        session.next_action = NextAction.WAIT_FOR_RESPONSE
        session.messages.append(
            ConversationMessage(
                role="assistant",
                text=prompt,
                state=ConversationState.ASKING,
                question_id=question.id,
            )
        )
        return self._sessions.save(session), survey

    def skip_question(self, *, session_id: str) -> tuple[ConversationSession, SurveyConfig]:
        session, survey = self._require_session(session_id)
        if session.state == ConversationState.COMPLETED:
            raise ConversationError(
                status_code=409,
                code="SESSION_COMPLETED",
                message="This survey session is already completed.",
            )
        question = self._current_question(session, survey)
        if question is None:
            raise ConversationError(
                status_code=400,
                code="NO_ACTIVE_QUESTION",
                message="There is no active question to skip.",
            )

        if question.required:
            raise ConversationError(
                status_code=400,
                code="SKIP_NOT_ALLOWED",
                message=f"Question '{question.id}' is required and cannot be skipped.",
            )

        session.answers[question.id] = StructuredAnswer(
            question_id=question.id,
            question_text=question.text,
            question_type=question.type,
            raw_response="",
            structured_value=None,
            interpretation="Skipped by participant.",
            confidence=1.0,
            skipped=True,
            follow_ups_asked=session.follow_up_count,
        )

        prefix = f"{localized_ack(session.language_code, 'skipped')}\n\n"
        if session.current_question_index < len(survey.questions) - 1:
            return self._advance_to_next(session, survey, prefix=prefix), survey
        return self._finalize_completion(session, survey, prefix=prefix), survey

    def complete_session(self, *, session_id: str) -> tuple[ConversationSession, SurveyConfig]:
        session, survey = self._require_session(session_id)
        if session.state == ConversationState.COMPLETED:
            return session, survey

        missing_required = [
            q.id
            for q in survey.questions
            if q.required and (q.id not in session.answers or session.answers[q.id].skipped)
        ]
        if missing_required:
            raise ConversationError(
                status_code=400,
                code="REQUIRED_QUESTIONS_INCOMPLETE",
                message=(
                    "Cannot complete survey before required questions are answered: "
                    f"{', '.join(missing_required)}."
                ),
            )
        return self._finalize_completion(session, survey), survey

    def _advance_to_next(
        self, session: ConversationSession, survey: SurveyConfig, *, prefix: str = ""
    ) -> ConversationSession:
        session.state = ConversationState.NEXT_QUESTION
        session.current_question_index += 1
        session.follow_up_count = 0
        next_q = survey.questions[session.current_question_index]
        session.current_question_id = next_q.id
        next_text = f"{prefix}{next_q.text_for_language(session.language_code)}"
        session.last_assistant_message = next_text
        session.last_prompt_type = "question"
        session.next_action = NextAction.WAIT_FOR_RESPONSE
        session.messages.append(
            ConversationMessage(
                role="assistant",
                text=next_text,
                state=ConversationState.ASKING,
                question_id=next_q.id,
            )
        )
        session.state = ConversationState.LISTENING
        return self._sessions.save(session)

    def _finalize_completion(
        self, session: ConversationSession, survey: SurveyConfig, *, prefix: str = ""
    ) -> ConversationSession:
        closing = f"{prefix}{survey.completion_for_language(session.language_code)}"
        session.state = ConversationState.COMPLETED
        session.current_question_id = None
        session.next_action = NextAction.COMPLETE_SURVEY
        session.last_assistant_message = closing
        session.last_prompt_type = "completion"
        session.completed_at = utc_now_iso()
        session.messages.append(
            ConversationMessage(
                role="assistant",
                text=closing,
                state=ConversationState.COMPLETED,
                question_id=None,
            )
        )
        logger.info(
            "Completed survey conversation session_id=%s survey_id=%s answers=%d",
            session.session_id,
            session.survey_id,
            len(session.answers),
        )
        return self._sessions.save(session)
