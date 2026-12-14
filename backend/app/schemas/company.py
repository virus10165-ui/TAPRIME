from datetime import date

from pydantic import BaseModel, ConfigDict, EmailStr, field_validator


def _validate_bin(value: str | None) -> str | None:
    if value is None or value == "":
        return None
    if not (value.isdigit() and len(value) == 12):
        raise ValueError("БИН должен состоять ровно из 12 цифр")
    return value


class CompanyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    is_active: bool
    bin: str | None = None
    license_expires_at: date | None = None


class CompanyCreate(BaseModel):
    """Создание новой компании-тенанта суперадмином платформы вместе с первым
    администратором компании (ручной онбординг — см. концепцию)."""

    name: str
    bin: str | None = None
    license_expires_at: date | None = None
    admin_email: EmailStr
    admin_password: str
    admin_full_name: str

    @field_validator("bin")
    @classmethod
    def validate_bin(cls, value: str | None) -> str | None:
        return _validate_bin(value)


class CompanyUpdate(BaseModel):
    """Частичное обновление компании суперадмином платформы: переименовать,
    поменять БИН, включить/отключить доступ или изменить дату окончания
    лицензии. Отправляются только те поля, которые нужно поменять (остальные
    не трогаются) — см. exclude_unset в роуте."""

    name: str | None = None
    bin: str | None = None
    is_active: bool | None = None
    license_expires_at: date | None = None

    @field_validator("bin")
    @classmethod
    def validate_bin(cls, value: str | None) -> str | None:
        return _validate_bin(value)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("Название компании не может быть пустым")
        return value


class CompanyAboutOut(BaseModel):
    """Ответ GET /company/about (Round 10, часть 2, доп. правка, 2026-09-18):
    помимо текста страницы «О компании» отдаём заодно название и логотип
    компании — это единственный эндпоинт, который вызывают ВСЕ сотрудники
    компании при каждой загрузке приложения (см. loadShell на фронтенде),
    поэтому удобнее довезти сюда же, чем заводить отдельный запрос. Логотип
    нужен, в частности, для печатной формы согласованных записок."""

    content: str | None
    name: str
    logo: str | None = None


class CompanyAboutUpdate(BaseModel):
    content: str


class CompanyLogoUpdate(BaseModel):
    """PUT /company/logo (только администратор компании) — логотип как
    data:-URI, тем же способом, что и фото пользователя (User.photo):
    отдельного файлового хранилища в проекте нет. None — убрать логотип."""

    logo: str | None = None
