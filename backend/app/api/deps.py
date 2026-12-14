from datetime import date

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.roles import has_any_role
from app.core.security import decode_access_token
from app.db.session import get_db
from app.models.company import Company
from app.models.enums import UserRole
from app.models.user import User


def ensure_company_access(company: Company | None) -> None:
    """Общая проверка доступа компании-тенанта: вызывается и из /auth/login
    (чтобы сразу дать понятную ошибку), и из get_current_user (чтобы уже
    выданный токен переставал работать, как только компанию отключили или
    истекла лицензия — токен живёт 24 часа, ждать его естественного
    истечения нельзя). Для суперадмина платформы (company=None) не вызывается."""
    if company is None:
        return
    if not company.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Доступ компании отключён администратором платформы",
        )
    if company.license_expires_at is not None and date.today() > company.license_expires_at:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Срок действия лицензии компании истёк",
        )

# HTTPBearer, а не OAuth2PasswordBearer: наш /auth/login принимает обычный JSON
# {"email": ..., "password": ...} и отдаёт токен, а не OAuth2 password-flow с
# form-данными (username/password) — OAuth2PasswordBearer заставлял диалог
# "Authorize" в Swagger отправлять данные в неверном формате и падать.
security_scheme = HTTPBearer()


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security_scheme), db: Session = Depends(get_db)
) -> User:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Не удалось подтвердить учётные данные",
        headers={"WWW-Authenticate": "Bearer"},
    )
    payload = decode_access_token(credentials.credentials)
    if payload is None:
        raise credentials_exception
    user_id = payload.get("sub")
    if user_id is None:
        raise credentials_exception

    user = db.get(User, int(user_id))
    if user is None or not user.is_active:
        raise credentials_exception
    if user.company_id is not None:
        ensure_company_access(user.company)
    return user


def require_roles(*allowed_roles: UserRole):
    """Зависимость-фабрика: ограничивает эндпоинт списком ролей. С Round 9
    (мультиролевая система) проверяет весь набор ролей пользователя
    (основная + дополнительные), а не только основную — см. app/core/roles.py."""

    def checker(current_user: User = Depends(get_current_user)) -> User:
        if not has_any_role(current_user, allowed_roles):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Недостаточно прав для этого действия",
            )
        return current_user

    return checker


def get_current_tenant_user(current_user: User = Depends(get_current_user)) -> User:
    """Гарантирует, что пользователь принадлежит компании (не суперадмин платформы).
    Используется как база для всех эндпоинтов внутри тенанта — company_id берём
    из токена, а не из тела запроса, чтобы один тенант не мог достать данные другого."""
    if current_user.company_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Эндпоинт доступен только пользователям компании",
        )
    return current_user
