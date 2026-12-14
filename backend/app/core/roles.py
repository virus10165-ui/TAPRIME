"""Хелперы мультиролевой системы (Round 9, 2026-09-07).

У пользователя теперь может быть несколько ролей — основная (User.role) плюс
произвольное число дополнительных (User.extra_role_links, см.
app/models/user_role.py). Везде, где раньше проверялось `user.role == X` или
`user.role in (X, Y)`, теперь нужно использовать has_role / has_any_role —
они проверяют весь набор ролей пользователя (User.roles), а не только
основную. Это даёт возможность, например, назначить администратору компании
дополнительную роль «руководитель организации», чтобы он тоже мог ставить
задачи, сохранив при этом полный обзор всех задач компании как admin."""

from collections.abc import Iterable

from app.models.enums import UserRole
from app.models.user import User


def role_set(user: User) -> set[UserRole]:
    return set(user.roles)


def has_role(user: User, role: UserRole) -> bool:
    return role in role_set(user)


def has_any_role(user: User, roles: Iterable[UserRole]) -> bool:
    return bool(role_set(user) & set(roles))
