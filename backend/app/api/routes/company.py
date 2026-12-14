from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_tenant_user, require_roles
from app.db.session import get_db
from app.models.company import Company
from app.models.enums import UserRole
from app.models.user import User
from app.schemas.company import CompanyAboutOut, CompanyAboutUpdate, CompanyLogoUpdate

router = APIRouter(prefix="/company", tags=["company"])

_require_company_admin = require_roles(UserRole.COMPANY_ADMIN)


@router.get("/about", response_model=CompanyAboutOut)
def get_about(
    current_user: User = Depends(get_current_tenant_user),
    db: Session = Depends(get_db),
) -> CompanyAboutOut:
    """Страницу «О компании» видят все сотрудники компании — просто приветствие
    и описание, которое заполнил администратор компании. Заодно отдаём name
    и logo компании (Round 10, часть 2, доп. правка, 2026-09-18) — используются
    в шапке печатной формы согласованных записок, см. concept.md."""
    company = db.get(Company, current_user.company_id)
    return CompanyAboutOut(content=company.about_content, name=company.name, logo=company.logo)


@router.put("/about", response_model=CompanyAboutOut)
def update_about(
    payload: CompanyAboutUpdate,
    current_user: User = Depends(_require_company_admin),
    db: Session = Depends(get_db),
) -> CompanyAboutOut:
    """Редактировать может только администратор компании. Контент — сырой HTML
    из редактируемой области на фронтенде (свободный текст + картинки как
    data:-URI прямо внутри разметки)."""
    company = db.get(Company, current_user.company_id)
    company.about_content = payload.content
    db.commit()
    db.refresh(company)
    return CompanyAboutOut(content=company.about_content, name=company.name, logo=company.logo)


@router.put("/logo", response_model=CompanyAboutOut)
def update_logo(
    payload: CompanyLogoUpdate,
    current_user: User = Depends(_require_company_admin),
    db: Session = Depends(get_db),
) -> CompanyAboutOut:
    """Загрузка/удаление логотипа компании (Round 10, часть 2, доп. правка,
    2026-09-18) — только администратор компании. Название компании отдельно
    не меняется отсюда — это по-прежнему делает суперадмин платформы через
    /platform/companies/{id}, как и раньше."""
    company = db.get(Company, current_user.company_id)
    company.logo = payload.logo
    db.commit()
    db.refresh(company)
    return CompanyAboutOut(content=company.about_content, name=company.name, logo=company.logo)
