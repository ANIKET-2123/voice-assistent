"""Iterative conversational refinement for AI-generated survey drafts."""

from __future__ import annotations

from pydantic import ValidationError

from app.services.conversation.llm_provider import LLMProvider, LLMProviderError
from app.services.conversation.response_analyzer import _extract_json_object
from app.services.survey_creator.survey_creator_prompts import (
    REFINE_SYSTEM_PROMPT,
    build_refinement_user_prompt,
)
from app.services.survey_creator.survey_creator_schemas import GeneratedSurveyDraft
from app.services.survey_creator.survey_generation import sanitize_draft


class SurveyRefiner:
    """Applies natural-language refinement instructions to an unpublished draft."""

    def __init__(self, llm_provider: LLMProvider) -> None:
        self._llm = llm_provider

    async def refine(
        self,
        *,
        current_draft: GeneratedSurveyDraft,
        instruction: str,
        correlation_id: str,
    ) -> tuple[str, GeneratedSurveyDraft]:
        clean_instruction = instruction.strip()
        if not clean_instruction:
            raise LLMProviderError(
                status_code=400,
                code="EMPTY_INSTRUCTION",
                message="Please enter a refinement instruction.",
                request_id=correlation_id,
            )

        llm_res = await self._llm.complete_json(
            system_prompt=REFINE_SYSTEM_PROMPT,
            user_prompt=build_refinement_user_prompt(
                current_draft=current_draft,
                instruction=clean_instruction,
            ),
            correlation_id=correlation_id,
            temperature=0.2,
            max_tokens=2400,
        )

        raw_obj = _extract_json_object(llm_res.content)
        draft_data = raw_obj.get("draft", raw_obj)
        assistant_msg = str(
            raw_obj.get("assistant_message")
            or "Updated the survey draft. Review your changes before publishing."
        )

        try:
            updated = GeneratedSurveyDraft.model_validate(draft_data)
        except ValidationError as exc:
            raise LLMProviderError(
                status_code=502,
                code="MALFORMED_LLM_OUTPUT",
                message="Refined survey did not pass schema validation. Please try rephrasing.",
                request_id=llm_res.request_id or correlation_id,
            ) from exc

        return assistant_msg, sanitize_draft(updated)
