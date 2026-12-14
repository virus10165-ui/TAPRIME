from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base_class import Base
from app.db.enum_types import str_enum
from app.models.enums import UserRole


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)

    # NULL только для суперадмина платформы — он не принадлежит ни одной компании
    company_id: Mapped[int | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), nullable=True, index=True
    )
    department_id: Mapped[int | None] = mapped_column(
        ForeignKey("departments.id", ondelete="SET NULL"), nullable=True
    )

    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[UserRole] = mapped_column(str_enum(UserRole), nullable=False)

    phone_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    is_2fa_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    # Должность и фото — для структуры компании (орг. иерархии). Фото хранится
    # как data: URI (base64), отдельного файлового хранилища в проекте нет —
    # см. решение по "О компании" в concept.md.
    position: Mapped[str | None] = mapped_column(String(255), nullable=True)
    photo: Mapped[str | None] = mapped_column(Text, nullable=True)

    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    company: Mapped["Company | None"] = relationship(back_populates="users")

    # Мультиролевая система (Round 9, 2026-09-07): дополнительные роли поверх
    # основной (role) — см. app/models/user_role.py.
    extra_role_links: Mapped[list["UserExtraRole"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )

    @property
    def roles(self) -> list[UserRole]:
        """Полный набор ролей пользователя: основная (role) первой, затем
        дополнительные (extra_role_links) в порядке добавления, без дублей.
        Везде, где нужно проверить права доступа, использовать has_role/
        has_any_role из app/core/roles.py, а не сравнивать .role напрямую —
        так проверка учитывает и дополнительные роли."""
        result = [self.role]
        for link in self.extra_role_links:
            if link.role not in result:
                result.append(link.role)
        return result
