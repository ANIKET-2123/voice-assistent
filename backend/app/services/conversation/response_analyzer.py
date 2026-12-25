"""Structured response analyzer with JSON validation and deterministic guardrails."""

from __future__ import annotations

import json
import re
from typing import Optional

from pydantic import ValidationError

from app.services.conversation.conversation_prompts import (
    build_analysis_prompts,
    localized_ack,
)
from app.services.conversation.conversation_state import (
    ConversationSession,
    NextAction,
    ResponseAnalysis,
    SurveyQuestion,
)
from app.services.conversation.llm_provider import LLMProvider, LLMProviderError

_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE | re.MULTILINE)


def _extract_json_object(raw_text: str) -> dict:
    """Safely extract a JSON object from LLM text (handles optional markdown fences)."""
    cleaned = _CODE_FENCE_RE.sub("", raw_text.strip()).strip()
    try:
        parsed = json.loads(cleaned)
    except ValueError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start == -1 or end == -1 or end <= start:
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message="AI analyzer returned non-JSON output.",
            )
        try:
            parsed = json.loads(cleaned[start : end + 1])
        except ValueError as exc:
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message="AI analyzer returned invalid JSON output.",
            ) from exc

    if not isinstance(parsed, dict):
        raise LLMProviderError(
            status_code=502,
            code="MALFORMED_LLM_OUTPUT",
            message="AI analyzer output must be a JSON object.",
        )
    return parsed


def _normalize_question_key(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", "", text.lower())).strip()


class ResponseAnalyzer:
    """Analyzes participant responses via an interchangeable LLMProvider with safety checks."""

    def __init__(self, llm_provider: LLMProvider) -> None:
        self._llm = llm_provider

    async def analyze(
        self,
        *,
        session: ConversationSession,
        question: SurveyQuestion,
        participant_text: str,
        is_last_question: bool,
        correlation_id: str,
    ) -> ResponseAnalysis:
        clean_text = participant_text.strip()
        if not clean_text:
            # Handle silence / empty transcript deterministically without wasting an LLM call
            can_clarify = session.follow_up_count < question.max_follow_ups
            return ResponseAnalysis(
                answer_interpretation="No speech or text detected.",
                is_relevant=False,
                is_sufficient=False,
                needs_clarification=can_clarify,
                wants_to_skip=False,
                structured_answer=None,
                suggested_follow_up=(
                    localized_ack(session.language_code, "empty_clarify")
                    if can_clarify
                    else None
                ),
                next_action=(
                    NextAction.ASK_CLARIFICATION
                    if can_clarify
                    else (
                        NextAction.COMPLETE_SURVEY
                        if is_last_question
                        else NextAction.NEXT_QUESTION
                    )
                ),
                confidence=1.0,
            )

        system_prompt, user_prompt = build_analysis_prompts(
            session=session,
            question=question,
            participant_text=clean_text,
            is_last_question=is_last_question,
        )

        llm_result = await self._llm.complete_json(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            correlation_id=correlation_id,
            temperature=0.2,
            max_tokens=700,
        )

        parsed = _extract_json_object(llm_result.content)
        try:
            analysis = ResponseAnalysis.model_validate(parsed)
        except ValidationError as exc:
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message="AI analyzer response did not match the required structured schema.",
                request_id=llm_result.request_id or correlation_id,
            ) from exc

        return self._apply_guardrails(
            analysis=analysis,
            session=session,
            question=question,
            is_last_question=is_last_question,
        )

    def _apply_guardrails(
        self,
        *,
        analysis: ResponseAnalysis,
        session: ConversationSession,
        question: SurveyQuestion,
        is_last_question: bool,
    ) -> ResponseAnalysis:
        """Enforce deterministic survey rules regardless of what the LLM suggests."""
        advance_action = (
            NextAction.COMPLETE_SURVEY if is_last_question else NextAction.NEXT_QUESTION
        )

        # 1. Explicit skip request
        if analysis.wants_to_skip:
            if not question.required:
                return analysis.model_copy(
                    update={
                        "needs_clarification": False,
                        "suggested_follow_up": None,
                        "next_action": advance_action,
                    }
                )
            # Required question: politely explain once if follow-ups remain; otherwise do not mark silently complete
            if session.follow_up_count < question.max_follow_ups:
                return analysis.model_copy(
                    update={
                        "is_sufficient": False,
                        "needs_clarification": True,
                        "suggested_follow_up": localized_ack(
                            session.language_code, "required_skip_note"
                        ),
                        "next_action": NextAction.ASK_CLARIFICATION,
                    }
                )
            return analysis.model_copy(
                update={
                    "is_sufficient": False,
                    "needs_clarification": False,
                    "suggested_follow_up": None,
                    "next_action": advance_action,
                }
            )

        # 2. Enforce max follow-up cap
        follow_up_requested = analysis.needs_clarification or analysis.next_action in {
            NextAction.ASK_FOLLOW_UP,
            NextAction.ASK_CLARIFICATION,
        }
        if follow_up_requested and session.follow_up_count >= question.max_follow_ups:
            return analysis.model_copy(
                update={
                    "needs_clarification": False,
                    "suggested_follow_up": None,
                    "next_action": advance_action,
                }
            )

        # 3. Prevent repeating the exact same clarification/follow-up question
        if follow_up_requested:
            candidate: Optional[str] = (analysis.suggested_follow_up or "").strip() or None
            prior_norm = {
                _normalize_question_key(q)
                for q in session.asked_follow_ups.get(question.id, [])
            }
            if candidate and _normalize_question_key(candidate) in prior_norm:
                # Duplicate follow-up detected -> advance cleanly instead of looping
                return analysis.model_copy(
                    update={
                        "needs_clarification": False,
                        "suggested_follow_up": None,
                        "next_action": advance_action,
                    }
                )
            if not candidate:
                candidate = localized_ack(session.language_code, "fallback_follow_up")
                if _normalize_question_key(candidate) in prior_norm:
                    return analysis.model_copy(
                        update={
                            "needs_clarification": False,
                            "suggested_follow_up": None,
                            "next_action": advance_action,
                        }
                    )
            return analysis.model_copy(
                update={
                    "needs_clarification": True,
                    "suggested_follow_up": candidate,
                    "next_action": (
                        NextAction.ASK_CLARIFICATION
                        if not analysis.is_relevant or not analysis.is_sufficient
                        else NextAction.ASK_FOLLOW_UP
                    ),
                }
            )

        # 4. Otherwise advance cleanly to next question or survey completion
        return analysis.model_copy(
            update={
                "needs_clarification": False,
                "suggested_follow_up": None,
                "next_action": advance_action,
            }
        )
