"""High-level coordinator uniting filters, SQL aggregations, and cached AI insights."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from app.database.database import DatabaseManager
from app.database.models import SurveyModel
from app.services.analytics.aggregation_service import AggregationService
from app.services.analytics.analytics_filters import AnalyticsFilterParams
from app.services.analytics.response_insights import ResponseInsightsService
from app.services.conversation.llm_provider import LLMProvider


class AnalyticsService:
    """Facade exposed to FastAPI analytics endpoints."""

    def __init__(
        self,
        *,
        db_manager: DatabaseManager,
        abandoned_threshold_hours: int = 24,
        ai_insights_enabled: bool = False,
    ) -> None:
        self._db = db_manager
        self._agg = AggregationService(
            db_manager, abandoned_threshold_hours=abandoned_threshold_hours
        )
        self._insights = ResponseInsightsService(enabled=ai_insights_enabled)

    def _survey_version_or_none(self, survey_id: str) -> Optional[int]:
        with self._db.session_scope() as db:
            row = db.get(SurveyModel, survey_id)
            return int(row.version) if row is not None else None

    def get_overview(
        self, filters: AnalyticsFilterParams, *, now_utc: Optional[datetime] = None
    ) -> dict[str, Any]:
        return {
            "filters": filters.model_dump(mode="json"),
            **self._agg.get_overview(filters, now_utc=now_utc),
        }

    def get_trends(
        self, filters: AnalyticsFilterParams, *, survey_id: Optional[str] = None
    ) -> dict[str, Any]:
        return {
            "filters": filters.model_dump(mode="json"),
            **self._agg.get_trends(filters, survey_id=survey_id),
        }

    def get_languages(
        self, filters: AnalyticsFilterParams, *, survey_id: Optional[str] = None
    ) -> dict[str, Any]:
        return {
            "filters": filters.model_dump(mode="json"),
            **self._agg.get_language_analytics(filters, survey_id=survey_id),
        }

    def get_survey_summary(
        self,
        survey_id: str,
        filters: AnalyticsFilterParams,
        *,
        now_utc: Optional[datetime] = None,
    ) -> Optional[dict[str, Any]]:
        data = self._agg.get_survey_summary(survey_id, filters, now_utc=now_utc)
        if data is None:
            return None
        return {"filters": filters.model_dump(mode="json"), **data}

    def get_survey_questions(
        self, survey_id: str, filters: AnalyticsFilterParams
    ) -> Optional[dict[str, Any]]:
        data = self._agg.get_question_analytics(survey_id, filters)
        if data is None:
            return None
        return {"filters": filters.model_dump(mode="json"), **data}

    def get_survey_responses(
        self,
        survey_id: str,
        filters: AnalyticsFilterParams,
        *,
        limit: int = 50,
        offset: int = 0,
    ) -> Optional[dict[str, Any]]:
        data = self._agg.get_survey_responses_page(
            survey_id, filters, limit=limit, offset=offset
        )
        if data is None:
            return None
        return {"filters": filters.model_dump(mode="json"), **data}

    async def get_survey_insights(
        self,
        survey_id: str,
        filters: AnalyticsFilterParams,
        *,
        llm_provider: LLMProvider,
        enable_ai: bool = False,
    ) -> Optional[dict[str, Any]]:
        current_ver = self._survey_version_or_none(survey_id)
        if current_ver is None:
            return None
        samples, fingerprint, total_count = self._agg.get_open_ended_corpus(
            survey_id, filters
        )
        return await self._insights.analyze_open_ended(
            survey_id=survey_id,
            survey_version=filters.survey_version or current_ver,
            filters=filters,
            samples=samples,
            data_fingerprint=fingerprint,
            total_open_ended_count=total_count,
            llm_provider=llm_provider,
            allow_external_call=enable_ai,
        )
