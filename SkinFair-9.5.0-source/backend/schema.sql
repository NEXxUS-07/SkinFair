-- PostgreSQL schema (equivalent to alembic revision 0001). Alembic is the source of truth.
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) NOT NULL UNIQUE,
    full_name VARCHAR(120) NOT NULL,
    hashed_password VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'clinician',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login TIMESTAMPTZ
);

CREATE TABLE predictions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    image_path VARCHAR(500) NOT NULL,
    original_filename VARCHAR(255) NOT NULL,
    predicted_class VARCHAR(10) NOT NULL,
    confidence DOUBLE PRECISION NOT NULL,
    all_class_scores JSONB NOT NULL,
    gradcam_path VARCHAR(500),
    shap_path VARCHAR(500),
    top_regions JSONB,
    processing_time_ms INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_session_id VARCHAR(100),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    saved BOOLEAN NOT NULL DEFAULT FALSE,
    notes TEXT,
    model_version VARCHAR(50),
    patient_ref VARCHAR(64),
    patient_age INTEGER,
    patient_sex VARCHAR(10),
    lesion_site VARCHAR(40),
    quality_score DOUBLE PRECISION
);
CREATE INDEX ix_predictions_patient_ref ON predictions (patient_ref);
CREATE INDEX ix_predictions_created_at ON predictions (created_at);
CREATE INDEX ix_predictions_predicted_class ON predictions (predicted_class);
CREATE INDEX ix_predictions_user_id ON predictions (user_id);

CREATE TABLE synthetic_images (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    class_label VARCHAR(10) NOT NULL,
    image_path VARCHAR(500) NOT NULL,
    fid_score DOUBLE PRECISION,
    generation_model_version VARCHAR(50) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_used_in_training BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX ix_synthetic_images_created_at ON synthetic_images (created_at);
CREATE INDEX ix_synthetic_images_class_label ON synthetic_images (class_label);

CREATE TABLE model_metrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_version VARCHAR(50) NOT NULL,
    dataset_type VARCHAR(20) NOT NULL,          -- 'baseline' | 'balanced'
    class_name VARCHAR(10) NOT NULL,
    accuracy DOUBLE PRECISION NOT NULL,
    precision DOUBLE PRECISION NOT NULL,
    recall DOUBLE PRECISION NOT NULL,
    f1_score DOUBLE PRECISION NOT NULL,
    auc_roc DOUBLE PRECISION,
    demographic_parity_diff DOUBLE PRECISION,
    evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE fairness_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_type VARCHAR(30) NOT NULL,           -- 'before_balancing' | 'after_balancing'
    class_distribution JSONB NOT NULL,
    imbalance_ratio DOUBLE PRECISION NOT NULL,
    demographic_parity_score DOUBLE PRECISION NOT NULL,
    generated_count_per_class JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
