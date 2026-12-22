"""Wound and burn checks (9.8): photo, outline area and type of a named wound, for the healing chart.

Revision ID: 0024
Revises: 0023
"""
import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "wound_checks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("wound_name", sa.String(80), nullable=False),
        sa.Column("image_path", sa.String(500), nullable=False),
        sa.Column("wound_type", sa.String(60), nullable=True),
        sa.Column("area_cm2", sa.Float(), nullable=True),
        sa.Column("area_fraction", sa.Float(), nullable=True),
        sa.Column("result", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_wound_checks_user_id", "wound_checks", ["user_id"])
    op.create_index("ix_wound_checks_wound_name", "wound_checks", ["wound_name"])
    op.create_index("ix_wound_checks_created_at", "wound_checks", ["created_at"])


def downgrade() -> None:
    op.drop_table("wound_checks")
