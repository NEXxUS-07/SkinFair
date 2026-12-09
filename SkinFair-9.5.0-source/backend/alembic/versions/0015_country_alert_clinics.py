"""countries a user signs in from (new-country alert) and clinics (several clinics on one server)

Revision ID: 0015
Revises: 0014
"""
import uuid
from datetime import datetime, timezone

import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "clinics",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("known_countries", sa.JSON(), nullable=True))
        b.add_column(sa.Column("clinic_id", sa.Uuid(), nullable=True))
        b.create_index("ix_users_clinic_id", ["clinic_id"])
        b.create_foreign_key("fk_users_clinic", "clinics", ["clinic_id"], ["id"], ondelete="SET NULL")
    # every existing account joins one "Main clinic", so nothing changes for a single-clinic installation
    main = uuid.uuid4()
    op.bulk_insert(sa.table("clinics", sa.column("id", sa.Uuid()), sa.column("name", sa.String()),
                            sa.column("created_at", sa.DateTime(timezone=True))),
                   [{"id": main, "name": "Main clinic", "created_at": datetime.now(timezone.utc)}])
    op.execute(sa.text("UPDATE users SET clinic_id = :c").bindparams(sa.bindparam("c", main, type_=sa.Uuid())))


def downgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.drop_constraint("fk_users_clinic", type_="foreignkey")
        b.drop_index("ix_users_clinic_id")
        b.drop_column("clinic_id")
        b.drop_column("known_countries")
    op.drop_table("clinics")
