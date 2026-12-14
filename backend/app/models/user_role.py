from sqlalchemy import ForeignKey
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base_class import Base
from app.db.enum_types import str_enum
from app.models.enums import UserRole


class UserExtraRole(Base):
    """Дополнительная роль пользователя (Round 9, мультиролевая система,
    2026-09-07).

    Основная роль пользователя по-прежнему хранится в User.role (обязательное
    поле, выбирается при создании пользователя) — она остаётся ролью «по
    умолчанию» для формы создания и текстовых меток. Эта таблица хранит
    ДОПОЛНИТЕЛЬНЫЕ роли поверх основной, чтобы один и тот же пользователь мог,
    например, быть администратором компании и одновременно руководителем
    организации — и получать доступ к функциям обеих ролей. Полный набор
    ролей пользователя = {user.role} объединить с доп. ролями из этой таблицы
    — см. User.roles и app/core/roles.py."""

    __tablename__ = "user_extra_roles"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    role: Mapped[UserRole] = mapped_column(str_enum(UserRole), primary_key=True)

    user: Mapped["User"] = relationship(back_populates="extra_role_links")
