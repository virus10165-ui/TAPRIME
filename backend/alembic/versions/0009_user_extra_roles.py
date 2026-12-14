"""multi-role users: user_extra_roles table (Round 9, 2026-09-07)

Revision ID: 0009
Revises: 0008
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None

# Тип userrole уже создан миграцией 0001 вместе с колонкой users.role —
# здесь мы его переиспользуем (create_type=False), а не создаём заново.
# Важно: используем именно postgresql.ENUM, а не общий sa.Enum — при
# создании таблицы generic sa.Enum(create_type=False) на Postgres всё
# равно пытается выполнить CREATE TYPE (флаг create_type не всегда
# доживает до адаптации к диалекту), из-за чего миграция падает с
# "type userrole already exists". postgresql.ENUM(create_type=False)
# этой проблемы не имеет.
user_role_enum = postgresql.ENUM(
    "superadmin", "company_admin", "org_head", "dept_head", "employee",
    name="userrole",
    create_type=False,
)


def upgrade() -> None:
    op.create_table(
        "user_extra_roles",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("role", user_role_enum, primary_key=True),
    )


def downgrade() -> None:
    op.drop_table("user_extra_roles")
