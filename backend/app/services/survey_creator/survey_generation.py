"""Validated LLM-backed survey generation."""

from __future__ import annotations

import re
import uuid

from pydantic import ValidationError

from app.services.conversation.llm_provider import LLMProvider, LLMProviderError
from app.services.conversation.response_analyzer import _extract_json_object
from app.services.language_manager import LANGUAGE_REGISTRY
from app.services.survey_creator.survey_creator_prompts import (
    GENERATE_SYSTEM_PROMPT,
    build_generation_user_prompt,
)
from app.services.survey_creator.survey_creator_schemas import GeneratedSurveyDraft

_SLUG_RE = re.compile(r"[^a-z0-9-]+")


def sanitize_draft(draft: GeneratedSurveyDraft) -> GeneratedSurveyDraft:
    """Normalize IDs, filter unsupported languages, and enforce MC option minimums."""
    clean_id = _SLUG_RE.sub("-", draft.survey_id.lower()).strip("-") or f"survey-{uuid.uuid4().hex[:6]}"
    clean_langs = [l for l in draft.supported_languages if l in LANGUAGE_REGISTRY] or ["en-IN"]

    seen_q: set[str] = set()
    clean_questions = []
    for idx, q in enumerate(draft.questions, start=1):
        qid = _SLUG_RE.sub("_", q.question_id.lower()).strip("_") or f"q_{idx}"
        if qid in seen_q:
            qid = f"{qid}_{idx}"
        seen_q.add(qid)
        options = [o.strip() for o in q.answer_options if o.strip()]
        if q.question_type.value == "multiple_choice" and len(options) < 2:
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message=f"Generated multiple-choice question '{qid}' has fewer than 2 options.",
            )
        clean_questions.append(
            q.model_copy(
                update={
                    "question_id": qid,
                    "answer_options": options,
                }
            )
        )

    return draft.model_copy(
        update={
            "survey_id": clean_id[:64],
            "supported_languages": clean_langs,
            "questions": clean_questions,
        }
    )


class SurveyGenerator:
    """Generates validated survey drafts from natural language prompts via LLMProvider."""

    def __init__(self, llm_provider: LLMProvider) -> None:
        self._llm = llm_provider

    async def generate(
        self,
        *,
        prompt: str,
        preferred_languages: list[str],
        correlation_id: str,
    ) -> tuple[str, GeneratedSurveyDraft]:
        clean_prompt = prompt.strip()
        if not clean_prompt:
            raise LLMProviderError(
                status_code=400,
                code="EMPTY_PROMPT",
                message="Please describe the survey you want to create.",
                request_id=correlation_id,
            )

        invalid_langs = [l for l in preferred_languages if l not in LANGUAGE_REGISTRY]
        if invalid_langs:
            raise LLMProviderError(
                status_code=400,
                code="UNSUPPORTED_LANGUAGE",
                message=f"Unsupported language code(s): {', '.join(invalid_langs)}.",
                request_id=correlation_id,
            )

        llm_res = await self._llm.complete_json(
            system_prompt=GENERATE_SYSTEM_PROMPT,
            user_prompt=build_generation_user_prompt(
                prompt=clean_prompt,
                preferred_languages=preferred_languages or ["en-IN"],
            ),
            correlation_id=correlation_id,
            temperature=0.35,
            max_tokens=2200,
        )

        raw_obj = _extract_json_object(llm_res.content)
        draft_data = raw_obj.get("draft", raw_obj)
        assistant_msg = str(
            raw_obj.get("assistant_message")
            or "I created a structured survey draft for your review. Edit or refine anything before publishing."
        )

        try:
            draft = GeneratedSurveyDraft.model_validate(draft_data)
        except ValidationError as exc:
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message="Generated survey did not pass schema validation. Please refine your prompt and retry.",
                request_id=llm_res.request_id or correlation_id,
            ) from exc

        return assistant_msg, sanitize_draft(draft)
