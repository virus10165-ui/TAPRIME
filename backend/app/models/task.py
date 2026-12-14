from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base_class import Base
from app.db.enum_types import str_enum
from app.models.enums import TaskStatus


class Task(Base):
    """Задача, которую руководитель ставит подчинённому (Phase 2).

    Кто кому может ставить задачи — проверяется в app/services/task_service.py
    при создании, а не на уровне модели:
      - ORG_HEAD  -> любому DEPT_HEAD своей компании
      - DEPT_HEAD -> только EMPLOYEE своего же подразделения

    Оценка выполнения (score_percent) не хранится отдельным столбцом —
    считается на лету от deadline_at/created_at/done_at (см.
    task_service.compute_task_score), по аналогии с тем, как в служебных
    записках просрочка шага считается как (now - deadline_at), а не хранится
    готовым числом.
    """

    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    company_id: Mapped[int] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), nullable=False, index=True)
    creator_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), nullable=False, index=True)
    assignee_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), nullable=False, index=True)

    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    status: Mapped[TaskStatus] = mapped_column(str_enum(TaskStatus), nullable=False, default=TaskStatus.NEW)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Дедлайн всегда на 18:00 выбранного дня — время не выбирается отдельно,
    # фронтенд сам подставляет 18:00 к выбранной дате (см. task_service.build_deadline).
    deadline_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Просрочка отслеживается так же, как у шагов согласования служебных
    # записок (см. MemoApprovalStep) — is_overdue выставляется сканером раз в
    # 15 минут, overdue_notified_at не даёт слать повторные уведомления.
    is_overdue: Mapped[bool] = mapped_column(default=False, nullable=False)
    overdue_notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    creator: Mapped["User"] = relationship(foreign_keys=[creator_id])
    assignee: Mapped["User"] = relationship(foreign_keys=[assignee_id])
    attachments: Mapped[list["TaskAttachment"]] = relationship(
        back_populates="task", cascade="all, delete-orphan", order_by="TaskAttachment.id"
    )


class TaskAttachment(Base):
    """Файл, приложенный к задаче. Хранится на диске сервера (каталог
    settings.UPLOAD_DIR/tasks — реальное файловое хранилище, в отличие от
    фото сотрудников/картинок «О компании», которые хранятся как base64
    прямо в БД). В БД — только метаданные и сгенерированное имя файла на
    диске (stored_name), чтобы избежать коллизий и обхода пути (path
    traversal) через оригинальное имя файла."""

    __tablename__ = "task_attachments"

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False, index=True)

    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_name: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    content_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)

    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    task: Mapped["Task"] = relationship(back_populates="attachments")
