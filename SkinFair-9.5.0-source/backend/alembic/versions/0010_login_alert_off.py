"""new-sign-in e-mails off by default (users can turn them back on in Settings -> Security)

Revision ID: 0010
Revises: 0009
"""
import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("UPDATE users SET notify_login_alerts = " + ("false" if op.get_bind().dialect.name == "postgresql" else "0"))
    with op.batch_alter_table("users") as b:
        b.alter_column("notify_login_alerts", existing_type=sa.Boolean(), server_default=sa.false())


def downgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.alter_column("notify_login_alerts", existing_type=sa.Boolean(), server_default=sa.true())
