from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_tenant_user, require_roles
from app.db.session import get_db
from app.models.department import Department
from app.models.enums import UserRole
from app.models.user import User
from app.schemas.department import DepartmentCreate, DepartmentOut, DepartmentUpdate

router = APIRouter(prefix="/departments", tags=["departments"])

_require_company_admin = require_roles(UserRole.COMPANY_ADMIN)


@router.get("", response_model=list[DepartmentOut])
def list_departments(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_tenant_user),
) -> list[Department]:
    # Тенант-изоляция: всегда фильтруем по company_id из токена, никогда — из query-параметров
    return db.query(Department).filter(Department.company_id == current_user.company_id).order_by(Department.id).all()


@router.post("", response_model=DepartmentOut, status_code=status.HTTP_201_CREATED)
def create_department(
    payload: DepartmentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_company_admin),
) -> Department:
    if payload.parent_id is not None:
        parent = db.get(Department, payload.parent_id)
        if parent is None or parent.company_id != current_user.company_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Родительский отдел не найден")

    department = Department(
        company_id=current_user.company_id,
        name=payload.name,
        parent_id=payload.parent_id,
        head_user_id=payload.head_user_id,
        icon=payload.icon,
    )
    db.add(department)
    db.commit()
    db.refresh(department)
    return department


def _would_create_cycle(db: Session, department_id: int, new_parent_id: int) -> bool:
    """Идём вверх по цепочке родителей от new_parent_id: если встретили
    сам department_id — значит new_parent_id является (или сам department_id)
    потомком редактируемого отдела, и назначение такого родителя создаст цикл."""
    if new_parent_id == department_id:
        return True
    current_id: int | None = new_parent_id
    visited: set[int] = set()
    while current_id is not None:
        if current_id == department_id:
            return True
        if current_id in visited:
            break
        visited.add(current_id)
        current = db.get(Department, current_id)
        current_id = current.parent_id if current is not None else None
    return False


@router.patch("/{department_id}", response_model=DepartmentOut)
def update_department(
    department_id: int,
    payload: DepartmentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_company_admin),
) -> Department:
    department = db.get(Department, department_id)
    if department is None or department.company_id != current_user.company_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Подразделение не найдено")

    data = payload.model_dump(exclude_unset=True)

    if "name" in data and not (data["name"] or "").strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Название подразделения не может быть пустым")

    if "parent_id" in data and data["parent_id"] is not None:
        parent = db.get(Department, data["parent_id"])
        if parent is None or parent.company_id != current_user.company_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Родительский отдел не найден")
        if _would_create_cycle(db, department_id, data["parent_id"]):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Нельзя подчинить отдел самому себе или своему подотделу",
            )

    for field, value in data.items():
        setattr(department, field, value)
    db.commit()
    db.refresh(department)
    return department


@router.delete("/{department_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_department(
    department_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(_require_company_admin),
) -> None:
    department = db.get(Department, department_id)
    if department is None or department.company_id != current_user.company_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Подразделение не найдено")
    # Сотрудники и дочерние отделы не удаляются вместе с отделом — FK настроены
    # на SET NULL (department_id у пользователей, parent_id у дочерних отделов)
    db.delete(department)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Не удалось удалить подразделение — возможно, оно на что-то ссылается. Попробуйте ещё раз или обратитесь к разработчику.",
        ) from None
