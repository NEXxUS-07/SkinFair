"""ORM models (Prompt 3B) + users table for authentication."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.types import TypeDecorator
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from database import Base

JSONType = JSON().with_variant(JSONB(), "postgresql")


class UTCDateTime(TypeDecorator):
    """9.13: a date-time that always comes back with its time zone (UTC). SQLite drops the zone on read, so the
    API sent times like "2026-12-23T10:00:00" and phones read them as local time (wrong by the UTC offset)."""
    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Clinic(Base):
    """A clinic on a shared server: its staff and patients only see each other's cases."""
    __tablename__ = "clinics"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    hashed_password: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(20), default="clinician")  # super_admin | admin | clinician | researcher
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    last_login: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # account security
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    email_verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    failed_login_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    password_changed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    google_sub: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    # notification preferences (used by the e-mail service and the automation jobs)
    notify_login_alerts: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    notify_reminders: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    notify_digest: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    # two-factor authentication (TOTP). Secrets are encrypted with a key derived from SECRET_KEY.
    totp_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    totp_secret: Mapped[str | None] = mapped_column(String(255), nullable=True)
    totp_pending_secret: Mapped[str | None] = mapped_column(String(255), nullable=True)
    totp_last_step: Mapped[int | None] = mapped_column(Integer, nullable=True)  # replay protection
    recovery_codes: Mapped[list | None] = mapped_column(JSONType, nullable=True)  # SHA-256 hashes, single use
    email_2fa_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    avatar_path: Mapped[str | None] = mapped_column(String(200), nullable=True)
    known_countries: Mapped[list | None] = mapped_column(JSONType, nullable=True)   # sign-in countries (new-country alert)
    clinic_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("clinics.id", ondelete="SET NULL"), nullable=True, index=True)  # /static/avatars/<random>.jpg
    # a clinician / researcher account asked for at sign-up (or later): waits for a super admin, the user is a patient until then
    requested_role: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # medical identity card (patients fill these in on their profile; shown on the e-mails they send)
    allergies: Mapped[str | None] = mapped_column(String(300), nullable=True)
    emergency_contact: Mapped[str | None] = mapped_column(String(160), nullable=True)
    role_requested_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    predictions: Mapped[list[Prediction]] = relationship(back_populates="user", foreign_keys="Prediction.user_id")


class AuthToken(Base):
    """Single-use e-mail tokens (verify e-mail, reset password). Only a SHA-256 hash is stored."""
    __tablename__ = "auth_tokens"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    purpose: Mapped[str] = mapped_column(String(20))  # verify_email | reset_password
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class UserSession(Base):
    """A signed-in device. The refresh token is opaque and rotated on every use; only its hash is stored.
    Re-using an already-rotated token revokes the whole family (token-theft detection)."""
    __tablename__ = "user_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    refresh_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    previous_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(300), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    method: Mapped[str] = mapped_column(String(20), default="password")  # password | google | api
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    last_used_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # phone sign-ins wait for an administrator when "Approve new phones" is on: pending | rejected | None (= allowed)
    approval: Mapped[str | None] = mapped_column(String(10), nullable=True)
    pair_code: Mapped[str | None] = mapped_column(String(12), nullable=True)   # shown on the waiting phone; the admin types it
    impersonator_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)  # read-only "view as" session


class KnownDevice(Base):
    """Devices a user has signed in from; a sign-in from a new one triggers a login-alert e-mail."""
    __tablename__ = "known_devices"
    __table_args__ = (Index("ix_known_devices_user_device", "user_id", "device_hash", unique=True),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    device_hash: Mapped[str] = mapped_column(String(64))
    label: Mapped[str] = mapped_column(String(120))
    first_seen: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    last_seen: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    last_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)   # phone approved by an admin


class AutomationJob(Base):
    """A built-in scheduled job (follow-up reminders, digest, cleanup, backup, drift monitor)."""
    __tablename__ = "automation_jobs"

    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    interval_minutes: Mapped[int] = mapped_column(Integer)
    last_run_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    next_run_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    last_status: Mapped[str | None] = mapped_column(String(20), nullable=True)  # ok | error | skipped


class AutomationRun(Base):
    __tablename__ = "automation_runs"
    __table_args__ = (Index("ix_automation_runs_started", "started_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    job_key: Mapped[str] = mapped_column(String(40), index=True)
    trigger: Mapped[str] = mapped_column(String(20), default="schedule")  # schedule | manual
    started_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="running")  # running | ok | error
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    details: Mapped[dict | None] = mapped_column(JSONType, nullable=True)


class Reminder(Base):
    """Follow-up reminders sent by the automation engine (one per prediction, so it is never sent twice)."""
    __tablename__ = "reminders"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    prediction_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("predictions.id", ondelete="CASCADE"), unique=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    sent_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    kind: Mapped[str] = mapped_column(String(20), default="follow_up")


class Prediction(Base):
    __tablename__ = "predictions"
    __table_args__ = (
        Index("ix_predictions_created_at", "created_at"),
        Index("ix_predictions_predicted_class", "predicted_class"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    image_path: Mapped[str] = mapped_column(String(500))
    original_filename: Mapped[str] = mapped_column(String(255))
    predicted_class: Mapped[str] = mapped_column(String(10))
    confidence: Mapped[float] = mapped_column(Float)
    all_class_scores: Mapped[dict] = mapped_column(JSONType)
    gradcam_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    shap_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    top_regions: Mapped[list | None] = mapped_column(JSONType, nullable=True)
    processing_time_ms: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    user_session_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True,
                                                      index=True)
    saved: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    model_version: Mapped[str | None] = mapped_column(String(50), nullable=True)
    patient_ref: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    patient_age: Mapped[int | None] = mapped_column(Integer, nullable=True)
    patient_sex: Mapped[str | None] = mapped_column(String(10), nullable=True)
    lesion_site: Mapped[str | None] = mapped_column(String(40), nullable=True)
    quality_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    uncertainty: Mapped[dict | None] = mapped_column(JSONType, nullable=True)  # "not sure" assessment
    # doctor review: pending -> confirmed (agrees with the model) | corrected (another diagnosis) | inconclusive
    review_status: Mapped[str] = mapped_column(String(20), default="pending", server_default="pending", index=True)
    reviewed_class: Mapped[str | None] = mapped_column(String(20), nullable=True)
    review_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_source: Mapped[str | None] = mapped_column(String(20), nullable=True)  # clinical | dermoscopy | histopathology
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # automatic comparison with the previous photo of the same patient and body site (services/lesion_change.py)
    change_check: Mapped[dict | None] = mapped_column(JSONType, nullable=True)
    # doctor workflow: assigned reviewer and drawings on the photo [{"tool", "color", "points": [[x, y], ...], "text"}]
    annotations: Mapped[list | None] = mapped_column(JSONType, nullable=True)
    assigned_to: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    assigned_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # Fitzpatrick skin type 1-6: entered by the clinician, or estimated from the photo (services/skin_tone.py)
    skin_type: Mapped[int | None] = mapped_column(Integer, nullable=True)
    skin_type_source: Mapped[str | None] = mapped_column(String(10), nullable=True)   # entered | estimated
    confidence_ranges: Mapped[dict | None] = mapped_column(JSONType, nullable=True)   # {class: [low, high]}

    user: Mapped[User | None] = relationship(back_populates="predictions", foreign_keys=[user_id])


class SkinAnalysis(Base):
    """An everyday skin-photo analysis (24 conditions, pointer): saved like lesion analyses, so the care team can
    open it from their notification and it survives the phone restarting the app."""
    __tablename__ = "skin_analyses"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    image_path: Mapped[str] = mapped_column(String(500))
    top_condition: Mapped[str] = mapped_column(String(80))
    probability: Mapped[float] = mapped_column(Float)
    result: Mapped[dict] = mapped_column(JSONType)          # the whole result as shown (conditions, ranges, pointer)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)


class WoundCheck(Base):
    """9.8 wound and burn check: one photo of a named wound, its outline area and type, for the healing chart."""
    __tablename__ = "wound_checks"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    wound_name: Mapped[str] = mapped_column(String(80), index=True)
    image_path: Mapped[str] = mapped_column(String(500))
    wound_type: Mapped[str | None] = mapped_column(String(60), nullable=True)
    area_cm2: Mapped[float | None] = mapped_column(Float, nullable=True)       # when the photo had a scale
    area_fraction: Mapped[float | None] = mapped_column(Float, nullable=True)  # share of the photo otherwise
    result: Mapped[dict] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)


class MolePin(Base):
    """9.10 3D body map: one mole or spot pinned on the 3D body, with its own analyses over time."""
    __tablename__ = "mole_pins"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    patient_ref: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)   # staff: whose body
    label: Mapped[str] = mapped_column(String(80))
    site: Mapped[str | None] = mapped_column(String(40), nullable=True)
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    z: Mapped[float] = mapped_column(Float)
    note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    prediction_ids: Mapped[list] = mapped_column(JSONType, default=list)   # linked lesion analyses, oldest first
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)


class FaceScan(Base):
    """10.0 face skin analysis (selfie): cosmetic scores over time."""
    __tablename__ = "face_scans"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    image_path: Mapped[str | None] = mapped_column(String(200), nullable=True)
    overall: Mapped[int] = mapped_column(Integer, default=0)
    result: Mapped[dict] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)


class ProductCheck(Base):
    """10.0 product ingredient check (a cream's label)."""
    __tablename__ = "product_checks"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    product_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    verdict: Mapped[str] = mapped_column(String(10))
    result: Mapped[dict] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)


class Scan3D(Base):
    """10.0 3D skin scan of a spot (several photos from different angles)."""
    __tablename__ = "scans_3d"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    image_path: Mapped[str | None] = mapped_column(String(200), nullable=True)
    label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    result: Mapped[dict] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)


class PaymentOrder(Base):
    """10.0 payments: one checkout (a paid consultation or a plan). Amounts are set by the server, never the app;
    "paid" is only set after the server itself asked the payment gateway."""
    __tablename__ = "payment_orders"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    purpose: Mapped[str] = mapped_column(String(12))                 # consult | plan
    ref: Mapped[str | None] = mapped_column(String(64), nullable=True)   # appointment id or plan key
    description: Mapped[str] = mapped_column(String(160))
    amount_minor: Mapped[int] = mapped_column(Integer)                # paise / cents
    currency: Mapped[str] = mapped_column(String(3))
    gateway: Mapped[str] = mapped_column(String(10))                  # razorpay | stripe | test
    gateway_order_id: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    checkout_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="created", index=True)   # created | paid | failed | expired | refunded
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)
    paid_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class Subscription(Base):
    """10.0 a plan a person (or their clinic) has paid for."""
    __tablename__ = "subscriptions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    plan: Mapped[str] = mapped_column(String(32))
    order_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    started_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    ends_at: Mapped[datetime] = mapped_column(UTCDateTime(), index=True)


class Recheck(Base):
    """9.13: "Re-check this spot in N weeks" on a result: the owner is told on the day (app, phone, e-mail when away)."""
    __tablename__ = "rechecks"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10))               # lesion | skin
    analysis_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    label: Mapped[str] = mapped_column(String(120))
    due_at: Mapped[datetime] = mapped_column(UTCDateTime(), index=True)
    notified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    done_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)


class DiaryEntry(Base):
    """9.11 skin diary: what the patient felt and did on a day (itching, pain, creams), shown on the timeline."""
    __tablename__ = "diary_entries"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    day: Mapped[datetime] = mapped_column(UTCDateTime(), index=True)
    itch: Mapped[int] = mapped_column(Integer, default=0)          # 0-10
    pain: Mapped[int] = mapped_column(Integer, default=0)          # 0-10
    symptoms: Mapped[list] = mapped_column(JSONType, default=list)  # e.g. ["bleeding", "redness"]
    treatments: Mapped[str | None] = mapped_column(String(300), nullable=True)
    note: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    pin_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("mole_pins.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)


class Notification(Base):
    """A notification for one person, kept on the server: the bell lists it on every device until it is read, and the
    phone app's background check shows it when the app is closed."""
    __tablename__ = "notifications"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(40), default="info")     # the live event type, e.g. analysis.new
    title: Mapped[str] = mapped_column(String(200))
    text: Mapped[str] = mapped_column(String(500), default="")
    link: Mapped[str] = mapped_column(String(300), default="")
    ref: Mapped[str] = mapped_column(String(64), default="")         # the event's id: the same alert is listed once
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, index=True)
    read_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class SyntheticImage(Base):
    __tablename__ = "synthetic_images"
    __table_args__ = (Index("ix_synthetic_images_created_at", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    class_label: Mapped[str] = mapped_column(String(10), index=True)
    image_path: Mapped[str] = mapped_column(String(500))
    fid_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    generation_model_version: Mapped[str] = mapped_column(String(50))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    is_used_in_training: Mapped[bool] = mapped_column(Boolean, default=False)


class ModelMetric(Base):
    __tablename__ = "model_metrics"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    model_version: Mapped[str] = mapped_column(String(50))
    dataset_type: Mapped[str] = mapped_column(String(20))  # baseline | balanced
    class_name: Mapped[str] = mapped_column(String(10))
    accuracy: Mapped[float] = mapped_column(Float)
    precision: Mapped[float] = mapped_column(Float)
    recall: Mapped[float] = mapped_column(Float)
    f1_score: Mapped[float] = mapped_column(Float)
    auc_roc: Mapped[float | None] = mapped_column(Float, nullable=True)
    demographic_parity_diff: Mapped[float | None] = mapped_column(Float, nullable=True)
    evaluated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)


class FairnessReport(Base):
    __tablename__ = "fairness_reports"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    report_type: Mapped[str] = mapped_column(String(30))  # before_balancing | after_balancing
    class_distribution: Mapped[dict] = mapped_column(JSONType)
    imbalance_ratio: Mapped[float] = mapped_column(Float)
    demographic_parity_score: Mapped[float] = mapped_column(Float)
    generated_count_per_class: Mapped[dict] = mapped_column(JSONType)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)


class AuditLog(Base):
    """Append-only record of security events and every access to / change of patient data."""
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_logs_created_at", "created_at"), Index("ix_audit_logs_action", "action"),
                      Index("ix_audit_logs_patient_ref", "patient_ref"))

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    actor_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    action: Mapped[str] = mapped_column(String(60))           # e.g. auth.login, prediction.view, admin.user_update
    outcome: Mapped[str] = mapped_column(String(20), default="success")  # success | failure
    target_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    patient_ref: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(200), nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details: Mapped[dict | None] = mapped_column(JSONType, nullable=True)


class AppSetting(Base):
    """Runtime settings changed from the admin console (mail server, policies, feature switches, Ollama...).
    Secret fields inside ``value`` are encrypted (services/crypto.py)."""
    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONType)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now, onupdate=_now)
    updated_by: Mapped[str | None] = mapped_column(String(255), nullable=True)


class EmailLog(Base):
    """Every e-mail the app tries to send. The message body is kept only until it is delivered (for retries)."""
    __tablename__ = "email_log"
    __table_args__ = (Index("ix_email_log_created_at", "created_at"), Index("ix_email_log_status", "status"))

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    to: Mapped[str] = mapped_column(String(255))
    subject: Mapped[str] = mapped_column(String(255))
    kind: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="sending")  # sending | sent | outbox | retrying | failed
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    next_retry_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    payload: Mapped[dict | None] = mapped_column(JSONType, nullable=True)  # {html, text, link}; cleared once sent


class EmailOtp(Base):
    """6-digit sign-in codes sent by e-mail (second factor). Only the hash is stored."""
    __tablename__ = "email_otps"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    code_hash: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)


class TrustedDevice(Base):
    """"Trust this device for 30 days": skips the second factor on this browser until expiry or revocation."""
    __tablename__ = "trusted_devices"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    label: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class ShareLink(Base):
    """Read-only link to one analysis report: expires, can be revoked, optional password. Only hashes are stored."""
    __tablename__ = "share_links"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    prediction_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("predictions.id", ondelete="CASCADE"), index=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    password_hash: Mapped[str | None] = mapped_column(String(200), nullable=True)
    include_patient: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    views: Mapped[int] = mapped_column(Integer, default=0)
    last_viewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    failed_attempts: Mapped[int] = mapped_column(Integer, default=0)
    # "consult": a specialist (no account) sees the case with this spot's history and sends back an opinion
    purpose: Mapped[str] = mapped_column(String(10), default="view", server_default="view")
    specialist_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    specialist_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    question: Mapped[str | None] = mapped_column(Text, nullable=True)
    opinion: Mapped[dict | None] = mapped_column(JSONType, nullable=True)   # {name, diagnosis, text, urgency, advice}
    answered_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class SpotReminder(Base):
    """Mole map: remind the owner to photograph one patient's spot (body site) again every N days."""
    __tablename__ = "spot_reminders"
    __table_args__ = (UniqueConstraint("owner_id", "patient_ref", "site", name="uq_spot_reminder"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    patient_ref: Mapped[str] = mapped_column(String(64))
    site: Mapped[str] = mapped_column(String(40))
    every_days: Mapped[int] = mapped_column(Integer)
    last_photo_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    last_notified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)


class Passkey(Base):
    """A WebAuthn credential (passkey / security key) for password-less sign-in."""
    __tablename__ = "passkeys"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    credential_id: Mapped[str] = mapped_column(String(400), unique=True, index=True)  # base64url
    public_key: Mapped[str] = mapped_column(Text)                                     # base64url COSE key
    sign_count: Mapped[int] = mapped_column(Integer, default=0)
    transports: Mapped[list | None] = mapped_column(JSONType, nullable=True)
    name: Mapped[str] = mapped_column(String(80), default="Passkey")
    rp_id: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class PushDevice(Base):
    """A phone registered for push notifications (Firebase Cloud Messaging token)."""
    __tablename__ = "push_devices"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token: Mapped[str] = mapped_column(String(400), unique=True)
    platform: Mapped[str] = mapped_column(String(20), default="android", server_default="android")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=lambda: datetime.now(timezone.utc))
    last_seen: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class Appointment(Base):
    """A check-up a patient asks for from a result; a doctor accepts and schedules it (or declines)."""
    __tablename__ = "appointments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    prediction_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("predictions.id", ondelete="SET NULL"),
                                                            nullable=True, index=True)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    doctor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    # requested -> scheduled -> done | declined | cancelled
    status: Mapped[str] = mapped_column(String(20), default="requested", index=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    preferred: Mapped[str | None] = mapped_column(String(200), nullable=True)   # "weekday mornings"
    mode: Mapped[str] = mapped_column(String(20), default="in_person")          # in_person | video | phone
    scheduled_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    duration_min: Mapped[int] = mapped_column(Integer, default=20)
    location: Mapped[str | None] = mapped_column(String(300), nullable=True)
    doctor_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    reminded: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)


class CaseMessage(Base):
    """A message in the secure chat on one analysis (case), between the patient and the doctors on the case."""
    __tablename__ = "case_messages"
    __table_args__ = (Index("ix_case_messages_case_time", "prediction_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    prediction_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("predictions.id", ondelete="CASCADE"))
    sender_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    photo: Mapped[str | None] = mapped_column(String(80), nullable=True)   # file name in DATA_DIR/chat (never public)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)


class CaseRead(Base):
    """Up to when a user has read the chat of a case (for unread counts)."""
    __tablename__ = "case_reads"

    prediction_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("predictions.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    read_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)


class DirectMessage(Base):
    """A message in a user's conversation with the care team (the clinic's staff), not tied to one analysis.

    `thread_id` is the user the conversation is with; any clinician/admin of the clinic can reply. A staff reply can
    carry a diagnosis card (condition, urgency, advice) and point to one of the user's analyses."""
    __tablename__ = "direct_messages"
    __table_args__ = (Index("ix_direct_messages_thread_time", "thread_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    thread_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    sender_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    photo: Mapped[str | None] = mapped_column(String(80), nullable=True)   # file name in DATA_DIR/chat (never public)
    prediction_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("predictions.id", ondelete="SET NULL"), nullable=True)
    diagnosis: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # an alert from the care team: {"level": info|important|urgent, "title": ..., "ack_at": iso time or None}
    alert: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
    edited_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class DirectRead(Base):
    """Up to when a person has read a conversation (for unread counts)."""
    __tablename__ = "direct_reads"

    thread_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    read_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=_now)
