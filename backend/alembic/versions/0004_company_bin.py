"""add companies.bin — БИН компании

Revision ID: 0004
Revises: 0003
Create Date: 2026-09-02

"""
from alembic import op
import sqlalchemy as sa

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("companies", sa.Column("bin", sa.String(length=12), nullable=True))
    op.create_unique_constraint("uq_companies_bin", "companies", ["bin"])


def downgrade() -> None:
    op.drop_constraint("uq_companies_bin", "companies", type_="unique")
    op.drop_column("companies", "bin")
