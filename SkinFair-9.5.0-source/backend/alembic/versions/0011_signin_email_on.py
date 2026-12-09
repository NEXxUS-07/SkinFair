"""short "signed in successfully" e-mail on every sign-in, on by default (it no longer contains a link)

Revision ID: 0011
Revises: 0010
"""
import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("UPDATE users SET notify_login_alerts = " + ("true" if op.get_bind().dialect.name == "postgresql" else "1"))
    with op.batch_alter_table("users") as b:
        b.alter_column("notify_login_alerts", existing_type=sa.Boolean(), server_default=sa.true())


def downgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.alter_column("notify_login_alerts", existing_type=sa.Boolean(), server_default=sa.false())
