"""Validated query filters and explicit UTC date boundaries for VoiceSathi analytics."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field

from app.services.language_manager import LANGUAGE_REGISTRY


class AnalyticsFilterError(Exception):
    """Structured error raised on invalid analytics query parameters."""

    def __init__(self, *, status_code: int = 400, code: str = "INVALID_FILTER", message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class DatePreset(str, Enum):
    TODAY = "today"
    LAST_7D = "7d"
    LAST_30D = "30d"
    LAST_90D = "90d"
    ALL = "all"
    CUSTOM = "custom"


class SessionStatusFilter(str, Enum):
    ALL = "all"
    COMPLETED = "completed"
    ACTIVE = "active"
    FAILED = "failed"


class AnalyticsFilterParams(BaseModel):
    """Immutable validated filter specification shared across analytics services."""

    preset: DatePreset = DatePreset.LAST_30D
    date_from: Optional[datetime] = Field(default=None, description="Inclusive UTC start timestamp.")
    date_to: Optional[datetime] = Field(default=None, description="Inclusive UTC end timestamp.")
    language_code: Optional[str] = None
    session_status: SessionStatusFilter = SessionStatusFilter.ALL
    survey_version: Optional[int] = Field(default=None, ge=1)

    def cache_signature(self) -> str:
        df = self.date_from.isoformat() if self.date_from else ""
        dt = self.date_to.isoformat() if self.date_to else ""
        return (
            f"{self.preset.value}|{df}|{dt}|"
            f"{self.language_code or 'all'}|{self.session_status.value}|"
            f"{self.survey_version if self.survey_version is not None else 'all'}"
        )


def _parse_iso_date(raw: str, *, end_of_day: bool = False) -> datetime:
    cleaned = raw.strip()
    try:
        if len(cleaned) == 10 and cleaned[4] == "-" and cleaned[7] == "-":
            parsed_date = date.fromisoformat(cleaned)
            return datetime.combine(
                parsed_date,
                time(23, 59, 59, 999999) if end_of_day else time(0, 0, 0),
                tzinfo=timezone.utc,
            )
        parsed_dt = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
        if parsed_dt.tzinfo is None:
            parsed_dt = parsed_dt.replace(tzinfo=timezone.utc)
        return parsed_dt.astimezone(timezone.utc)
    except ValueError as exc:
        raise AnalyticsFilterError(
            message=f"Invalid date format '{raw}'. Use YYYY-MM-DD or ISO-8601 UTC timestamp."
        ) from exc


def resolve_analytics_filters(
    *,
    preset: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    language_code: Optional[str] = None,
    session_status: Optional[str] = None,
    survey_version: Optional[int] = None,
    now_utc: Optional[datetime] = None,
) -> AnalyticsFilterParams:
    """Validate incoming query strings and resolve explicit UTC start/end timestamps."""
    now = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
    today_start = datetime.combine(now.date(), time(0, 0, 0), tzinfo=timezone.utc)
    today_end = datetime.combine(now.date(), time(23, 59, 59, 999999), tzinfo=timezone.utc)

    # Validate language filter
    clean_lang: Optional[str] = None
    if language_code and language_code.strip() and language_code.strip().lower() != "all":
        candidate = language_code.strip()
        if candidate not in LANGUAGE_REGISTRY:
            raise AnalyticsFilterError(
                code="UNSUPPORTED_LANGUAGE",
                message=f"Unsupported analytics language filter '{candidate}'.",
            )
        clean_lang = candidate

    # Validate session status filter
    raw_status = (session_status or "all").strip().lower()
    try:
        resolved_status = SessionStatusFilter(raw_status)
    except ValueError as exc:
        raise AnalyticsFilterError(
            message=f"Invalid session_status '{raw_status}'. Use all, completed, active, or failed."
        ) from exc

    # Resolve date preset / custom range
    if date_from or date_to:
        start_dt = _parse_iso_date(date_from, end_of_day=False) if date_from else None
        end_dt = _parse_iso_date(date_to, end_of_day=True) if date_to else today_end
        if start_dt and end_dt and start_dt > end_dt:
            raise AnalyticsFilterError(
                message="date_from must be earlier than or equal to date_to."
            )
        return AnalyticsFilterParams(
            preset=DatePreset.CUSTOM,
            date_from=start_dt,
            date_to=end_dt,
            language_code=clean_lang,
            session_status=resolved_status,
            survey_version=survey_version,
        )

    raw_preset = (preset or "30d").strip().lower()
    try:
        resolved_preset = DatePreset(raw_preset)
    except ValueError as exc:
        raise AnalyticsFilterError(
            message=f"Invalid date preset '{raw_preset}'. Use today, 7d, 30d, 90d, or all."
        ) from exc

    if resolved_preset == DatePreset.TODAY:
        start_dt, end_dt = today_start, today_end
    elif resolved_preset == DatePreset.LAST_7D:
        start_dt, end_dt = today_start - timedelta(days=6), today_end
    elif resolved_preset == DatePreset.LAST_30D:
        start_dt, end_dt = today_start - timedelta(days=29), today_end
    elif resolved_preset == DatePreset.LAST_90D:
        start_dt, end_dt = today_start - timedelta(days=89), today_end
    else:
        start_dt, end_dt = None, None

    return AnalyticsFilterParams(
        preset=resolved_preset,
        date_from=start_dt,
        date_to=end_dt,
        language_code=clean_lang,
        session_status=resolved_status,
        survey_version=survey_version,
    )
