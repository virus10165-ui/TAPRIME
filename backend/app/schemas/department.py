from pydantic import BaseModel, ConfigDict


class DepartmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    company_id: int
    name: str
    parent_id: int | None
    head_user_id: int | None
    icon: str | None


class DepartmentCreate(BaseModel):
    name: str
    parent_id: int | None = None
    head_user_id: int | None = None
    icon: str | None = None


class DepartmentUpdate(BaseModel):
    """Частичное обновление подразделения: переименовать и/или поменять
    родительский отдел (кому подчиняется). parent_id: null — сделать
    отделом верхнего уровня (ни к кому не подчиняется)."""

    name: str | None = None
    parent_id: int | None = None
    head_user_id: int | None = None
    icon: str | None = None
