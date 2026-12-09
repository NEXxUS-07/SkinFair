"""patient metadata + image quality on predictions

Revision ID: 0002
Revises: 0001
"""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("predictions") as b:
        b.add_column(sa.Column("patient_ref", sa.String(64), nullable=True))
        b.add_column(sa.Column("patient_age", sa.Integer(), nullable=True))
        b.add_column(sa.Column("patient_sex", sa.String(10), nullable=True))
        b.add_column(sa.Column("lesion_site", sa.String(40), nullable=True))
        b.add_column(sa.Column("quality_score", sa.Float(), nullable=True))
    op.create_index("ix_predictions_patient_ref", "predictions", ["patient_ref"])


def downgrade() -> None:
    op.drop_index("ix_predictions_patient_ref", "predictions")
    with op.batch_alter_table("predictions") as b:
        for c in ("quality_score", "lesion_site", "patient_sex", "patient_age", "patient_ref"):
            b.drop_column(c)
