"""SQLite-backed MessageRepository with ordered retrieval and pagination."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from app.database.database import DatabaseError, DatabaseManager
from app.database.models import ConversationMessageModel
from app.services.conversation.conversation_state import (
    ConversationMessage,
    ConversationState,
)


class SQLiteMessageRepository:
    """Persists and queries ordered conversation messages."""

    def __init__(self, db_manager: DatabaseManager) -> None:
        self._db = db_manager

    def list_by_session(
        self, session_id: str, *, limit: int = 100, offset: int = 0
    ) -> tuple[list[ConversationMessage], int]:
        safe_limit = max(1, min(limit, 500))
        safe_offset = max(0, offset)
        try:
            with self._db.session_scope() as session:
                total = int(
                    session.scalar(
                        select(func.count(ConversationMessageModel.id)).where(
                            ConversationMessageModel.session_id == session_id
                        )
                    )
                    or 0
                )
                rows = session.scalars(
                    select(ConversationMessageModel)
                    .where(ConversationMessageModel.session_id == session_id)
                    .order_by(ConversationMessageModel.id.asc())
                    .offset(safe_offset)
                    .limit(safe_limit)
                ).all()
                messages = [
                    ConversationMessage(
                        role=r.role,
                        text=r.content,
                        state=ConversationState(r.message_type),
                        question_id=r.question_id,
                        timestamp=r.created_at,
                    )
                    for r in rows
                ]
                return messages, total
        except SQLAlchemyError as exc:
            raise DatabaseError(
                status_code=503,
                code="DATABASE_UNAVAILABLE",
                message="Unable to read conversation history from database.",
            ) from exc
