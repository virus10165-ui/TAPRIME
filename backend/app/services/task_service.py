import os
import uuid
from datetime import date, datetime, time, timezone

from fastapi import HTTPException, UploadFile, status
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.core.roles import role_set
from app.models.enums import NotificationType, TaskStatus, UserRole
from app.models.notification import Notification
from app.models.task import Task, TaskAttachment
from app.models.user import User

# Ограничения на вложения — чтобы одна задача не могла раздуть диск сервера
MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024  # 20 МБ на файл
MAX_ATTACHMENTS_PER_TASK = 10

# Дедлайн задачи всегда на 18:00 выбранного дня (см. concept.md) — время не
# выбирается отдельно, фронтенд отправляет только дату.
TASK_DEADLINE_HOUR = 18


def _upload_dir() -> str:
    path = os.path.join(settings.UPLOAD_DIR, "tasks")
    os.makedirs(path, exist_ok=True)
    return path


def build_deadline(deadline_date: date) -> datetime:
    """Дедлайн задачи — всегда 18:00 выбранного дня, в UTC (сервер и БД везде
    работают в UTC, как и дедлайны согласования служебных записок)."""
    return datetime.combine(deadline_date, time(hour=TASK_DEADLINE_HOUR), tzinfo=timezone.utc)


def validate_assignee(db: Session, creator: User, assignee_id: int) -> User:
    """Проверяет, что постановщик вправе поставить задачу именно этому
    исполнителю:
      - руководитель организации -> любому руководителю подразделения компании
      - руководитель подразделения -> только сотруднику своего же подразделения
    Остальные роли до этой функции не доходят — эндпоинт создания задачи
    закрыт require_roles(ORG_HEAD, DEPT_HEAD) на уровне роутера.

    С Round 9 (мультиролевая система) проверяется весь набор ролей — и
    постановщика, и исполнителя — через role_set(), а не единственная роль:
    например, администратор компании с дополнительной ролью «руководитель
    организации» может поставить задачу руководителю подразделения, у
    которого «руководитель подразделения» тоже может быть не единственной
    ролью. Если у постановщика есть обе роли (org_head и dept_head) сразу —
    подходит любой вариант."""
    assignee = db.get(User, assignee_id)
    if assignee is None or assignee.company_id != creator.company_id or not assignee.is_active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Исполнитель не найден")

    creator_roles = role_set(creator)
    if not (creator_roles & {UserRole.ORG_HEAD, UserRole.DEPT_HEAD}):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Эта роль не может ставить задачи")

    assignee_roles = role_set(assignee)

    if UserRole.ORG_HEAD in creator_roles and UserRole.DEPT_HEAD in assignee_roles:
        return assignee

    if (
        UserRole.DEPT_HEAD in creator_roles
        and UserRole.EMPLOYEE in assignee_roles
        and assignee.department_id is not None
        and assignee.department_id == creator.department_id
    ):
        return assignee

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=(
            "Исполнитель не подходит: руководитель организации может ставить задачи только "
            "руководителям подразделений, руководитель подразделения — только сотрудникам "
            "своего подразделения"
        ),
    )


def list_assignable_users(db: Session, creator: User) -> list[User]:
    """Список сотрудников для выпадающего списка «Исполнитель» в форме
    создания задачи — те же правила, что и в validate_assignee выше (с Round
    9 — по полному набору ролей, объединение вариантов, если у постановщика
    несколько применимых ролей сразу)."""
    creator_roles = role_set(creator)
    results: list[User] = []
    seen_ids: set[int] = set()

    if UserRole.ORG_HEAD in creator_roles:
        candidates = db.query(User).filter(User.company_id == creator.company_id, User.is_active.is_(True))
        for u in candidates.options(selectinload(User.extra_role_links)).order_by(User.full_name).all():
            if UserRole.DEPT_HEAD in role_set(u) and u.id not in seen_ids:
                results.append(u)
                seen_ids.add(u.id)

    if UserRole.DEPT_HEAD in creator_roles and creator.department_id is not None:
        candidates = db.query(User).filter(
            User.company_id == creator.company_id,
            User.department_id == creator.department_id,
            User.is_active.is_(True),
        )
        for u in candidates.options(selectinload(User.extra_role_links)).order_by(User.full_name).all():
            if UserRole.EMPLOYEE in role_set(u) and u.id not in seen_ids:
                results.append(u)
                seen_ids.add(u.id)

    return results


async def save_attachments(task_id: int, files: list[UploadFile]) -> list[TaskAttachment]:
    """Сохраняет вложения задачи на диск сервера (реальное файловое
    хранилище — см. UPLOAD_DIR в config.py) и возвращает записи метаданных
    для добавления в БД. Имя на диске — сгенерированное (uuid4), оригинальное
    имя файла сохраняется только как метаданные, чтобы исключить обход пути."""
    if len(files) > MAX_ATTACHMENTS_PER_TASK:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Не больше {MAX_ATTACHMENTS_PER_TASK} файлов на одну задачу",
        )

    upload_dir = _upload_dir()
    attachments: list[TaskAttachment] = []
    for upload in files:
        if not upload.filename:
            continue
        data = await upload.read()
        if len(data) > MAX_ATTACHMENT_SIZE:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Файл «{upload.filename}» больше {MAX_ATTACHMENT_SIZE // (1024 * 1024)} МБ",
            )
        ext = os.path.splitext(upload.filename)[1][:16]
        stored_name = f"{task_id}_{uuid.uuid4().hex}{ext}"
        with open(os.path.join(upload_dir, stored_name), "wb") as f:
            f.write(data)
        attachments.append(
            TaskAttachment(
                task_id=task_id,
                original_name=upload.filename[:255],
                stored_name=stored_name,
                content_type=upload.content_type,
                size_bytes=len(data),
            )
        )
    return attachments


def compute_task_score(task: Task) -> float:
    """KPI-процент задачи (Round 10, часть 2, 2026-09-17) — всегда определён,
    считается на лету при каждом запросе, отдельным столбцом в БД не хранится:
    - пока задача активна (не выполнена, дедлайн не наступил) — процент
      убывает по времени: 100% сразу после постановки, линейно снижается к
      дедлайну и достигает 0% ровно в момент наступления срока;
    - после наступления дедлайна — прежняя оценка по шкале просрочки: 100%
      минус доля отведённого времени, ушедшая в просрочку, стоп на 0%.
      Выполненная вовремя или досрочно задача — 100%."""
    now = datetime.now(timezone.utc)

    if task.done_at is not None:
        end_moment = task.done_at
        if end_moment <= task.deadline_at:
            return 100.0
    else:
        if now < task.deadline_at:
            allotted_now = (task.deadline_at - task.created_at).total_seconds()
            if allotted_now <= 0:
                return 100.0
            elapsed = (now - task.created_at).total_seconds()
            remaining = 100.0 - (elapsed / allotted_now) * 100.0
            return max(0.0, min(100.0, round(remaining, 1)))
        end_moment = now

    allotted = (task.deadline_at - task.created_at).total_seconds()
    if allotted <= 0:
        allotted = 1.0
    overdue = (end_moment - task.deadline_at).total_seconds()
    score = 100.0 - (overdue / allotted) * 100.0
    return max(0.0, round(score, 1))


def mark_done(db: Session, task: Task, current_user: User) -> Task:
    if task.assignee_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Только исполнитель может отметить задачу выполненной"
        )
    if task.status == TaskStatus.DONE:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Задача уже отмечена выполненной")

    task.status = TaskStatus.DONE
    task.done_at = datetime.now(timezone.utc)

    db.add(
        Notification(
            user_id=task.creator_id,
            task_id=task.id,
            type=NotificationType.TASK_DONE,
            message=f"Задача «{task.title}» отмечена выполненной ({current_user.full_name})",
        )
    )
    db.commit()
    db.refresh(task)
    return task


def scan_overdue_tasks(db: Session) -> int:
    """Находит просроченные незавершённые задачи и один раз уведомляет
    исполнителя и постановщика. deadline_at не сдвигается — оценка
    (compute_task_score) продолжает падать сама по себе, пока задача не
    отмечена выполненной. Возвращает число найденных просрочек (для
    логирования планировщика)."""
    now = datetime.now(timezone.utc)
    overdue_tasks = (
        db.query(Task)
        .filter(
            Task.status == TaskStatus.NEW,
            Task.deadline_at < now,
            Task.overdue_notified_at.is_(None),
        )
        .all()
    )

    for task in overdue_tasks:
        task.is_overdue = True
        task.overdue_notified_at = now
        db.add(
            Notification(
                user_id=task.assignee_id,
                task_id=task.id,
                type=NotificationType.TASK_OVERDUE,
                message=f"Срок выполнения задачи «{task.title}» истёк",
            )
        )
        db.add(
            Notification(
                user_id=task.creator_id,
                task_id=task.id,
                type=NotificationType.TASK_OVERDUE,
                message=f"Срок задачи «{task.title}», поставленной вами, истёк",
            )
        )

    if overdue_tasks:
        db.commit()
    return len(overdue_tasks)
