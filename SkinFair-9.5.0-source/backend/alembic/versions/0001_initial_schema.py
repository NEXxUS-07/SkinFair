"""initial schema: users, predictions, synthetic_images, model_metrics, fairness_reports

Revision ID: 0001
Revises:
Create Date: 2026-10-28
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

JSONB = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("email", sa.String(255), nullable=False),
        sa.Column("full_name", sa.String(120), nullable=False),
        sa.Column("hashed_password", sa.String(255), nullable=False),
        sa.Column("role", sa.String(20), nullable=False, server_default="clinician"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_login", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    op.create_table(
        "predictions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("image_path", sa.String(500), nullable=False),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("predicted_class", sa.String(10), nullable=False),
        sa.Column("confidence", sa.Float(), nullable=False),
        sa.Column("all_class_scores", JSONB, nullable=False),
        sa.Column("gradcam_path", sa.String(500), nullable=True),
        sa.Column("shap_path", sa.String(500), nullable=True),
        sa.Column("top_regions", JSONB, nullable=True),
        sa.Column("processing_time_ms", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("user_session_id", sa.String(100), nullable=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("saved", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("model_version", sa.String(50), nullable=True),
    )
    op.create_index("ix_predictions_created_at", "predictions", ["created_at"])
    op.create_index("ix_predictions_predicted_class", "predictions", ["predicted_class"])
    op.create_index("ix_predictions_user_id", "predictions", ["user_id"])

    op.create_table(
        "synthetic_images",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("class_label", sa.String(10), nullable=False),
        sa.Column("image_path", sa.String(500), nullable=False),
        sa.Column("fid_score", sa.Float(), nullable=True),
        sa.Column("generation_model_version", sa.String(50), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("is_used_in_training", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index("ix_synthetic_images_created_at", "synthetic_images", ["created_at"])
    op.create_index("ix_synthetic_images_class_label", "synthetic_images", ["class_label"])

    op.create_table(
        "model_metrics",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("model_version", sa.String(50), nullable=False),
        sa.Column("dataset_type", sa.String(20), nullable=False),
        sa.Column("class_name", sa.String(10), nullable=False),
        sa.Column("accuracy", sa.Float(), nullable=False),
        sa.Column("precision", sa.Float(), nullable=False),
        sa.Column("recall", sa.Float(), nullable=False),
        sa.Column("f1_score", sa.Float(), nullable=False),
        sa.Column("auc_roc", sa.Float(), nullable=True),
        sa.Column("demographic_parity_diff", sa.Float(), nullable=True),
        sa.Column("evaluated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )

    op.create_table(
        "fairness_reports",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("report_type", sa.String(30), nullable=False),
        sa.Column("class_distribution", JSONB, nullable=False),
        sa.Column("imbalance_ratio", sa.Float(), nullable=False),
        sa.Column("demographic_parity_score", sa.Float(), nullable=False),
        sa.Column("generated_count_per_class", JSONB, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    for t in ("fairness_reports", "model_metrics", "synthetic_images", "predictions", "users"):
        op.drop_table(t)
