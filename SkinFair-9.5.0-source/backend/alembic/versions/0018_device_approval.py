"""New phones wait for an administrator's approval; a super admin can edit any message.

Revision ID: 0018
Revises: 0017
"""
import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("user_sessions") as b:
        b.add_column(sa.Column("approval", sa.String(10), nullable=True))
        b.add_column(sa.Column("pair_code", sa.String(12), nullable=True))
    with op.batch_alter_table("known_devices") as b:
        b.add_column(sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True))
    with op.batch_alter_table("direct_messages") as b:   # a super admin can edit any message
        b.add_column(sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("direct_messages") as b:
        b.drop_column("edited_at")
    with op.batch_alter_table("known_devices") as b:
        b.drop_column("approved_at")
    with op.batch_alter_table("user_sessions") as b:
        b.drop_column("pair_code")
        b.drop_column("approval")
