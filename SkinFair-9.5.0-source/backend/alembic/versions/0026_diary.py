"""Skin diary (9.11): symptoms and treatments per day.

Revision ID: 0026
Revises: 0025
"""
import sqlalchemy as sa
from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "diary_entries",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("day", sa.DateTime(timezone=True), nullable=False),
        sa.Column("itch", sa.Integer(), nullable=False),
        sa.Column("pain", sa.Integer(), nullable=False),
        sa.Column("symptoms", sa.JSON(), nullable=False),
        sa.Column("treatments", sa.String(300), nullable=True),
        sa.Column("note", sa.String(1000), nullable=True),
        sa.Column("pin_id", sa.Uuid(), sa.ForeignKey("mole_pins.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_diary_entries_owner_id", "diary_entries", ["owner_id"])
    op.create_index("ix_diary_entries_day", "diary_entries", ["day"])
    op.create_index("ix_diary_entries_created_at", "diary_entries", ["created_at"])


def downgrade() -> None:
    op.drop_table("diary_entries")
