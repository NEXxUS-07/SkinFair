"""10.0: face scans, product checks, 3D scans, payments and plans.

Revision ID: 0028
Revises: 0027
"""
import sqlalchemy as sa
from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None

TS = lambda n, null=False: sa.Column(n, sa.DateTime(timezone=True), nullable=null)  # noqa: E731
UID = lambda: sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)  # noqa: E731


def upgrade() -> None:
    op.create_table("face_scans", sa.Column("id", sa.Uuid(), primary_key=True), UID(),
                    sa.Column("image_path", sa.String(200)), sa.Column("overall", sa.Integer(), nullable=False),
                    sa.Column("result", sa.JSON(), nullable=False), TS("created_at"))
    op.create_table("product_checks", sa.Column("id", sa.Uuid(), primary_key=True), UID(),
                    sa.Column("product_name", sa.String(120)), sa.Column("verdict", sa.String(10), nullable=False),
                    sa.Column("result", sa.JSON(), nullable=False), TS("created_at"))
    op.create_table("scans_3d", sa.Column("id", sa.Uuid(), primary_key=True), UID(),
                    sa.Column("image_path", sa.String(200)), sa.Column("label", sa.String(80)),
                    sa.Column("result", sa.JSON(), nullable=False), TS("created_at"))
    op.create_table("payment_orders", sa.Column("id", sa.Uuid(), primary_key=True), UID(),
                    sa.Column("purpose", sa.String(12), nullable=False), sa.Column("ref", sa.String(64)),
                    sa.Column("description", sa.String(160), nullable=False), sa.Column("amount_minor", sa.Integer(), nullable=False),
                    sa.Column("currency", sa.String(3), nullable=False), sa.Column("gateway", sa.String(10), nullable=False),
                    sa.Column("gateway_order_id", sa.String(120)), sa.Column("gateway_payment_id", sa.String(120)),
                    sa.Column("checkout_url", sa.String(500)), sa.Column("status", sa.String(10), nullable=False),
                    TS("created_at"), TS("paid_at", True))
    op.create_table("subscriptions", sa.Column("id", sa.Uuid(), primary_key=True), UID(),
                    sa.Column("plan", sa.String(32), nullable=False), sa.Column("order_id", sa.Uuid()),
                    TS("started_at"), TS("ends_at"))
    for t in ("face_scans", "product_checks", "scans_3d", "payment_orders", "subscriptions"):
        op.create_index(f"ix_{t}_user_id", t, ["user_id"])
    for t in ("face_scans", "product_checks", "scans_3d", "payment_orders"):
        op.create_index(f"ix_{t}_created_at", t, ["created_at"])
    op.create_index("ix_payment_orders_status", "payment_orders", ["status"])
    op.create_index("ix_payment_orders_gateway_order_id", "payment_orders", ["gateway_order_id"])
    op.create_index("ix_subscriptions_ends_at", "subscriptions", ["ends_at"])


def downgrade() -> None:
    for t in ("subscriptions", "payment_orders", "scans_3d", "product_checks", "face_scans"):
        op.drop_table(t)
