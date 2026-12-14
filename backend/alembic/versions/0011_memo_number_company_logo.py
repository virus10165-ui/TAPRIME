"""memo number (per-company), company logo (Round 10, часть 2, доп. правка, 2026-09-18)

Revision ID: 0011
Revises: 0010
"""

from alembic import op
import sqlalchemy as sa

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("companies", sa.Column("logo", sa.Text(), nullable=True))

    # Сначала nullable — у уже существующих записок номера ещё нет, дозаполняем
    # ниже, а потом уже закрываем NOT NULL.
    op.add_column("memos", sa.Column("number", sa.Integer(), nullable=True))

    op.execute(
        """
        UPDATE memos
        SET number = sub.rn
        FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY company_id ORDER BY id) AS rn
            FROM memos
        ) AS sub
        WHERE memos.id = sub.id
        """
    )

    op.alter_column("memos", "number", nullable=False)
    op.create_unique_constraint("uq_memos_company_number", "memos", ["company_id", "number"])


def downgrade() -> None:
    op.drop_constraint("uq_memos_company_number", "memos", type_="unique")
    op.drop_column("memos", "number")
    op.drop_column("companies", "logo")
