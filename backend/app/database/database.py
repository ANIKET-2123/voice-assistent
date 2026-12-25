"""Database engine, session factory, and SQLite configuration for VoiceSathi Phase 5."""

from __future__ import annotations

import logging
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

logger = logging.getLogger("voicesathi.database")


class DatabaseError(Exception):
    """Structured domain exception for database availability or integrity failures."""

    def __init__(self, *, status_code: int = 500, code: str = "DATABASE_ERROR", message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


class Base(DeclarativeBase):
    """Shared SQLAlchemy 2.x declarative base."""


def _ensure_sqlite_directory(database_url: str) -> None:
    """Create parent directory automatically for file-based SQLite URLs."""
    if not database_url.startswith("sqlite:///"):
        return
    raw_path = database_url[len("sqlite:///") :]
    if not raw_path or raw_path == ":memory:":
        return
    db_path = Path(raw_path)
    if not db_path.is_absolute():
        db_path = Path.cwd() / db_path
    db_path.parent.mkdir(parents=True, exist_ok=True)


def _is_memory_sqlite(database_url: str) -> bool:
    return database_url in {"sqlite://", "sqlite:///:memory:"}


def create_db_engine(database_url: str) -> Engine:
    """Create a properly configured SQLAlchemy engine (foreign keys + WAL for SQLite)."""
    _ensure_sqlite_directory(database_url)
    is_sqlite = database_url.startswith("sqlite")
    kwargs: dict = {
        "future": True,
        "echo": False,
    }
    if is_sqlite:
        kwargs["connect_args"] = {"check_same_thread": False, "timeout": 15}
        if _is_memory_sqlite(database_url):
            kwargs["poolclass"] = StaticPool

    engine = create_engine(database_url, **kwargs)

    if is_sqlite:
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.execute("PRAGMA busy_timeout=5000")
                if not _is_memory_sqlite(database_url):
                    cursor.execute("PRAGMA journal_mode=WAL")
            finally:
                cursor.close()

    return engine


class DatabaseManager:
    """Owns SQLAlchemy engine, sessionmaker, health checks, and transaction helper."""

    def __init__(self, database_url: str) -> None:
        self.database_url = database_url
        self.engine = create_db_engine(database_url)
        self.session_factory = sessionmaker(
            bind=self.engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )

    @contextmanager
    def session_scope(self) -> Iterator[Session]:
        """Yield a transactional SQLAlchemy session with automatic commit/rollback."""
        db = self.session_factory()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def ping(self) -> bool:
        """Check live database connectivity."""
        try:
            with self.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return True
        except Exception as exc:
            logger.error("Database health ping failed error_type=%s", type(exc).__name__)
            return False

    def dispose(self) -> None:
        self.engine.dispose()
