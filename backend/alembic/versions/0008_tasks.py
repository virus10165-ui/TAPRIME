"""tasks module: tasks, task_attachments, notifications.task_id, new notification types (Phase 2)

Revision ID: 0008
Revises: 0007
"""

from alembic import op
import sqlalchemy as sa

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None

task_status_enum = sa.Enum("new", "done", name="taskstatus")


def upgrade() -> None:
    # task_status_enum создастся автоматически вместе с таблицей tasks ниже —
    # отдельный явный .create() не нужен (см. тот же комментарий в 0001/0002).
    op.create_table(
        "tasks",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("creator_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("assignee_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("status", task_status_enum, nullable=False, server_default="new"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("deadline_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("done_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_overdue", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("overdue_notified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_tasks_company_id", "tasks", ["company_id"])
    op.create_index("ix_tasks_creator_id", "tasks", ["creator_id"])
    op.create_index("ix_tasks_assignee_id", "tasks", ["assignee_id"])

    op.create_table(
        "task_attachments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("task_id", sa.Integer(), sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("original_name", sa.String(length=255), nullable=False),
        sa.Column("stored_name", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=255), nullable=True),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_task_attachments_task_id", "task_attachments", ["task_id"])
    op.create_unique_constraint("uq_task_attachments_stored_name", "task_attachments", ["stored_name"])

    op.add_column("notifications", sa.Column("task_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        "fk_notifications_task_id", "notifications", "tasks", ["task_id"], ["id"], ondelete="CASCADE"
    )

    # Новые значения существующего enum notificationtype. ALTER TYPE ... ADD
    # VALUE нельзя использовать в той же транзакции, где значение уже
    # применяется в DML — здесь мы его только объявляем, реальные INSERT с
    # этими значениями происходят позже, в обычных запросах приложения.
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'task_assigned'")
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'task_overdue'")
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'task_done'")


def downgrade() -> None:
    op.drop_constraint("fk_notifications_task_id", "notifications", type_="foreignkey")
    op.drop_column("notifications", "task_id")

    op.drop_index("ix_task_attachments_task_id", table_name="task_attachments")
    op.drop_table("task_attachments")

    op.drop_index("ix_tasks_assignee_id", table_name="tasks")
    op.drop_index("ix_tasks_creator_id", table_name="tasks")
    op.drop_index("ix_tasks_company_id", table_name="tasks")
    op.drop_table("tasks")
    task_status_enum.drop(op.get_bind(), checkfirst=True)
    # Значения notificationtype, добавленные в upgrade(), не убираем —
    # Postgres не поддерживает ALTER TYPE ... DROP VALUE, downgrade по этой
    # части осознанно неполный (как и во всех остальных миграциях проекта).
