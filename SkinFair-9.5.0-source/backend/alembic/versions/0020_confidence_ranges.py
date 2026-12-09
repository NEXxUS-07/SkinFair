"""Probability ranges of an analysis ("60-75 % likely"): per top condition, the spread between the AI's models.

Revision ID: 0020
Revises: 0019
"""
import sqlalchemy as sa
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("predictions") as b:
        b.add_column(sa.Column("confidence_ranges", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("predictions") as b:
        b.drop_column("confidence_ranges")
