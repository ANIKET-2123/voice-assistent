"""Survey definition repository, validation, and pre-seeded sample survey."""

from __future__ import annotations

import uuid
from typing import Optional, Protocol

from app.config import TTS_SUPPORTED_LANGUAGES
from app.services.conversation.conversation_state import (
    QuestionType,
    SurveyConfig,
    SurveyQuestion,
)


class SurveyError(Exception):
    """Domain error for survey creation and lookup failures."""

    def __init__(self, *, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class SurveyRepository(Protocol):
    """Storage boundary for survey configs (in-memory and SQLite share this contract)."""

    def create(self, survey: SurveyConfig) -> SurveyConfig: ...

    def get(self, survey_id: str) -> Optional[SurveyConfig]: ...

    def list_all(self, *, active_only: bool = False) -> list[SurveyConfig]: ...

    def update(self, survey: SurveyConfig) -> SurveyConfig: ...

    def set_active(self, survey_id: str, is_active: bool) -> Optional[SurveyConfig]: ...

    def delete(self, survey_id: str) -> bool: ...


class InMemorySurveyRepository:
    """In-memory survey catalog implementation matching SQLiteSurveyRepository contract."""

    def __init__(self, initial_surveys: Optional[list[SurveyConfig]] = None) -> None:
        self._surveys: dict[str, SurveyConfig] = {}
        for survey in initial_surveys or []:
            self._surveys[survey.id] = survey.model_copy(deep=True)

    def create(self, survey: SurveyConfig) -> SurveyConfig:
        self._surveys[survey.id] = survey.model_copy(deep=True)
        return survey.model_copy(deep=True)

    def get(self, survey_id: str) -> Optional[SurveyConfig]:
        found = self._surveys.get(survey_id)
        return found.model_copy(deep=True) if found is not None else None

    def list_all(self, *, active_only: bool = False) -> list[SurveyConfig]:
        items = [s.model_copy(deep=True) for s in self._surveys.values()]
        return [s for s in items if s.is_active] if active_only else items

    def update(self, survey: SurveyConfig) -> SurveyConfig:
        existing = self._surveys.get(survey.id)
        if existing is None:
            raise SurveyError(
                status_code=404,
                code="SURVEY_NOT_FOUND",
                message=f"Survey '{survey.id}' was not found.",
            )
        updated = survey.model_copy(deep=True)
        updated.version = existing.version + 1
        self._surveys[survey.id] = updated
        return updated.model_copy(deep=True)

    def set_active(self, survey_id: str, is_active: bool) -> Optional[SurveyConfig]:
        existing = self._surveys.get(survey_id)
        if existing is None:
            return None
        existing.is_active = is_active
        return existing.model_copy(deep=True)

    def delete(self, survey_id: str) -> bool:
        return self._surveys.pop(survey_id, None) is not None


def build_default_public_transit_survey() -> SurveyConfig:
    """Sample survey: Public Transportation Satisfaction (covers all 4 question types)."""
    all_langs = list(TTS_SUPPORTED_LANGUAGES.keys())
    return SurveyConfig(
        id="public-transit-2026",
        title="Public Transportation Satisfaction Survey",
        localized_title={
            "hi-IN": "सार्वजनिक परिवहन संतुष्टि सर्वेक्षण",
            "kn-IN": "ಸಾರ್ವಜನಿಕ ಸಾರಿಗೆ ತೃಪ್ತಿ ಸಮೀಕ್ಷೆ",
        },
        description=(
            "A quick 4-question voice survey about commute frequency, service satisfaction, "
            "delays, and improvement ideas for local public transport."
        ),
        localized_description={
            "hi-IN": "स्थानीय सार्वजनिक परिवहन की उपयोग आवृत्ति, संतुष्टि, देरी और सुधार सुझावों पर एक संक्षिप्त 4-प्रश्नों का सर्वे।",
            "kn-IN": "ಸ್ಥಳೀಯ ಸಾರ್ವಜನಿಕ ಸಾರಿಗೆ ಬಳಕೆ, ತೃಪ್ತಿ, ವಿಳಂಬಗಳು ಮತ್ತು ಸುಧಾರಣಾ ಸಲಹೆಗಳ ಕುರಿತ 4-ಪ್ರಶ್ನೆಗಳ ಚಿಕ್ಕ ಧ್ವನಿ ಸಮೀಕ್ಷೆ.",
        },
        supported_languages=all_langs,
        welcome_message=(
            "Namaste! I am VoiceSathi, your AI survey assistant. "
            "This short survey about local public transportation takes about two minutes."
        ),
        localized_welcome={
            "hi-IN": (
                "नमस्ते! मैं VoiceSathi हूँ, आपकी AI सर्वे सहायक। "
                "स्थानीय सार्वजनिक परिवहन पर यह छोटा सर्वे लगभग दो मिनट का है।"
            ),
            "kn-IN": (
                "ನಮಸ್ಕಾರ! ನಾನು VoiceSathi, ನಿಮ್ಮ AI ಸಮೀಕ್ಷಾ ಸಹಾಯಕ. "
                "ಸ್ಥಳೀಯ ಸಾರ್ವಜನಿಕ ಸಾರಿಗೆ ಕುರಿತ ಈ ಚಿಕ್ಕ ಸಮೀಕ್ಷೆ ಸುಮಾರು ಎರಡು ನಿಮಿಷಗಳನ್ನು ತೆಗೆದುಕೊಳ್ಳುತ್ತದೆ."
            ),
        },
        completion_message=(
            "Thank you for sharing your thoughts on public transportation! "
            "Your feedback has been recorded."
        ),
        localized_completion={
            "hi-IN": "सार्वजनिक परिवहन पर अपने विचार साझा करने के लिए धन्यवाद! आपकी प्रतिक्रिया दर्ज कर ली गई है।",
            "kn-IN": "ಸಾರ್ವಜನಿಕ ಸಾರಿಗೆ ಬಗ್ಗೆ ನಿಮ್ಮ ಅಭಿಪ್ರಾಯ ಹಂಚಿಕೊಂಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು! ನಿಮ್ಮ ಪ್ರತಿಕ್ರಿಯೆಯನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ.",
        },
        questions=[
            SurveyQuestion(
                id="q_frequency",
                text="How often do you use public transportation? Please choose one: Daily, Few times a week, Occasionally, or Rarely.",
                localized_text={
                    "hi-IN": "आप कितनी बार सार्वजनिक परिवहन का उपयोग करते हैं? कृपया चुनें: रोज़ाना, सप्ताह में कुछ बार, कभी-कभी, या बहुत कम।",
                    "kn-IN": "ನೀವು ಎಷ್ಟು ಬಾರಿ ಸಾರ್ವಜನಿಕ ಸಾರಿಗೆಯನ್ನು ಬಳಸುತ್ತೀರಿ? ದಯವಿಟ್ಟು ಆಯ್ಕೆ ಮಾಡಿ: ಪ್ರತಿದಿನ, ವಾರದಲ್ಲಿ ಕೆಲವು ಬಾರಿ, ಸಾಂದರ್ಭಿಕವಾಗಿ, ಅಥವಾ ಅಪರೂಪವಾಗಿ.",
                },
                type=QuestionType.MULTIPLE_CHOICE,
                required=True,
                options=["Daily", "Few times a week", "Occasionally", "Rarely"],
                localized_options={
                    "hi-IN": ["रोज़ाना", "सप्ताह में कुछ बार", "कभी-कभी", "बहुत कम"],
                    "kn-IN": ["ಪ್ರತಿದಿನ", "ವಾರದಲ್ಲಿ ಕೆಲವು ಬಾರಿ", "ಸಾಂದರ್ಭಿಕವಾಗಿ", "ಅಪರೂಪವಾಗಿ"],
                },
                max_follow_ups=1,
                follow_up_hint="If unclear, politely ask which of the four frequency options fits best.",
            ),
            SurveyQuestion(
                id="q_satisfaction",
                text="On a scale of 1 to 5, where 1 is very dissatisfied and 5 is very satisfied, how would you rate your overall experience?",
                localized_text={
                    "hi-IN": "1 से 5 के पैमाने पर, जहाँ 1 बहुत असंतुष्ट और 5 बहुत संतुष्ट है, आप अपने कुल अनुभव को क्या रेटिंग देंगे?",
                    "kn-IN": "1 ರಿಂದ 5 ರ ಅಳತೆಯಲ್ಲಿ, 1 ತುಂಬಾ ಅತೃಪ್ತಿ ಮತ್ತು 5 ತುಂಬಾ ತೃಪ್ತಿ ಎಂದಾದರೆ, ನಿಮ್ಮ ಒಟ್ಟಾರೆ ಅನುಭವಕ್ಕೆ ನೀವು ಎಷ್ಟು ರೇಟಿಂಗ್ ನೀಡುತ್ತೀರಿ?",
                },
                type=QuestionType.RATING,
                required=True,
                max_follow_ups=1,
                follow_up_hint="If rating is 1 or 2, briefly ask what mainly caused the dissatisfaction. If no number is given, ask for a number from 1 to 5.",
            ),
            SurveyQuestion(
                id="q_delays",
                text="Have you experienced frequent delays or overcrowding during your commute recently? Please answer yes or no.",
                localized_text={
                    "hi-IN": "क्या आपने हाल ही में अपनी यात्रा के दौरान बार-बार देरी या ज़्यादा भीड़ का सामना किया है? कृपया हाँ या नहीं में उत्तर दें।",
                    "kn-IN": "ಇತ್ತೀಚೆಗೆ ನಿಮ್ಮ ಪ್ರಯಾಣದಲ್ಲಿ ಪದೇ ಪದೇ ವಿಳಂಬ ಅಥವಾ ಅತಿಯಾದ ಜನದಟ್ಟಣೆಯನ್ನು ಎದುರಿಸಿದ್ದೀರಾ? ದಯವಿಟ್ಟು ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಉತ್ತರಿಸಿ.",
                },
                type=QuestionType.YES_NO,
                required=True,
                max_follow_ups=2,
                follow_up_hint="If the participant answers yes, optionally ask one short follow-up about which route or time of day is affected most.",
            ),
            SurveyQuestion(
                id="q_improvement",
                text="What is one improvement that would make your public transport experience noticeably better? You can also skip this question.",
                localized_text={
                    "hi-IN": "ऐसा कौन सा एक सुधार है जिससे आपका सार्वजनिक परिवहन अनुभव काफी बेहतर हो सकता है? आप इस प्रश्न को छोड़ भी सकते हैं।",
                    "kn-IN": "ನಿಮ್ಮ ಸಾರ್ವಜನಿಕ ಸಾರಿಗೆ ಅನುಭವವನ್ನು ಗಮನಾರ್ಹವಾಗಿ ಉತ್ತಮಗೊಳಿಸುವ ಒಂದು ಸುಧಾರಣೆ ಯಾವುದು? ನೀವು ಈ ಪ್ರಶ್ನೆಯನ್ನು ಬಿಡಬಹುದು.",
                },
                type=QuestionType.OPEN_ENDED,
                required=False,
                max_follow_ups=1,
                follow_up_hint="If the answer is very vague (like 'make it better'), ask for one concrete example.",
            ),
        ],
    )


class SurveyManager:
    """Business logic for creating, validating, and fetching surveys."""

    def __init__(self, repository: SurveyRepository) -> None:
        self._repo = repository

    def _validate_survey_inputs(
        self,
        *,
        supported_languages: list[str],
        questions: list[SurveyQuestion],
    ) -> list[str]:
        cleaned_langs = [lang.strip() for lang in supported_languages if lang.strip()]
        if not cleaned_langs:
            raise SurveyError(
                status_code=400,
                code="INVALID_LANGUAGES",
                message="Survey must support at least one language code.",
            )
        invalid_langs = [lang for lang in cleaned_langs if lang not in TTS_SUPPORTED_LANGUAGES]
        if invalid_langs:
            raise SurveyError(
                status_code=400,
                code="UNSUPPORTED_LANGUAGE",
                message=f"Unsupported survey language code(s): {', '.join(invalid_langs)}.",
            )

        if not questions:
            raise SurveyError(
                status_code=400,
                code="NO_QUESTIONS",
                message="Survey must include at least one question.",
            )

        seen_q_ids: set[str] = set()
        for q in questions:
            if q.id in seen_q_ids:
                raise SurveyError(
                    status_code=400,
                    code="DUPLICATE_QUESTION_ID",
                    message=f"Duplicate question ID '{q.id}' in survey definition.",
                )
            seen_q_ids.add(q.id)
            if q.type == QuestionType.MULTIPLE_CHOICE and len(q.options) < 2:
                raise SurveyError(
                    status_code=400,
                    code="INVALID_MULTIPLE_CHOICE",
                    message=f"Question '{q.id}' must define at least 2 options.",
                )
        return cleaned_langs

    def list_surveys(self, *, active_only: bool = False) -> list[SurveyConfig]:
        return self._repo.list_all(active_only=active_only)

    def get_survey(self, survey_id: str) -> SurveyConfig:
        """Retrieve a survey by ID via the configured repository or raise 404 SurveyError."""
        survey = self._repo.get(survey_id)
        if survey is None:
            raise SurveyError(
                status_code=404,
                code="SURVEY_NOT_FOUND",
                message=f"Survey '{survey_id}' was not found.",
            )
        return survey

    def create_survey(
        self,
        *,
        survey_id: Optional[str],
        title: str,
        description: str,
        supported_languages: list[str],
        welcome_message: Optional[str],
        completion_message: Optional[str],
        questions: list[SurveyQuestion],
        localized_title: Optional[dict[str, str]] = None,
        localized_description: Optional[dict[str, str]] = None,
        localized_welcome: Optional[dict[str, str]] = None,
        localized_completion: Optional[dict[str, str]] = None,
    ) -> SurveyConfig:
        cleaned_langs = self._validate_survey_inputs(
            supported_languages=supported_languages,
            questions=questions,
        )

        effective_id = (survey_id or "").strip() or f"survey-{uuid.uuid4().hex[:8]}"
        if self._repo.get(effective_id) is not None:
            raise SurveyError(
                status_code=409,
                code="SURVEY_ALREADY_EXISTS",
                message=f"A survey with ID '{effective_id}' already exists.",
            )

        config = SurveyConfig(
            id=effective_id,
            title=title.strip(),
            localized_title=localized_title or {},
            description=description.strip(),
            localized_description=localized_description or {},
            supported_languages=cleaned_langs,
            welcome_message=(welcome_message or "").strip()
            or "Welcome! Thank you for taking part in this voice survey.",
            localized_welcome=localized_welcome or {},
            completion_message=(completion_message or "").strip()
            or "Thank you for completing the survey! Your feedback has been recorded.",
            localized_completion=localized_completion or {},
            questions=questions,
        )
        return self._repo.create(config)

    def update_survey(
        self,
        *,
        survey_id: str,
        title: str,
        description: str,
        supported_languages: list[str],
        welcome_message: Optional[str],
        completion_message: Optional[str],
        questions: list[SurveyQuestion],
        localized_title: Optional[dict[str, str]] = None,
        localized_description: Optional[dict[str, str]] = None,
        localized_welcome: Optional[dict[str, str]] = None,
        localized_completion: Optional[dict[str, str]] = None,
    ) -> SurveyConfig:
        existing = self.get_survey(survey_id)
        cleaned_langs = self._validate_survey_inputs(
            supported_languages=supported_languages,
            questions=questions,
        )
        updated = existing.model_copy(
            update={
                "title": title.strip(),
                "localized_title": localized_title if localized_title is not None else existing.localized_title,
                "description": description.strip(),
                "localized_description": localized_description if localized_description is not None else existing.localized_description,
                "supported_languages": cleaned_langs,
                "welcome_message": (welcome_message or "").strip() or existing.welcome_message,
                "localized_welcome": localized_welcome if localized_welcome is not None else existing.localized_welcome,
                "completion_message": (completion_message or "").strip() or existing.completion_message,
                "localized_completion": localized_completion if localized_completion is not None else existing.localized_completion,
                "questions": questions,
            }
        )
        if hasattr(self._repo, "update"):
            return self._repo.update(updated)  # type: ignore[attr-defined]
        updated.version = existing.version + 1
        return self._repo.create(updated)

    def set_survey_active(self, survey_id: str, is_active: bool) -> SurveyConfig:
        existing = self.get_survey(survey_id)
        if hasattr(self._repo, "set_active"):
            res = self._repo.set_active(survey_id, is_active)  # type: ignore[attr-defined]
            if res is None:
                raise SurveyError(
                    status_code=404,
                    code="SURVEY_NOT_FOUND",
                    message=f"Survey '{survey_id}' was not found.",
                )
            return res
        existing.is_active = is_active
        return existing

    def delete_survey(self, survey_id: str) -> None:
        self.get_survey(survey_id)
        if hasattr(self._repo, "delete"):
            deleted = self._repo.delete(survey_id)  # type: ignore[attr-defined]
            if not deleted:
                raise SurveyError(
                    status_code=404,
                    code="SURVEY_NOT_FOUND",
                    message=f"Survey '{survey_id}' was not found.",
                )
