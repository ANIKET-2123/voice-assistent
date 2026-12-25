"""Idempotent, transactional schema migration runner tracked in `schema_migrations`."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Callable

from sqlalchemy import Engine, inspect, select, text
from sqlalchemy.orm import Session

from app.database.models import Base, SchemaMigrationModel, SurveyDraftModel

logger = logging.getLogger("voicesathi.migrations")


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _migration_001_initial_schema(engine: Engine) -> None:
    """Create initial Phase 5 tables, foreign keys, constraints, and indexes."""
    Base.metadata.create_all(bind=engine)


def _migration_002_add_participant_name(engine: Engine) -> None:
    """Safely add nullable Unicode `participant_name` column without altering existing rows."""
    inspector = inspect(engine)
    if not inspector.has_table("conversation_sessions"):
        return
    cols = {col["name"] for col in inspector.get_columns("conversation_sessions")}
    if "participant_name" in cols:
        return
    with engine.begin() as conn:
        conn.execute(
            text("ALTER TABLE conversation_sessions ADD COLUMN participant_name VARCHAR(120)")
        )


def _migration_003_add_survey_drafts(engine: Engine) -> None:
    """Create `survey_drafts` table for AI Survey Creator without touching existing tables."""
    SurveyDraftModel.__table__.create(bind=engine, checkfirst=True)


MIGRATIONS: tuple[tuple[str, Callable[[Engine], None]], ...] = (
    ("001_initial_phase5_schema", _migration_001_initial_schema),
    ("002_add_participant_name", _migration_002_add_participant_name),
    ("003_add_survey_drafts", _migration_003_add_survey_drafts),
)


def run_migrations(engine: Engine) -> list[str]:
    """Apply all pending migrations in order; safe to call on every server startup."""
    inspector = inspect(engine)
    if not inspector.has_table("schema_migrations"):
        SchemaMigrationModel.__table__.create(bind=engine, checkfirst=True)

    applied_now: list[str] = []
    with Session(bind=engine) as db:
        existing = set(db.scalars(select(SchemaMigrationModel.version)).all())

    for version, fn in MIGRATIONS:
        if version in existing:
            continue
        logger.info("Applying database migration version=%s", version)
        fn(engine)
        with Session(bind=engine) as db:
            db.add(SchemaMigrationModel(version=version, applied_at=_utc_now()))
            db.commit()
        applied_now.append(version)

    return applied_now
