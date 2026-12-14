from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import ensure_company_access, get_current_user
from app.core.security import create_access_token, generate_temporary_password, hash_password, verify_password
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import ForgotPasswordRequest, ForgotPasswordResponse, LoginRequest, TokenResponse
from app.schemas.user import UserOut

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    user = db.query(User).filter(User.email == payload.email).first()
    if user is None or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Неверный email или пароль")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Пользователь заблокирован")
    if user.company_id is not None:
        ensure_company_access(user.company)

    # TODO (Phase 4): если is_2fa_enabled — здесь должна включаться проверка SMS-кода
    # перед выдачей полноценного access_token.

    token = create_access_token(
        subject=str(user.id),
        extra_claims={"company_id": user.company_id, "role": user.role.value},
    )
    return TokenResponse(access_token=token)


@router.get("/me", response_model=UserOut)
def read_me(current_user: User = Depends(get_current_user)) -> User:
    return current_user


@router.post("/forgot-password", response_model=ForgotPasswordResponse)
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)) -> ForgotPasswordResponse:
    """Генерирует новый пароль взамен старого. Пока не подключён email-провайдер —
    новый пароль возвращается прямо в ответе (см. note в ForgotPasswordResponse).
    Когда подключим отправку писем, эндпоинт нужно поменять: убрать new_password
    из ответа, отправлять письмо и всегда отвечать одинаково независимо от того,
    найден ли email — иначе через код ответа можно перебором узнавать, какие
    email вообще зарегистрированы в системе."""
    user = db.query(User).filter(User.email == payload.email).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Пользователь с таким email не найден")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Пользователь заблокирован")

    new_password = generate_temporary_password()
    user.hashed_password = hash_password(new_password)
    db.commit()

    return ForgotPasswordResponse(email=user.email, new_password=new_password)
