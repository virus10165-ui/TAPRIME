"""add users.position, users.photo — структура компании

Revision ID: 0006
Revises: 0005
"""

from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("position", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("photo", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "photo")
    op.drop_column("users", "position")
