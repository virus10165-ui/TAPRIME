"""memo attachments, date field type, per-chain deadline split, approaching-deadline notice (Round 10, часть 2, доп. правка, 2026-09-18)

Revision ID: 0010
Revises: 0009
"""

from alembic import op
import sqlalchemy as sa

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "memo_templates", sa.Column("allow_attachment", sa.Boolean(), nullable=False, server_default=sa.false())
    )

    op.add_column("memos", sa.Column("attachment_original_name", sa.String(length=255), nullable=True))
    op.add_column("memos", sa.Column("attachment_stored_name", sa.String(length=255), nullable=True))

    op.add_column(
        "memo_approval_steps", sa.Column("approaching_notified_at", sa.DateTime(timezone=True), nullable=True)
    )

    # Новые значения существующих enum-типов — как и в 0008, ALTER TYPE ...
    # ADD VALUE только объявляет значение в этой транзакции, реальные INSERT
    # с ним происходят позже, в обычных запросах приложения.
    op.execute("ALTER TYPE memofieldtype ADD VALUE IF NOT EXISTS 'date'")
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'approval_deadline_soon'")


def downgrade() -> None:
    op.drop_column("memo_approval_steps", "approaching_notified_at")
    op.drop_column("memos", "attachment_stored_name")
    op.drop_column("memos", "attachment_original_name")
    op.drop_column("memo_templates", "allow_attachment")
    # Значения memofieldtype/notificationtype, добавленные в upgrade(), не
    # убираем — Postgres не поддерживает ALTER TYPE ... DROP VALUE (как и во
    # всех остальных миграциях проекта).
