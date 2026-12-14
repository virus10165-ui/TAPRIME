import os
from datetime import date, datetime, timezone
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_tenant_user, require_roles
from app.core.config import settings
from app.core.roles import has_role
from app.db.session import get_db
from app.models.enums import NotificationType, UserRole
from app.models.notification import Notification
from app.models.task import Task, TaskAttachment
from app.models.user import User
from app.schemas.task import TaskAssignableUserOut, TaskAttachmentOut, TaskOut
from app.services import task_service

router = APIRouter(prefix="/tasks", tags=["tasks"])

# Задачи ставят только руководитель организации (руководителям подразделений)
# и руководитель подразделения (сотрудникам своего отдела) — см. concept.md.
_require_task_creator = require_roles(UserRole.ORG_HEAD, UserRole.DEPT_HEAD)

# Round 10 (2026-09-17): удаление и редактирование любой задачи компании,
# а также фильтр по отделам в общем списке — доступны только администратору
# компании, см. concept.md.
_require_company_admin = require_roles(UserRole.COMPANY_ADMIN)


class TaskUpdate(BaseModel):
    """Тело PATCH /tasks/{id} — редактирование задачи администратором
    компании (Round 10). Локальная схема прямо в роутере, не в
    app/schemas/task.py, чтобы не трогать существующий файл схем — поля
    выборочные (exclude_unset), можно менять не всё сразу."""

    title: str | None = None
    description: str | None = None
    assignee_id: int | None = None
    deadline_date: date | None = None


def _serialize(task: Task) -> TaskOut:
    return TaskOut(
        id=task.id,
        creator_id=task.creator_id,
        creator_name=task.creator.full_name,
        assignee_id=task.assignee_id,
        assignee_name=task.assignee.full_name,
        title=task.title,
        description=task.description,
        status=task.status,
        created_at=task.created_at,
        deadline_at=task.deadline_at,
        done_at=task.done_at,
        is_overdue=task.is_overdue,
        score_percent=task_service.compute_task_score(task),
        attachments=[TaskAttachmentOut.model_validate(a) for a in task.attachments],
    )


def _get_visible_task(db: Session, current_user: User, task_id: int) -> Task:
    """Видимость задачи: администратор компании видит все задачи компании,
    остальные роли — только те, где сами постановщик или исполнитель (без
    общего обзора по компании) — см. обсуждение в concept.md. С Round 9 —
    по полному набору ролей (has_role), а не только основной: если у
    пользователя ЕСТЬ роль company_admin среди прочих, он тоже видит всё."""
    task = db.get(Task, task_id)
    if task is None or task.company_id != current_user.company_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Задача не найдена")
    if not has_role(current_user, UserRole.COMPANY_ADMIN) and current_user.id not in (task.creator_id, task.assignee_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Нет доступа к этой задаче")
    return task


@router.get("/assignable-users", response_model=list[TaskAssignableUserOut])
def list_assignable_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_task_creator),
) -> list[User]:
    return task_service.list_assignable_users(db, current_user)


@router.get("", response_model=list[TaskOut])
def list_tasks(
    department_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_tenant_user),
) -> list[TaskOut]:
    query = db.query(Task).filter(Task.company_id == current_user.company_id)
    if not has_role(current_user, UserRole.COMPANY_ADMIN):
        query = query.filter(or_(Task.creator_id == current_user.id, Task.assignee_id == current_user.id))
    if department_id is not None:
        # Фильтр по отделам (Round 10) — для удобства администратора
        # компании, который видит вообще все задачи компании: отдел
        # смотрим по исполнителю задачи, не по постановщику.
        query = query.join(User, Task.assignee_id == User.id).filter(User.department_id == department_id)
    tasks = query.order_by(Task.id.desc()).all()
    return [_serialize(t) for t in tasks]


@router.get("/{task_id}", response_model=TaskOut)
def get_task(
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_tenant_user),
) -> TaskOut:
    task = _get_visible_task(db, current_user, task_id)
    return _serialize(task)


@router.patch("/{task_id}", response_model=TaskOut)
def update_task(
    task_id: int,
    payload: TaskUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_company_admin),
) -> TaskOut:
    """Редактирование любой задачи компании — доступно только администратору
    компании (Round 10, см. concept.md). Обычный постановщик редактировать
    свою же задачу пока не может — сознательно оставлено вне объёма этого
    раунда. Вложения через этот эндпоинт не меняются (не входило в запрос)."""
    task = db.get(Task, task_id)
    if task is None or task.company_id != current_user.company_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Задача не найдена")

    data = payload.model_dump(exclude_unset=True)

    if "title" in data:
        title = (data["title"] or "").strip()
        if not title:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Укажите наименование задачи")
        task.title = title

    if "description" in data:
        task.description = (data["description"] or "").strip() or None

    if "assignee_id" in data and data["assignee_id"] is not None:
        assignee = db.get(User, data["assignee_id"])
        if assignee is None or assignee.company_id != current_user.company_id or not assignee.is_active:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Исполнитель не найден")
        task.assignee_id = assignee.id

    if "deadline_date" in data and data["deadline_date"] is not None:
        deadline_at = task_service.build_deadline(data["deadline_date"])
        task.deadline_at = deadline_at
        # Правка срока вручную — если новый срок снова в будущем, сбрасываем
        # флаг «просрочка уже была» и отметку об уведомлении, чтобы
        # планировщик (scan_overdue_tasks) корректно отследил задачу заново.
        if deadline_at > datetime.now(timezone.utc):
            task.is_overdue = False
            task.overdue_notified_at = None

    db.commit()
    db.refresh(task)
    return _serialize(task)


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_company_admin),
) -> None:
    """Удаление задачи — доступно только администратору компании (Round 10,
    см. concept.md). Необратимо: удаляет вложения (и сами файлы с диска),
    отвязывает от задачи уведомления (история уведомлений остаётся, просто
    без ссылки на удалённую задачу — task_id становится NULL), затем саму
    задачу."""
    task = db.get(Task, task_id)
    if task is None or task.company_id != current_user.company_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Задача не найдена")

    db.query(Notification).filter(Notification.task_id == task.id).update({"task_id": None})

    for attachment in list(task.attachments):
        path = os.path.join(settings.UPLOAD_DIR, "tasks", attachment.stored_name)
        if os.path.isfile(path):
            os.remove(path)
        db.delete(attachment)

    db.delete(task)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Не удалось удалить задачу")


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(
    title: str = Form(...),
    description: str | None = Form(None),
    assignee_id: int = Form(...),
    deadline_date: date = Form(...),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_task_creator),
) -> TaskOut:
    title = title.strip()
    if not title:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Укажите наименование задачи")

    assignee = task_service.validate_assignee(db, current_user, assignee_id)
    deadline_at = task_service.build_deadline(deadline_date)
    if deadline_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Срок выполнения должен быть в будущем")

    task = Task(
        company_id=current_user.company_id,
        creator_id=current_user.id,
        assignee_id=assignee.id,
        title=title,
        description=(description or "").strip() or None,
        deadline_at=deadline_at,
    )
    db.add(task)
    db.flush()  # получить task.id для вложений

    real_files = [f for f in files if f.filename]
    if real_files:
        attachments = await task_service.save_attachments(task.id, real_files)
        db.add_all(attachments)

    db.add(
        Notification(
            user_id=assignee.id,
            task_id=task.id,
            type=NotificationType.TASK_ASSIGNED,
            message=f"Вам поставлена новая задача: «{task.title}»",
        )
    )

    db.commit()
    db.refresh(task)
    return _serialize(task)


@router.post("/{task_id}/complete", response_model=TaskOut)
def complete_task(
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_tenant_user),
) -> TaskOut:
    task = _get_visible_task(db, current_user, task_id)
    task = task_service.mark_done(db, task, current_user)
    return _serialize(task)


@router.get("/attachments/{attachment_id}/download")
def download_attachment(
    attachment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_tenant_user),
) -> FileResponse:
    attachment = db.get(TaskAttachment, attachment_id)
    if attachment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Файл не найден")
    _get_visible_task(db, current_user, attachment.task_id)  # та же проверка доступа, что и у самой задачи

    path = os.path.join(settings.UPLOAD_DIR, "tasks", attachment.stored_name)
    if not os.path.isfile(path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Файл не найден на сервере")

    response = FileResponse(path, media_type=attachment.content_type or "application/octet-stream")
    # Content-Disposition вручную (RFC 5987), а не через filename= у
    # FileResponse — оригинальные имена файлов обычно на кириллице, а
    # HTTP-заголовки должны быть latin-1-совместимы.
    safe_name = quote(attachment.original_name)
    response.headers["Content-Disposition"] = f"attachment; filename*=UTF-8''{safe_name}"
    return response
