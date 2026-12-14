import hashlib
import secrets
import string
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
from jose import JWTError, jwt

from app.core.config import settings

# Хешируем пароли через bcrypt напрямую, без passlib: passlib не обновлялся с
# 2020 года и его внутренняя самопроверка (detect_wrap_bug) падает на новых
# версиях пакета bcrypt (4.x) с ошибкой "password cannot be longer than 72 bytes" —
# даже для паролей короче 72 байт, потому что ломается сама библиотека при
# инициализации, а не наша логика.


def _prehash(password: str) -> bytes:
    """bcrypt физически не принимает пароли длиннее 72 байт. Пропускаем пароль
    через SHA-256 и хешируем уже фиксированную 32-байтовую сумму — так работает
    с паролем любой длины и использует всю его энтропию, а не только первые
    72 байта исходного пароля."""
    return hashlib.sha256(password.encode("utf-8")).digest()


def hash_password(password: str) -> str:
    hashed = bcrypt.hashpw(_prehash(password), bcrypt.gensalt())
    return hashed.decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return bcrypt.checkpw(_prehash(plain_password), hashed_password.encode("utf-8"))


# Без букв/цифр, которые легко перепутать при ручном вводе (0/O, 1/l/I) — пароль
# после восстановления пользователь какое-то время вводит вручную с экрана/письма.
_PASSWORD_ALPHABET = "".join(c for c in string.ascii_letters + string.digits if c not in "0O1lI")


def generate_temporary_password(length: int = 12) -> str:
    """Используется в /auth/forgot-password: генерирует случайный пароль взамен
    старого. secrets, а не random — пароль должен быть криптографически стойким."""
    return "".join(secrets.choice(_PASSWORD_ALPHABET) for _ in range(length))


def create_access_token(subject: str, extra_claims: dict[str, Any] | None = None) -> str:
    """Создаёт JWT. В extra_claims кладём company_id и role — по ним проверяем
    доступ к данным конкретного тенанта на каждом запросе."""
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode: dict[str, Any] = {"sub": subject, "exp": expire}
    if extra_claims:
        to_encode.update(extra_claims)
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any] | None:
    try:
        return jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except JWTError:
        return None
