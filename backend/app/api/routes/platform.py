from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import require_roles
from app.core.security import hash_password
from app.db.session import get_db
from app.models.company import Company
from app.models.enums import UserRole
from app.models.user import User
from app.schemas.company import CompanyCreate, CompanyOut, CompanyUpdate

router = APIRouter(prefix="/platform", tags=["platform"])

_require_superadmin = require_roles(UserRole.SUPERADMIN)


@router.post("/companies", response_model=CompanyOut, status_code=status.HTTP_201_CREATED)
def create_company(
    payload: CompanyCreate,
    db: Session = Depends(get_db),
    _: User = Depends(_require_superadmin),
) -> Company:
    """Ручной онбординг новой компании-клиента: суперадмин платформы создаёт
    компанию и первого администратора компании одним запросом."""
    existing = db.query(User).filter(User.email == payload.admin_email).first()
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Email уже используется")

    if payload.bin is not None:
        existing_bin = db.query(Company).filter(Company.bin == payload.bin).first()
        if existing_bin is not None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Компания с таким БИН уже существует")

    company = Company(name=payload.name, bin=payload.bin, license_expires_at=payload.license_expires_at)
    db.add(company)
    db.flush()  # получить company.id до создания пользователя

    admin_user = User(
        company_id=company.id,
        email=payload.admin_email,
        hashed_password=hash_password(payload.admin_password),
        full_name=payload.admin_full_name,
        role=UserRole.COMPANY_ADMIN,
    )
    db.add(admin_user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Компания с таким БИН уже существует")
    db.refresh(company)
    return company


@router.get("/companies", response_model=list[CompanyOut])
def list_companies(db: Session = Depends(get_db), _: User = Depends(_require_superadmin)) -> list[Company]:
    return db.query(Company).order_by(Company.id).all()


@router.patch("/companies/{company_id}", response_model=CompanyOut)
def update_company(
    company_id: int,
    payload: CompanyUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(_require_superadmin),
) -> Company:
    """Частичное изменение компании: включить/отключить доступ (например, пока
    затягивается оплата) или поменять дату окончания лицензии."""
    company = db.get(Company, company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Компания не найдена")

    data = payload.model_dump(exclude_unset=True)

    if "bin" in data and data["bin"] is not None:
        existing_bin = (
            db.query(Company).filter(Company.bin == data["bin"], Company.id != company_id).first()
        )
        if existing_bin is not None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Компания с таким БИН уже существует")

    for field, value in data.items():
        setattr(company, field, value)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Компания с таким БИН уже существует")
    db.refresh(company)
    return company


@router.delete("/companies/{company_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_company(
    company_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(_require_superadmin),
) -> None:
    """Удаление компании-клиента суперадмином платформы. Пользователи и
    подразделения компании удаляются каскадно (ondelete=CASCADE на уровне БД)."""
    company = db.get(Company, company_id)
    if company is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Компания не найдена")
    db.delete(company)
    db.commit()
