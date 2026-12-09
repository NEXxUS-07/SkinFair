"""Specialist consult links (teledermatology) and re-photo reminders per spot (mole map).

Revision ID: 0019
Revises: 0018
"""
import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("share_links") as b:
        b.add_column(sa.Column("purpose", sa.String(10), nullable=False, server_default="view"))
        b.add_column(sa.Column("specialist_name", sa.String(120), nullable=True))
        b.add_column(sa.Column("specialist_email", sa.String(255), nullable=True))
        b.add_column(sa.Column("question", sa.Text(), nullable=True))
        b.add_column(sa.Column("opinion", sa.JSON(), nullable=True))
        b.add_column(sa.Column("answered_at", sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        "spot_reminders",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("patient_ref", sa.String(64), nullable=False),
        sa.Column("site", sa.String(40), nullable=False),
        sa.Column("every_days", sa.Integer(), nullable=False),
        sa.Column("last_photo_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_notified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("owner_id", "patient_ref", "site", name="uq_spot_reminder"),
    )


def downgrade() -> None:
    op.drop_table("spot_reminders")
    with op.batch_alter_table("share_links") as b:
        for c in ("answered_at", "opinion", "question", "specialist_email", "specialist_name", "purpose"):
            b.drop_column(c)
