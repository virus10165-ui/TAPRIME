from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_tenant_user, require_roles
from app.core.security import hash_password
from app.db.session import get_db
from app.models.department import Department
from app.models.enums import UserRole
from app.models.user import User
from app.models.user_role import UserExtraRole
from app.schemas.user import UserCreate, UserOut, UserUpdate

router = APIRouter(prefix="/users", tags=["users"])

_require_company_admin = require_roles(UserRole.COMPANY_ADMIN)


def _validated_extra_roles(extra_roles: list[UserRole], primary_role: UserRole) -> list[UserRole]:
    """Валидация дополнительных ролей (Round 9): нельзя назначить superadmin,
    основная роль не дублируется в дополнительных (она и так всегда входит в
    полный набор через User.roles), без повторов."""
    if UserRole.SUPERADMIN in extra_roles:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Роль суперадмина платформы нельзя назначить как дополнительную",
        )
    result: list[UserRole] = []
    for r in extra_roles:
        if r != primary_role and r not in result:
            result.append(r)
    return result


@router.get("", response_model=list[UserOut])
def list_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_tenant_user),
) -> list[User]:
    return db.query(User).filter(User.company_id == current_user.company_id).order_by(User.id).all()


def _resolve_department_id(db: Session, company_id: int, payload: UserCreate) -> int | None:
    """Если передан department_id — используем его как есть (проверив, что он
    принадлежит той же компании). Если передано только department_name —
    ищем отдел с таким именем без учёта регистра; если не найден — создаём
    новый отдел с этим именем."""
    if payload.department_id is not None:
        department = db.get(Department, payload.department_id)
        if department is None or department.company_id != company_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Подразделение не найдено")
        return department.id

    name = (payload.department_name or "").strip()
    if not name:
        return None

    department = (
        db.query(Department)
        .filter(Department.company_id == company_id, func.lower(Department.name) == name.lower())
        .first()
    )
    if department is not None:
        return department.id

    department = Department(company_id=company_id, name=name)
    db.add(department)
    db.flush()
    return department.id


@router.post("", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_company_admin),
) -> User:
    if payload.role == UserRole.SUPERADMIN:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Нельзя создать суперадмина платформы здесь")

    extra_roles = _validated_extra_roles(payload.extra_roles, payload.role)

    existing = db.query(User).filter(User.email == payload.email).first()
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email уже используется")

    department_id = _resolve_department_id(db, current_user.company_id, payload)

    user = User(
        company_id=current_user.company_id,
        email=payload.email,
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name,
        role=payload.role,
        department_id=department_id,
        position=payload.position,
        photo=payload.photo,
    )
    db.add(user)
    db.flush()  # получить user.id для дополнительных ролей
    for r in extra_roles:
        db.add(UserExtraRole(user_id=user.id, role=r))
    db.commit()
    db.refresh(user)
    return user


def _get_company_user(db: Session, company_id: int, user_id: int) -> User:
    user = db.get(User, user_id)
    if user is None or user.company_id != company_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Пользователь не найден")
    return user


@router.patch("/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    payload: UserUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_company_admin),
) -> User:
    user = _get_company_user(db, current_user.company_id, user_id)
    data = payload.model_dump(exclude_unset=True)

    # extra_roles обрабатывается отдельно ниже (не обычная колонка User).
    extra_roles_provided = "extra_roles" in data
    extra_roles_value = data.pop("extra_roles", None)

    if "role" in data and data["role"] == UserRole.SUPERADMIN:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Нельзя назначить роль суперадмина платформы")

    if "is_active" in data and data["is_active"] is False and user.id == current_user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Нельзя деактивировать самого себя")

    if "email" in data and data["email"] is not None:
        existing = db.query(User).filter(User.email == data["email"], User.id != user_id).first()
        if existing is not None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email уже используется")

    if "department_id" in data and data["department_id"] is not None:
        department = db.get(Department, data["department_id"])
        if department is None or department.company_id != current_user.company_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Подразделение не найдено")

    for field, value in data.items():
        setattr(user, field, value)

    if extra_roles_provided:
        primary_role = data.get("role", user.role)
        validated = _validated_extra_roles(extra_roles_value or [], primary_role)
        user.extra_role_links.clear()
        for r in validated:
            user.extra_role_links.append(UserExtraRole(role=r))

    db.commit()
    db.refresh(user)
    return user


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_company_admin),
) -> None:
    user = _get_company_user(db, current_user.company_id, user_id)
    if user.id == current_user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Нельзя удалить самого себя")
    db.delete(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Нельзя удалить пользователя: он указан согласующим в шаблоне или активной служебной записке. Сначала уберите его из цепочек согласования.",
        ) from None
