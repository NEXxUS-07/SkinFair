"""skin type (Fitzpatrick I-VI) on each analysis, for the fairness check on reviewed cases

Revision ID: 0014
Revises: 0013
"""
import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("predictions") as b:
        b.add_column(sa.Column("skin_type", sa.Integer(), nullable=True))
        b.add_column(sa.Column("skin_type_source", sa.String(10), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("predictions") as b:
        b.drop_column("skin_type_source")
        b.drop_column("skin_type")
