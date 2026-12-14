from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.models.enums import TaskStatus


class TaskAttachmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    original_name: str
    content_type: str | None
    size_bytes: int
    uploaded_at: datetime


class TaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    creator_id: int
    creator_name: str
    assignee_id: int
    assignee_name: str
    title: str
    description: str | None
    status: TaskStatus
    created_at: datetime
    deadline_at: datetime
    done_at: datetime | None
    is_overdue: bool
    # Оценка по шкале просрочки (0-100%), см. task_service.compute_task_score.
    # None — дедлайн ещё не наступил и задача не выполнена (оценка ещё не определена).
    score_percent: float | None
    attachments: list[TaskAttachmentOut] = []


class TaskAssignableUserOut(BaseModel):
    """Пользователь, которому текущий постановщик вправе поставить задачу —
    для выпадающего списка «Исполнитель» в форме создания задачи."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    full_name: str
    position: str | None
