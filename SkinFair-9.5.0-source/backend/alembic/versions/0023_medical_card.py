"""Medical identity card fields on the profile: allergies and an emergency contact.

Revision ID: 0023
Revises: 0022
"""
import sqlalchemy as sa
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("allergies", sa.String(300), nullable=True))
        b.add_column(sa.Column("emergency_contact", sa.String(160), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.drop_column("emergency_contact")
        b.drop_column("allergies")
