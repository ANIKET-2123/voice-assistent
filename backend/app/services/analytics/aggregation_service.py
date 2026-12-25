"""Database-backed aggregation service computing accurate VoiceSathi survey metrics.

Metric definitions:
- eligible_started_session: Any persisted session row matching the active filter window.
- completed_session: session_status == 'completed'.
- abandoned_session: session_status == 'active' AND last_activity_at older than
  `abandoned_threshold_hours` (default 24h).
- incomplete_session: session_status == 'active' AND last_activity_at within
  `abandoned_threshold_hours` (distinct from abandoned!).
- completion_rate_percent: completed_sessions / total_sessions * 100 (0.0 when empty).
- avg_duration_seconds: mean (completed_at - created_at) strictly for completed sessions.
- Question metrics are derived from each session's immutable `survey_snapshot` so survey
  edits never distort historical statistics.
"""

from __future__ import annotations

import hashlib
import statistics
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.database.database import DatabaseManager
from app.database.models import (
    ConversationSessionModel,
    LanguageSwitchModel,
    StructuredAnswerModel,
    SurveyModel,
)
from app.services.analytics.analytics_filters import (
    AnalyticsFilterParams,
    SessionStatusFilter,
)
from app.services.language_manager import LANGUAGE_REGISTRY


def _pct(numerator: int | float, denominator: int | float) -> float:
    if not denominator:
        return 0.0
    return round((float(numerator) / float(denominator)) * 100.0, 1)


def _parse_utc(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _lang_label(code: Optional[str]) -> dict[str, str]:
    if not code:
        return {"code": "unknown", "english_name": "Unknown", "native_name": "Unknown"}
    meta = LANGUAGE_REGISTRY.get(code)
    if meta is None:
        return {"code": code, "english_name": code, "native_name": code}
    return {
        "code": meta.code,
        "english_name": meta.english_name,
        "native_name": meta.native_name,
    }


def _apply_session_filters(
    stmt,
    filters: AnalyticsFilterParams,
    *,
    survey_id: Optional[str] = None,
):
    if survey_id is not None:
        stmt = stmt.where(ConversationSessionModel.survey_id == survey_id)
    if filters.survey_version is not None:
        stmt = stmt.where(ConversationSessionModel.survey_version == filters.survey_version)
    if filters.language_code is not None:
        stmt = stmt.where(ConversationSessionModel.preferred_language == filters.language_code)
    if filters.session_status != SessionStatusFilter.ALL:
        stmt = stmt.where(ConversationSessionModel.session_status == filters.session_status.value)
    if filters.date_from is not None:
        stmt = stmt.where(ConversationSessionModel.created_at >= filters.date_from.isoformat())
    if filters.date_to is not None:
        stmt = stmt.where(ConversationSessionModel.created_at <= filters.date_to.isoformat())
    return stmt


class AggregationService:
    """Computes platform-level, survey-level, trend, question, and multilingual metrics."""

    def __init__(
        self,
        db_manager: DatabaseManager,
        *,
        abandoned_threshold_hours: int = 24,
    ) -> None:
        self._db = db_manager
        self._abandoned_hours = max(1, abandoned_threshold_hours)

    def _abandoned_cutoff_iso(self, now_utc: Optional[datetime] = None) -> str:
        now = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
        return (now - timedelta(hours=self._abandoned_hours)).isoformat()

    def get_overview(
        self,
        filters: AnalyticsFilterParams,
        *,
        now_utc: Optional[datetime] = None,
    ) -> dict[str, Any]:
        cutoff_iso = self._abandoned_cutoff_iso(now_utc)
        with self._db.session_scope() as db:
            # 1. SQL aggregation for surveys
            survey_counts = db.execute(
                select(
                    func.count(SurveyModel.id),
                    func.sum(case((SurveyModel.is_active.is_(True), 1), else_=0)),
                )
            ).one()
            total_surveys = int(survey_counts[0] or 0)
            active_surveys = int(survey_counts[1] or 0)

            # 2. SQL aggregation for sessions
            sess_stmt = _apply_session_filters(
                select(
                    func.count(ConversationSessionModel.id),
                    func.sum(case((ConversationSessionModel.session_status == "completed", 1), else_=0)),
                    func.sum(
                        case(
                            (
                                (ConversationSessionModel.session_status == "active")
                                & (ConversationSessionModel.last_activity_at >= cutoff_iso),
                                1,
                            ),
                            else_=0,
                        )
                    ),
                    func.sum(
                        case(
                            (
                                (ConversationSessionModel.session_status == "active")
                                & (ConversationSessionModel.last_activity_at < cutoff_iso),
                                1,
                            ),
                            else_=0,
                        )
                    ),
                    func.sum(case((ConversationSessionModel.session_status == "failed", 1), else_=0)),
                ),
                filters,
            )
            sc = db.execute(sess_stmt).one()
            total_sessions = int(sc[0] or 0)
            completed_sessions = int(sc[1] or 0)
            incomplete_sessions = int(sc[2] or 0)
            abandoned_sessions = int(sc[3] or 0)
            failed_sessions = int(sc[4] or 0)

            # 3. SQL aggregation for answers joined against filtered sessions
            ans_stmt = _apply_session_filters(
                select(
                    func.count(StructuredAnswerModel.id),
                    func.sum(case((StructuredAnswerModel.skipped.is_(False), 1), else_=0)),
                    func.sum(case((StructuredAnswerModel.is_code_mixed.is_(True), 1), else_=0)),
                ).join(
                    ConversationSessionModel,
                    StructuredAnswerModel.session_id == ConversationSessionModel.id,
                ),
                filters,
            )
            ac = db.execute(ans_stmt).one()
            total_recorded_answers = int(ac[0] or 0)
            non_skipped_answers = int(ac[1] or 0)
            code_mixed_count = int(ac[2] or 0)

            # 4. Average duration across completed sessions
            dur_rows = db.execute(
                _apply_session_filters(
                    select(
                        ConversationSessionModel.created_at,
                        ConversationSessionModel.completed_at,
                    ).where(ConversationSessionModel.session_status == "completed"),
                    filters,
                )
            ).all()
            durations = [
                (end_dt - start_dt).total_seconds()
                for c_at, done_at in dur_rows
                if (start_dt := _parse_utc(c_at)) is not None
                and (end_dt := _parse_utc(done_at)) is not None
                and end_dt >= start_dt
            ]
            avg_duration = round(sum(durations) / len(durations), 1) if durations else None

            # 5. Preferred language distribution via SQL GROUP BY
            lang_rows = db.execute(
                _apply_session_filters(
                    select(
                        ConversationSessionModel.preferred_language,
                        func.count(ConversationSessionModel.id),
                    ).group_by(ConversationSessionModel.preferred_language),
                    filters,
                )
            ).all()
            lang_dist = sorted(
                [
                    {
                        **_lang_label(code),
                        "count": int(cnt),
                        "percentage": _pct(cnt, total_sessions),
                    }
                    for code, cnt in lang_rows
                ],
                key=lambda x: x["count"],
                reverse=True,
            )

        return {
            "total_surveys": total_surveys,
            "active_surveys": active_surveys,
            "total_sessions": total_sessions,
            "completed_sessions": completed_sessions,
            "incomplete_sessions": incomplete_sessions,
            "abandoned_sessions": abandoned_sessions,
            "failed_sessions": failed_sessions,
            "abandoned_threshold_hours": self._abandoned_hours,
            "completion_rate_percent": _pct(completed_sessions, total_sessions),
            "total_recorded_answers": total_recorded_answers,
            "non_skipped_answers": non_skipped_answers,
            "avg_questions_answered_per_session": (
                round(non_skipped_answers / total_sessions, 2) if total_sessions else 0.0
            ),
            "avg_session_duration_seconds": avg_duration,
            "code_mixed_response_count": code_mixed_count,
            "code_mixed_percentage": _pct(code_mixed_count, non_skipped_answers),
            "language_distribution": lang_dist,
            "metric_definitions": {
                "completion_rate_percent": "completed_sessions / total_started_sessions * 100",
                "incomplete_sessions": f"active sessions with activity within the last {self._abandoned_hours}h",
                "abandoned_sessions": f"active sessions inactive for more than {self._abandoned_hours}h",
                "avg_session_duration_seconds": "mean(completed_at - created_at) for completed sessions only",
            },
        }

    def get_trends(
        self,
        filters: AnalyticsFilterParams,
        *,
        survey_id: Optional[str] = None,
    ) -> dict[str, Any]:
        with self._db.session_scope() as db:
            # Daily starts & completions from SQL substr(created_at, 1, 10)
            starts_rows = db.execute(
                _apply_session_filters(
                    select(
                        func.substr(ConversationSessionModel.created_at, 1, 10).label("day"),
                        func.count(ConversationSessionModel.id),
                        func.sum(
                            case((ConversationSessionModel.session_status == "completed", 1), else_=0)
                        ),
                    ).group_by("day"),
                    filters,
                    survey_id=survey_id,
                )
            ).all()

            responses_rows = db.execute(
                _apply_session_filters(
                    select(
                        func.substr(StructuredAnswerModel.created_at, 1, 10).label("day"),
                        func.count(StructuredAnswerModel.id),
                    )
                    .join(
                        ConversationSessionModel,
                        StructuredAnswerModel.session_id == ConversationSessionModel.id,
                    )
                    .group_by("day"),
                    filters,
                    survey_id=survey_id,
                )
            ).all()

        starts_map = {str(day): int(cnt or 0) for day, cnt, _ in starts_rows if day}
        done_map = {str(day): int(done or 0) for day, _, done in starts_rows if day}
        resp_map = {str(day): int(cnt or 0) for day, cnt in responses_rows if day}

        all_days_seen = set(starts_map) | set(done_map) | set(resp_map)
        if filters.date_from and filters.date_to:
            cursor = filters.date_from.date()
            end_d = filters.date_to.date()
            day_keys: list[str] = []
            while cursor <= end_d and len(day_keys) <= 366:
                day_keys.append(cursor.isoformat())
                cursor += timedelta(days=1)
        else:
            day_keys = sorted(all_days_seen)

        points = []
        for day_key in day_keys:
            started = starts_map.get(day_key, 0)
            completed = done_map.get(day_key, 0)
            responses = resp_map.get(day_key, 0)
            points.append(
                {
                    "date": day_key,
                    "sessions_started": started,
                    "sessions_completed": completed,
                    "response_count": responses,
                    "completion_rate_percent": _pct(completed, started),
                }
            )

        return {
            "timezone": "UTC",
            "survey_id": survey_id,
            "points": points,
        }

    def get_language_analytics(
        self,
        filters: AnalyticsFilterParams,
        *,
        survey_id: Optional[str] = None,
    ) -> dict[str, Any]:
        with self._db.session_scope() as db:
            pref_rows = db.execute(
                _apply_session_filters(
                    select(
                        ConversationSessionModel.preferred_language,
                        func.count(ConversationSessionModel.id),
                        func.sum(
                            case((ConversationSessionModel.session_status == "completed", 1), else_=0)
                        ),
                    ).group_by(ConversationSessionModel.preferred_language),
                    filters,
                    survey_id=survey_id,
                )
            ).all()

            orig_lang_rows = db.execute(
                _apply_session_filters(
                    select(
                        StructuredAnswerModel.original_language,
                        func.count(StructuredAnswerModel.id),
                        func.sum(case((StructuredAnswerModel.is_code_mixed.is_(True), 1), else_=0)),
                    )
                    .join(
                        ConversationSessionModel,
                        StructuredAnswerModel.session_id == ConversationSessionModel.id,
                    )
                    .where(StructuredAnswerModel.skipped.is_(False))
                    .group_by(StructuredAnswerModel.original_language),
                    filters,
                    survey_id=survey_id,
                )
            ).all()

            # Response count grouped by session preferred_language
            resp_by_pref = dict(
                db.execute(
                    _apply_session_filters(
                        select(
                            ConversationSessionModel.preferred_language,
                            func.count(StructuredAnswerModel.id),
                        )
                        .join(
                            ConversationSessionModel,
                            StructuredAnswerModel.session_id == ConversationSessionModel.id,
                        )
                        .where(StructuredAnswerModel.skipped.is_(False))
                        .group_by(ConversationSessionModel.preferred_language),
                        filters,
                        survey_id=survey_id,
                    )
                ).all()
            )

            switch_rows = db.execute(
                _apply_session_filters(
                    select(
                        LanguageSwitchModel.previous_language,
                        LanguageSwitchModel.new_language,
                        func.count(LanguageSwitchModel.id),
                    )
                    .join(
                        ConversationSessionModel,
                        LanguageSwitchModel.session_id == ConversationSessionModel.id,
                    )
                    .group_by(
                        LanguageSwitchModel.previous_language,
                        LanguageSwitchModel.new_language,
                    ),
                    filters,
                    survey_id=survey_id,
                )
            ).all()

        total_sessions = sum(int(c or 0) for _, c, _ in pref_rows)
        total_answers = sum(int(c or 0) for _, c, _ in orig_lang_rows)
        total_code_mixed = sum(int(cm or 0) for _, _, cm in orig_lang_rows)
        total_switches = sum(int(c or 0) for _, _, c in switch_rows)

        preferred_dist = sorted(
            [
                {
                    **_lang_label(code),
                    "session_count": int(cnt or 0),
                    "completed_count": int(done or 0),
                    "response_count": int(resp_by_pref.get(code, 0) or 0),
                    "session_percentage": _pct(cnt or 0, total_sessions),
                    "completion_rate_percent": _pct(done or 0, cnt or 0),
                }
                for code, cnt, done in pref_rows
            ],
            key=lambda x: x["session_count"],
            reverse=True,
        )

        original_dist = sorted(
            [
                {
                    **_lang_label(code),
                    "response_count": int(cnt or 0),
                    "code_mixed_count": int(cm or 0),
                    "percentage": _pct(cnt or 0, total_answers),
                    "code_mixed_percentage": _pct(cm or 0, cnt or 0),
                }
                for code, cnt, cm in orig_lang_rows
            ],
            key=lambda x: x["response_count"],
            reverse=True,
        )

        switch_transitions = sorted(
            [
                {
                    "from_language": _lang_label(prev),
                    "to_language": _lang_label(nxt),
                    "count": int(cnt or 0),
                }
                for prev, nxt, cnt in switch_rows
            ],
            key=lambda x: x["count"],
            reverse=True,
        )

        return {
            "total_sessions": total_sessions,
            "total_responses": total_answers,
            "total_code_mixed_responses": total_code_mixed,
            "code_mixed_percentage": _pct(total_code_mixed, total_answers),
            "total_language_switches": total_switches,
            "preferred_language_distribution": preferred_dist,
            "original_response_language_distribution": original_dist,
            "language_switch_transitions": switch_transitions,
        }

    def get_survey_summary(
        self,
        survey_id: str,
        filters: AnalyticsFilterParams,
        *,
        now_utc: Optional[datetime] = None,
    ) -> Optional[dict[str, Any]]:
        cutoff_iso = self._abandoned_cutoff_iso(now_utc)
        with self._db.session_scope() as db:
            survey = db.get(SurveyModel, survey_id)
            if survey is None:
                return None

            sc = db.execute(
                _apply_session_filters(
                    select(
                        func.count(ConversationSessionModel.id),
                        func.sum(
                            case((ConversationSessionModel.session_status == "completed", 1), else_=0)
                        ),
                        func.sum(
                            case(
                                (
                                    (ConversationSessionModel.session_status == "active")
                                    & (ConversationSessionModel.last_activity_at >= cutoff_iso),
                                    1,
                                ),
                                else_=0,
                            )
                        ),
                        func.sum(
                            case(
                                (
                                    (ConversationSessionModel.session_status == "active")
                                    & (ConversationSessionModel.last_activity_at < cutoff_iso),
                                    1,
                                ),
                                else_=0,
                            )
                        ),
                        func.sum(
                            case((ConversationSessionModel.session_status == "failed", 1), else_=0)
                        ),
                    ),
                    filters,
                    survey_id=survey_id,
                )
            ).one()
            total_sessions = int(sc[0] or 0)
            completed = int(sc[1] or 0)
            incomplete = int(sc[2] or 0)
            abandoned = int(sc[3] or 0)
            failed = int(sc[4] or 0)

            ans_counts = db.execute(
                _apply_session_filters(
                    select(
                        func.count(StructuredAnswerModel.id),
                        func.sum(case((StructuredAnswerModel.skipped.is_(False), 1), else_=0)),
                        func.sum(case((StructuredAnswerModel.is_code_mixed.is_(True), 1), else_=0)),
                    ).join(
                        ConversationSessionModel,
                        StructuredAnswerModel.session_id == ConversationSessionModel.id,
                    ),
                    filters,
                    survey_id=survey_id,
                )
            ).one()
            total_answers = int(ans_counts[0] or 0)
            non_skipped = int(ans_counts[1] or 0)
            code_mixed = int(ans_counts[2] or 0)

            dur_rows = db.execute(
                _apply_session_filters(
                    select(
                        ConversationSessionModel.created_at,
                        ConversationSessionModel.completed_at,
                    ).where(ConversationSessionModel.session_status == "completed"),
                    filters,
                    survey_id=survey_id,
                )
            ).all()
            durations = [
                (end_dt - start_dt).total_seconds()
                for c_at, done_at in dur_rows
                if (start_dt := _parse_utc(c_at)) is not None
                and (end_dt := _parse_utc(done_at)) is not None
                and end_dt >= start_dt
            ]

            ver_rows = db.execute(
                _apply_session_filters(
                    select(
                        ConversationSessionModel.survey_version,
                        func.count(ConversationSessionModel.id),
                    ).group_by(ConversationSessionModel.survey_version),
                    filters,
                    survey_id=survey_id,
                )
            ).all()

            lang_rows = db.execute(
                _apply_session_filters(
                    select(
                        ConversationSessionModel.preferred_language,
                        func.count(ConversationSessionModel.id),
                    ).group_by(ConversationSessionModel.preferred_language),
                    filters,
                    survey_id=survey_id,
                )
            ).all()

            survey_meta = {
                "survey_id": survey.id,
                "title": survey.title,
                "description": survey.description,
                "current_version": survey.version,
                "is_active": survey.is_active,
            }

        return {
            **survey_meta,
            "total_sessions": total_sessions,
            "completed_sessions": completed,
            "incomplete_sessions": incomplete,
            "abandoned_sessions": abandoned,
            "failed_sessions": failed,
            "completion_rate_percent": _pct(completed, total_sessions),
            "total_recorded_answers": total_answers,
            "non_skipped_answers": non_skipped,
            "code_mixed_response_count": code_mixed,
            "code_mixed_percentage": _pct(code_mixed, non_skipped),
            "avg_session_duration_seconds": (
                round(sum(durations) / len(durations), 1) if durations else None
            ),
            "version_breakdown": [
                {"version": int(v), "session_count": int(cnt)}
                for v, cnt in sorted(ver_rows, key=lambda x: x[0])
            ],
            "language_distribution": sorted(
                [
                    {
                        **_lang_label(code),
                        "count": int(cnt),
                        "percentage": _pct(cnt, total_sessions),
                    }
                    for code, cnt in lang_rows
                ],
                key=lambda x: x["count"],
                reverse=True,
            ),
        }

    def get_question_analytics(
        self,
        survey_id: str,
        filters: AnalyticsFilterParams,
    ) -> Optional[dict[str, Any]]:
        """Snapshot-aware question analytics (never mixes historical answers with edited definitions)."""
        with self._db.session_scope() as db:
            survey = db.get(SurveyModel, survey_id)
            if survey is None:
                return None

            sessions = db.scalars(
                _apply_session_filters(
                    select(ConversationSessionModel),
                    filters,
                    survey_id=survey_id,
                )
            ).all()

            session_ids = [s.id for s in sessions]
            answers_by_key: dict[tuple[int, str], list[StructuredAnswerModel]] = defaultdict(list)
            answered_session_sets: dict[tuple[int, str], set[str]] = defaultdict(set)
            reached_counts: Counter[tuple[int, str]] = Counter()
            question_meta: dict[tuple[int, str], dict[str, Any]] = {}

            # Load all relevant answers in ONE query (zero N+1!)
            if session_ids:
                ans_rows = db.scalars(
                    select(StructuredAnswerModel).where(
                        StructuredAnswerModel.session_id.in_(session_ids)
                    )
                ).all()
                sess_version_map = {s.id: s.survey_version for s in sessions}
                for a in ans_rows:
                    ver = sess_version_map.get(a.session_id, 1)
                    answers_by_key[(ver, a.question_id)].append(a)
                    answered_session_sets[(ver, a.question_id)].add(a.session_id)

            for s in sessions:
                ver = s.survey_version
                snap = s.survey_snapshot if isinstance(s.survey_snapshot, dict) else {}
                questions = snap.get("questions", [])
                for idx, q in enumerate(questions):
                    qid = str(q.get("id", ""))
                    if not qid:
                        continue
                    key = (ver, qid)
                    if key not in question_meta:
                        question_meta[key] = {
                            "survey_version": ver,
                            "question_id": qid,
                            "question_text": str(q.get("text", qid)),
                            "question_type": str(q.get("type", "open_ended")),
                            "required": bool(q.get("required", True)),
                            "options": list(q.get("options") or []),
                            "order_index": idx,
                        }
                    # Session reached this question if completed, index passed it, or answer row exists
                    if (
                        s.session_status == "completed"
                        or idx <= s.current_question_index
                        or s.id in answered_session_sets[key]
                    ):
                        reached_counts[key] += 1

            # If no sessions exist yet for this survey, show current survey questions with 0 counts
            if not question_meta:
                for idx, q in enumerate(survey.questions or []):
                    qid = str(q.get("id", ""))
                    question_meta[(survey.version, qid)] = {
                        "survey_version": survey.version,
                        "question_id": qid,
                        "question_text": str(q.get("text", qid)),
                        "question_type": str(q.get("type", "open_ended")),
                        "required": bool(q.get("required", True)),
                        "options": list(q.get("options") or []),
                        "order_index": idx,
                    }

            results: list[dict[str, Any]] = []
            for key, meta in sorted(
                question_meta.items(), key=lambda kv: (kv[0][0], kv[1]["order_index"])
            ):
                rows = answers_by_key.get(key, [])
                reached = reached_counts.get(key, 0)
                skipped_rows = [r for r in rows if r.skipped]
                answered_rows = [r for r in rows if not r.skipped]
                answered_count = len(answered_rows)
                skipped_count = len(skipped_rows)

                item: dict[str, Any] = {
                    "survey_version": meta["survey_version"],
                    "question_id": meta["question_id"],
                    "question_text": meta["question_text"],
                    "question_type": meta["question_type"],
                    "required": meta["required"],
                    "reached_count": reached,
                    "answered_count": answered_count,
                    "skipped_count": skipped_count,
                    "completion_rate_percent": _pct(answered_count, reached),
                    "skip_rate_percent": _pct(skipped_count, reached),
                    "distribution": {},
                }

                qtype = meta["question_type"]
                if qtype == "rating":
                    ratings: list[int] = []
                    counts = {str(n): 0 for n in range(1, 6)}
                    for r in answered_rows:
                        val = r.structured_value
                        if isinstance(val, (int, float)) and 1 <= int(val) <= 5:
                            iv = int(val)
                            ratings.append(iv)
                            counts[str(iv)] += 1
                    item["distribution"] = {
                        "average_rating": round(sum(ratings) / len(ratings), 2) if ratings else None,
                        "median_rating": float(statistics.median(ratings)) if ratings else None,
                        "valid_rating_count": len(ratings),
                        "buckets": [
                            {
                                "label": str(n),
                                "count": counts[str(n)],
                                "percentage": _pct(counts[str(n)], len(ratings)),
                            }
                            for n in range(1, 6)
                        ],
                    }
                elif qtype == "multiple_choice":
                    opt_counts: Counter[str] = Counter({opt: 0 for opt in meta["options"]})
                    other_count = 0
                    for r in answered_rows:
                        val = r.structured_value
                        if isinstance(val, str) and val in opt_counts:
                            opt_counts[val] += 1
                        elif val is not None:
                            other_count += 1
                    total_valid = sum(opt_counts.values()) + other_count
                    buckets = [
                        {
                            "label": opt,
                            "count": opt_counts[opt],
                            "percentage": _pct(opt_counts[opt], total_valid),
                        }
                        for opt in meta["options"]
                    ]
                    if other_count:
                        buckets.append(
                            {
                                "label": "Other / Unclear",
                                "count": other_count,
                                "percentage": _pct(other_count, total_valid),
                            }
                        )
                    item["distribution"] = {"buckets": buckets, "valid_count": total_valid}
                elif qtype == "yes_no":
                    yes_cnt = 0
                    no_cnt = 0
                    other_cnt = 0
                    for r in answered_rows:
                        val = r.structured_value
                        if val is True or (isinstance(val, str) and val.lower() == "yes"):
                            yes_cnt += 1
                        elif val is False or (isinstance(val, str) and val.lower() == "no"):
                            no_cnt += 1
                        else:
                            other_cnt += 1
                    total_yn = yes_cnt + no_cnt + other_cnt
                    item["distribution"] = {
                        "yes_count": yes_cnt,
                        "no_count": no_cnt,
                        "other_count": other_cnt,
                        "buckets": [
                            {"label": "Yes", "count": yes_cnt, "percentage": _pct(yes_cnt, total_yn)},
                            {"label": "No", "count": no_cnt, "percentage": _pct(no_cnt, total_yn)},
                            {
                                "label": "Other / Unclear",
                                "count": other_cnt,
                                "percentage": _pct(other_cnt, total_yn),
                            },
                        ],
                    }
                else:
                    # Open-ended: anonymized snippets only (never invent themes without LLM)
                    samples = [
                        {
                            "text": (r.normalized_interpretation or r.raw_response)[:240],
                            "original_language": r.original_language,
                            "is_code_mixed": r.is_code_mixed,
                        }
                        for r in answered_rows[-5:]
                        if (r.normalized_interpretation or r.raw_response).strip()
                    ]
                    item["distribution"] = {
                        "response_count": answered_count,
                        "sample_responses": samples,
                    }

                results.append(item)

        return {
            "survey_id": survey_id,
            "questions": results,
        }

    def get_open_ended_corpus(
        self,
        survey_id: str,
        filters: AnalyticsFilterParams,
        *,
        max_items: int = 80,
    ) -> tuple[list[dict[str, Any]], str, int]:
        """Return anonymized open-ended responses + deterministic cache fingerprint."""
        with self._db.session_scope() as db:
            rows = db.execute(
                _apply_session_filters(
                    select(StructuredAnswerModel)
                    .join(
                        ConversationSessionModel,
                        StructuredAnswerModel.session_id == ConversationSessionModel.id,
                    )
                    .where(
                        StructuredAnswerModel.question_type == "open_ended",
                        StructuredAnswerModel.skipped.is_(False),
                    ),
                    filters,
                    survey_id=survey_id,
                ).order_by(StructuredAnswerModel.id.desc())
            ).scalars().all()

            sig_src = "|".join(
                f"{r.id}:{r.created_at}:{len(r.raw_response)}" for r in rows
            )
            fingerprint = hashlib.sha256(sig_src.encode("utf-8")).hexdigest()[:16]
            sample = [
                {
                    "question_id": r.question_id,
                    "text": (r.normalized_interpretation or r.raw_response).strip()[:300],
                    "original_language": r.original_language,
                    "is_code_mixed": r.is_code_mixed,
                }
                for r in rows[:max_items]
                if (r.normalized_interpretation or r.raw_response).strip()
            ]
            return sample, fingerprint, len(rows)

    def get_survey_responses_page(
        self,
        survey_id: str,
        filters: AnalyticsFilterParams,
        *,
        limit: int = 50,
        offset: int = 0,
    ) -> Optional[dict[str, Any]]:
        safe_limit = max(1, min(limit, 500))
        safe_offset = max(0, offset)
        with self._db.session_scope() as db:
            if db.get(SurveyModel, survey_id) is None:
                return None
            base_stmt = _apply_session_filters(
                select(StructuredAnswerModel, ConversationSessionModel).join(
                    ConversationSessionModel,
                    StructuredAnswerModel.session_id == ConversationSessionModel.id,
                ),
                filters,
                survey_id=survey_id,
            )
            total = int(db.scalar(select(func.count()).select_from(base_stmt.subquery())) or 0)
            rows = db.execute(
                base_stmt.order_by(StructuredAnswerModel.id.desc())
                .offset(safe_offset)
                .limit(safe_limit)
            ).all()
            items = [
                {
                    "session_ref": hashlib.sha256(sess.id.encode("utf-8")).hexdigest()[:8],
                    "survey_version": sess.survey_version,
                    "session_status": sess.session_status,
                    "question_id": ans.question_id,
                    "question_type": ans.question_type,
                    "raw_response": ans.raw_response,
                    "normalized_interpretation": ans.normalized_interpretation or ans.interpretation,
                    "structured_value": ans.structured_value,
                    "original_language": ans.original_language,
                    "preferred_language": sess.preferred_language,
                    "is_code_mixed": ans.is_code_mixed,
                    "confidence": ans.confidence,
                    "skipped": ans.skipped,
                    "timestamp": ans.created_at,
                }
                for ans, sess in rows
            ]
        return {
            "survey_id": survey_id,
            "items": items,
            "total": total,
            "limit": safe_limit,
            "offset": safe_offset,
        }
