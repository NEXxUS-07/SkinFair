"""3D body map mole pins (9.10): a mole pinned on the 3D body with its own analyses over time.

Revision ID: 0025
Revises: 0024
"""
import sqlalchemy as sa
from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mole_pins",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("patient_ref", sa.String(64), nullable=True),
        sa.Column("label", sa.String(80), nullable=False),
        sa.Column("site", sa.String(40), nullable=True),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("z", sa.Float(), nullable=False),
        sa.Column("note", sa.String(500), nullable=True),
        sa.Column("prediction_ids", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_mole_pins_owner_id", "mole_pins", ["owner_id"])
    op.create_index("ix_mole_pins_patient_ref", "mole_pins", ["patient_ref"])
    op.create_index("ix_mole_pins_created_at", "mole_pins", ["created_at"])


def downgrade() -> None:
    op.drop_table("mole_pins")
