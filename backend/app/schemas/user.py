from pydantic import BaseModel, ConfigDict, EmailStr

from app.models.enums import UserRole


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    company_id: int | None
    department_id: int | None
    email: EmailStr
    full_name: str
    role: UserRole
    # Полный набор ролей (основная + дополнительные) — Round 9, мультиролевая
    # система. role выше остаётся для обратной совместимости/меток по умолчанию.
    roles: list[UserRole]
    phone_number: str | None
    position: str | None
    photo: str | None
    is_2fa_enabled: bool
    is_active: bool


class UserCreate(BaseModel):
    email: EmailStr
    password: str
    full_name: str
    role: UserRole
    # Дополнительные роли поверх основной (Round 9) — например, администратору
    # компании можно дать ещё и «руководитель организации», чтобы он тоже мог
    # ставить задачи. Роль superadmin здесь недопустима (проверяется на бэкенде).
    extra_roles: list[UserRole] = []
    department_id: int | None = None
    # Альтернатива department_id: название отдела текстом. Если отдел с таким
    # именем (без учёта регистра) уже есть в компании — пользователь добавляется
    # туда; если нет — отдел создаётся автоматически.
    department_name: str | None = None
    position: str | None = None
    photo: str | None = None


class UserUpdate(BaseModel):
    """Частичное обновление сотрудника администратором компании: изменить
    ФИО/фото/должность/подразделение/роль(и)/email, или деактивировать доступ
    (is_active). Отправляются только те поля, которые нужно поменять."""

    full_name: str | None = None
    email: EmailStr | None = None
    position: str | None = None
    photo: str | None = None
    department_id: int | None = None
    role: UserRole | None = None
    # Если передано — полностью заменяет набор дополнительных ролей (Round 9).
    extra_roles: list[UserRole] | None = None
    is_active: bool | None = None
