from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base_class import Base


class Company(Base):
    """Компания-тенант. Каждая запись — отдельный клиент TAPRIME."""

    __tablename__ = "companies"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # БИН — бизнес-идентификационный номер компании (РК), ровно 12 цифр.
    # Необязателен на случай, если суперадмин заводит компанию быстро и уточнит
    # позже; если указан — должен быть уникален среди компаний.
    bin: Mapped[str | None] = mapped_column(String(12), unique=True, nullable=True)

    # Дата окончания лицензии. NULL = лицензия бессрочная (не блокируем доступ).
    # Если указана и текущая дата её превысила — все пользователи компании
    # (кроме суперадмина платформы, у него company_id = None) теряют доступ:
    # проверка в app/api/deps.py::get_current_user и в /auth/login.
    license_expires_at: Mapped[date | None] = mapped_column(Date, nullable=True)

    # HTML со страницы «О компании» (свободный текст + вставленные картинки как
    # data:-URI прямо внутри разметки — отдельного хранилища файлов пока нет).
    # Редактирует администратор компании, видят все сотрудники этой компании.
    about_content: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Логотип компании (Round 10, часть 2, доп. правка, 2026-09-18) — как и
    # about_content/User.photo, хранится прямо как data:-URI (base64), без
    # отдельного файлового хранилища. Используется в шапке печатной формы
    # согласованных записок вместо статичного логотипа TA PRIME.
    logo: Mapped[str | None] = mapped_column(Text, nullable=True)

    users: Mapped[list["User"]] = relationship(back_populates="company", cascade="all, delete-orphan")
    departments: Mapped[list["Department"]] = relationship(back_populates="company", cascade="all, delete-orphan")
