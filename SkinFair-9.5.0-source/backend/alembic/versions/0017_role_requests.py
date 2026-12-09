"""Clinician / researcher accounts are requested at sign-up and approved by a super admin.

Revision ID: 0017
Revises: 0016
"""
import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("requested_role", sa.String(20), nullable=True))
        b.add_column(sa.Column("role_requested_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.drop_column("role_requested_at")
        b.drop_column("requested_role")
