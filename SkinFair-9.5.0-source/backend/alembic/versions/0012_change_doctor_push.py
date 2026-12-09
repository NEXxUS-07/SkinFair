"""lesion change check, doctor assignment and annotations, push-notification devices

Revision ID: 0012
Revises: 0011
"""
import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("predictions") as b:
        b.add_column(sa.Column("change_check", sa.JSON(), nullable=True))
        b.add_column(sa.Column("annotations", sa.JSON(), nullable=True))
        b.add_column(sa.Column("assigned_to", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=True))
        b.create_index("ix_predictions_assigned_to", ["assigned_to"])
        b.create_foreign_key("fk_predictions_assigned_to", "users", ["assigned_to"], ["id"], ondelete="SET NULL")
    op.create_table(
        "push_devices",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("token", sa.String(400), nullable=False, unique=True),
        sa.Column("platform", sa.String(20), nullable=False, server_default="android"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("push_devices")
    with op.batch_alter_table("predictions") as b:
        b.drop_constraint("fk_predictions_assigned_to", type_="foreignkey")
        b.drop_index("ix_predictions_assigned_to")
        for c in ("assigned_at", "assigned_to", "annotations", "change_check"):
            b.drop_column(c)
