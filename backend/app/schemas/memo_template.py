from pydantic import BaseModel, ConfigDict, Field

from app.models.enums import MemoFieldType


class MemoTemplateFieldCreate(BaseModel):
    label: str
    field_type: MemoFieldType
    max_length: int | None = None
    order_index: int = 0
    required: bool = True


class MemoTemplateFieldOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    label: str
    field_type: MemoFieldType
    max_length: int | None
    order_index: int
    required: bool


class MemoApprovalStepCreate(BaseModel):
    step_order: int
    approver_id: int
    deadline_hours: int = Field(gt=0)


class MemoApprovalStepOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    step_order: int
    approver_id: int
    deadline_hours: int


class MemoTemplateCreate(BaseModel):
    name: str
    allow_attachment: bool = False
    fields: list[MemoTemplateFieldCreate]
    approval_steps: list[MemoApprovalStepCreate]


class MemoTemplateUpdate(BaseModel):
    """Частичное обновление шаблона администратором компании (Round 10, часть 2).
    name/is_active/allow_attachment меняются независимо. Если переданы fields
    и/или approval_steps — старый набор полностью заменяется новым (как и при
    создании, порядок в списке задаёт order_index/step_order). Уже созданные
    по этому шаблону записки не затрагиваются: их values и MemoApprovalStep —
    снятые копии на момент подачи."""

    name: str | None = None
    is_active: bool | None = None
    allow_attachment: bool | None = None
    fields: list[MemoTemplateFieldCreate] | None = None
    approval_steps: list[MemoApprovalStepCreate] | None = None


class MemoTemplateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    company_id: int
    name: str
    is_active: bool
    allow_attachment: bool
    fields: list[MemoTemplateFieldOut]
    approval_steps: list[MemoApprovalStepOut]
