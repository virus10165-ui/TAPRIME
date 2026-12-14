import os
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.enums import ApprovalStepStatus, MemoFieldType, MemoStatus, NotificationType
from app.models.memo import Memo, MemoApprovalStep
from app.models.memo_template import MemoTemplate
from app.models.notification import Notification
from app.models.user import User

# Вложение записки (Round 10, часть 2, доп. правка, 2026-09-18) — один
# необязательный файл на записку, тот же лимит, что и у вложений задач.
MAX_MEMO_ATTACHMENT_SIZE = 20 * 1024 * 1024  # 20 МБ


def _memo_upload_dir() -> str:
    path = os.path.join(settings.UPLOAD_DIR, "memos")
    os.makedirs(path, exist_ok=True)
    return path


async def save_memo_attachment(memo: Memo, upload: UploadFile) -> None:
    """Сохраняет вложение записки на диск (тот же именованный Docker-том, что
    и у вложений задач — переживает пересборку образа) и записывает метаданные
    в саму записку. Если у записки уже было вложение — старый файл удаляется
    с диска (переприкладывание заменяет, а не добавляет второй файл)."""
    if not upload.filename:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Файл не выбран")

    data = await upload.read()
    if len(data) > MAX_MEMO_ATTACHMENT_SIZE:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Файл «{upload.filename}» больше {MAX_MEMO_ATTACHMENT_SIZE // (1024 * 1024)} МБ",
        )

    delete_memo_attachment_file(memo)

    upload_dir = _memo_upload_dir()
    ext = os.path.splitext(upload.filename)[1][:16]
    stored_name = f"{memo.id}_{uuid.uuid4().hex}{ext}"
    with open(os.path.join(upload_dir, stored_name), "wb") as f:
        f.write(data)

    memo.attachment_original_name = upload.filename
    memo.attachment_stored_name = stored_name


def delete_memo_attachment_file(memo: Memo) -> None:
    """Удаляет файл текущего вложения записки с диска, если он есть (метаданные
    в самой записке не трогает — вызывающий код решает, что делать с ними)."""
    if not memo.attachment_stored_name:
        return
    path = os.path.join(_memo_upload_dir(), memo.attachment_stored_name)
    if os.path.exists(path):
        os.remove(path)


def _validate_and_build_values(template: MemoTemplate, raw_values: dict) -> dict:
    """Проверяет значения полей записки против конструктора шаблона: тип,
    обязательность, максимальная длина текста. Значения, которых нет в шаблоне,
    отбрасываются — доверяем только описанию полей, а не тому, что прислал клиент."""
    result: dict = {}
    for field in template.fields:
        key = str(field.id)
        value = raw_values.get(key)

        if value is None or value == "":
            if field.required:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Поле «{field.label}» обязательно для заполнения",
                )
            continue

        if field.field_type == MemoFieldType.TEXT:
            if not isinstance(value, str):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Поле «{field.label}» должно быть текстом")
            if field.max_length is not None and len(value) > field.max_length:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Поле «{field.label}»: превышена максимальная длина {field.max_length} символов",
                )
            result[key] = value

        elif field.field_type == MemoFieldType.NUMBER:
            if not isinstance(value, (int, float)) or isinstance(value, bool):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Поле «{field.label}» должно быть числом")
            result[key] = value

        elif field.field_type == MemoFieldType.CURRENCY:
            if not isinstance(value, dict) or "amount" not in value or "currency" not in value:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Поле «{field.label}» должно быть вида {{amount, currency}}",
                )
            amount = value["amount"]
            currency = value["currency"]
            if not isinstance(amount, (int, float)) or isinstance(amount, bool):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Поле «{field.label}»: некорректная сумма")
            if currency not in ("KZT", "USD", "EUR"):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Поле «{field.label}»: неизвестная валюта")
            result[key] = {"amount": amount, "currency": currency}

        elif field.field_type == MemoFieldType.DATE:
            if not isinstance(value, str):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Поле «{field.label}» должно быть датой")
            try:
                datetime.strptime(value, "%Y-%m-%d")
            except ValueError:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST, detail=f"Поле «{field.label}»: некорректная дата (ожидается ГГГГ-ММ-ДД)"
                )
            result[key] = value

    return result


def _activate_step(db: Session, memo: Memo, step: MemoApprovalStep) -> None:
    now = datetime.now(timezone.utc)
    step.status = ApprovalStepStatus.PENDING
    step.became_active_at = now
    step.deadline_at = now + timedelta(hours=step.deadline_hours)
    memo.current_step_order = step.step_order

    db.add(
        Notification(
            user_id=step.approver_id,
            memo_id=memo.id,
            type=NotificationType.APPROVAL_NEEDED,
            message=f"Служебная записка №{memo.id} ожидает вашего согласования",
        )
    )


def _deadline_field_target(template: MemoTemplate, values: dict) -> datetime | None:
    """Ищет в шаблоне поле типа «дата» (Round 10, часть 2, доп. правка,
    2026-09-18) — если оно есть и заполнено, его значение считается сроком
    окончательного согласования записки. От этого срока автоматически
    считается, сколько часов достаётся каждому шагу цепочки (см.
    create_memo). Если поля «дата» в шаблоне нет — поведение не меняется,
    используются фиксированные часы на шаг из конструктора."""
    date_field = next((f for f in template.fields if f.field_type == MemoFieldType.DATE), None)
    if date_field is None:
        return None
    raw = values.get(str(date_field.id))
    if not raw:
        return None
    target_date = datetime.strptime(raw, "%Y-%m-%d").date()
    # Конец выбранного дня — чтобы весь день, на который назначено
    # согласование, ещё считался «в срок».
    return datetime.combine(target_date, datetime.max.time().replace(microsecond=0), tzinfo=timezone.utc)


def create_memo(db: Session, template: MemoTemplate, author: User, raw_values: dict) -> Memo:
    if not template.approval_steps:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="У этого вида служебной записки не настроена цепочка согласования",
        )

    values = _validate_and_build_values(template, raw_values)

    # Следующий номер записки в рамках компании — см. комментарий у
    # Memo.number в app/models/memo.py.
    next_number = (
        db.query(func.max(Memo.number)).filter(Memo.company_id == template.company_id).scalar() or 0
    ) + 1

    memo = Memo(
        company_id=template.company_id,
        template_id=template.id,
        author_id=author.id,
        status=MemoStatus.PENDING,
        values=values,
        number=next_number,
    )
    db.add(memo)
    db.flush()  # получить memo.id

    step_templates = sorted(template.approval_steps, key=lambda s: s.step_order)

    # Автоматическое распределение срока по цепочке (Round 10, часть 2, доп.
    # правка, 2026-09-18): если в шаблоне есть поле «дата» и оно заполнено —
    # время от подачи записки до этой даты делится поровну между всеми
    # шагами цепочки вместо фиксированных часов на шаг из конструктора.
    # Отсчёт срока каждого шага по-прежнему идёт от момента, когда именно
    # этот шаг стал активным (см. _activate_step) — если предыдущий
    # согласующий решил быстрее/медленнее своей доли, общий срок может
    # немного сдвинуться, это осознанное упрощение.
    per_step_hours: int | None = None
    target_dt = _deadline_field_target(template, values)
    if target_dt is not None:
        now = datetime.now(timezone.utc)
        total_hours = (target_dt - now).total_seconds() / 3600
        if total_hours <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Дата согласования должна быть в будущем"
            )
        per_step_hours = max(1, round(total_hours / len(step_templates)))

    steps = []
    for step_template in step_templates:
        steps.append(
            MemoApprovalStep(
                memo_id=memo.id,
                step_order=step_template.step_order,
                approver_id=step_template.approver_id,
                deadline_hours=per_step_hours if per_step_hours is not None else step_template.deadline_hours,
                status=ApprovalStepStatus.WAITING,
            )
        )
    db.add_all(steps)
    db.flush()

    first_step = min(steps, key=lambda s: s.step_order)
    _activate_step(db, memo, first_step)

    db.commit()
    db.refresh(memo)
    return memo


def decide_step(db: Session, memo: Memo, step: MemoApprovalStep, approver: User, approve: bool, comment: str | None) -> Memo:
    if memo.status != MemoStatus.PENDING:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Записка уже согласована/отклонена")
    if step.approver_id != approver.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Вы не согласующий на этом шаге")
    if memo.current_step_order != step.step_order or step.status != ApprovalStepStatus.PENDING:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Сейчас не очередь этого шага")

    now = datetime.now(timezone.utc)
    step.decided_at = now
    step.comment = comment

    if not approve:
        step.status = ApprovalStepStatus.REJECTED
        memo.status = MemoStatus.REJECTED
        memo.current_step_order = None
        memo.decided_at = now
        db.add(
            Notification(
                user_id=memo.author_id,
                memo_id=memo.id,
                type=NotificationType.DECIDED,
                message=f"Служебная записка №{memo.id} отклонена",
            )
        )
        db.commit()
        db.refresh(memo)
        return memo

    step.status = ApprovalStepStatus.APPROVED

    remaining_steps = sorted(
        [s for s in memo.steps if s.step_order > step.step_order],
        key=lambda s: s.step_order,
    )
    if remaining_steps:
        _activate_step(db, memo, remaining_steps[0])
    else:
        memo.status = MemoStatus.APPROVED
        memo.current_step_order = None
        memo.decided_at = now
        db.add(
            Notification(
                user_id=memo.author_id,
                memo_id=memo.id,
                type=NotificationType.DECIDED,
                message=f"Служебная записка №{memo.id} полностью согласована",
            )
        )

    db.commit()
    db.refresh(memo)
    return memo


def scan_overdue_steps(db: Session) -> int:
    """Находит просроченные активные шаги и один раз уведомляет согласующего
    и автора записки. deadline_at не сдвигается — насколько шаг просрочен,
    видно как (сейчас - deadline_at) в отчётах. Возвращает число найденных
    просрочек (для логирования планировщика)."""
    now = datetime.now(timezone.utc)
    overdue_steps = (
        db.query(MemoApprovalStep)
        .filter(
            MemoApprovalStep.status == ApprovalStepStatus.PENDING,
            MemoApprovalStep.deadline_at < now,
            MemoApprovalStep.overdue_notified_at.is_(None),
        )
        .all()
    )

    for step in overdue_steps:
        step.is_overdue = True
        step.overdue_notified_at = now
        memo = step.memo
        db.add(
            Notification(
                user_id=step.approver_id,
                memo_id=memo.id,
                type=NotificationType.OVERDUE,
                message=f"Срок согласования служебной записки №{memo.id} истёк",
            )
        )
        db.add(
            Notification(
                user_id=memo.author_id,
                memo_id=memo.id,
                type=NotificationType.OVERDUE,
                message=f"Срок согласования вашей записки №{memo.id} истёк (сейчас на согласующем {step.approver_id})",
            )
        )

    if overdue_steps:
        db.commit()
    return len(overdue_steps)


def scan_approaching_deadline_steps(db: Session) -> int:
    """Предупреждает согласующего заранее (Round 10, часть 2, доп. правка,
    2026-09-18) — когда от отведённого на шаг времени осталось меньше 25%,
    а решения ещё нет, но срок пока не истёк (для уже просроченных шагов
    работает scan_overdue_steps выше). Одноразово, как и просрочка."""
    now = datetime.now(timezone.utc)
    candidates = (
        db.query(MemoApprovalStep)
        .filter(
            MemoApprovalStep.status == ApprovalStepStatus.PENDING,
            MemoApprovalStep.deadline_at.isnot(None),
            MemoApprovalStep.became_active_at.isnot(None),
            MemoApprovalStep.deadline_at > now,
            MemoApprovalStep.approaching_notified_at.is_(None),
        )
        .all()
    )

    notified = 0
    for step in candidates:
        total_seconds = (step.deadline_at - step.became_active_at).total_seconds()
        if total_seconds <= 0:
            continue
        elapsed_seconds = (now - step.became_active_at).total_seconds()
        if elapsed_seconds / total_seconds < 0.75:
            continue
        step.approaching_notified_at = now
        memo = step.memo
        db.add(
            Notification(
                user_id=step.approver_id,
                memo_id=memo.id,
                type=NotificationType.APPROVAL_DEADLINE_SOON,
                message=f"Скоро истекает срок согласования служебной записки №{memo.id}",
            )
        )
        notified += 1

    if notified:
        db.commit()
    return notified
