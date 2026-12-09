"""read-only impersonation sessions (super-admin console)

Revision ID: 0007
Revises: 0006
"""
import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("user_sessions") as b:
        b.add_column(sa.Column("impersonator_id", sa.Uuid(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("user_sessions") as b:
        b.drop_column("impersonator_id")
