"""Pydantic v2 request/response schemas."""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from sanitize import clean_text

LesionClass = Literal["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]


# ------------------------------------------------------------------ auth
def _strong(v: str) -> str:
    if not any(c.isdigit() for c in v) or not any(c.isalpha() for c in v):
        raise ValueError("password must contain letters and digits")
    if v.strip() != v:
        raise ValueError("password must not start or end with a space")
    return v


class RegisterRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=8, max_length=128)
    # every new account is a patient; "clinician" / "researcher" is a request a super admin accepts or rejects
    role: Literal["clinician", "researcher", "patient"] = "patient"

    @field_validator("password")
    @classmethod
    def strong(cls, v: str) -> str:
        return _strong(v)

    @field_validator("full_name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        v = clean_text(v, 120)
        if len(v) < 2:
            raise ValueError("name is too short")
        return v


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(max_length=256)
    otp: str | None = Field(default=None, max_length=32)  # optional one-step 2FA (API clients)


class MfaChallenge(BaseModel):
    """Password accepted; the sign-in continues at POST /auth/2fa/verify with this token."""
    mfa_required: bool = True
    mfa_token: str
    methods: list[str] = ["totp", "recovery_code"]
    email_sent: bool = False
    email_hint: str | None = None
    resend_in: int = 0


class MfaToken(BaseModel):
    mfa_token: str | None = Field(default=None, max_length=1000)


class MfaVerify(BaseModel):
    mfa_token: str | None = Field(default=None, max_length=1000)  # or the sf_mfa cookie (Google sign-in)
    code: str | None = Field(default=None, max_length=12)
    recovery_code: str | None = Field(default=None, max_length=32)
    trust_device: bool = False


class PasswordConfirm(BaseModel):
    password: str = Field(max_length=256)


class TotpCode(BaseModel):
    code: str = Field(min_length=6, max_length=12)


class TotpDisable(BaseModel):
    password: str = Field(max_length=256)
    code: str = Field(min_length=6, max_length=32)  # authenticator code or a recovery code


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    email: str
    full_name: str
    role: str
    created_at: datetime
    email_verified: bool = False
    notify_login_alerts: bool = True
    notify_reminders: bool = True
    notify_digest: bool = True
    google_linked: bool = False
    totp_enabled: bool = False
    email_2fa_enabled: bool = False
    avatar_url: str | None = None
    requested_role: str | None = None
    allergies: str | None = None
    emergency_contact: str | None = None

    @model_validator(mode="before")
    @classmethod
    def _google(cls, v):
        if hasattr(v, "google_sub"):
            return {**{k: getattr(v, k) for k in ("id", "email", "full_name", "role", "created_at", "email_verified",
                                                   "notify_login_alerts", "notify_reminders", "notify_digest", "totp_enabled",
                                                   "email_2fa_enabled")},
                    "google_linked": v.google_sub is not None, "avatar_url": getattr(v, "avatar_path", None),
                    "requested_role": getattr(v, "requested_role", None),
                    "allergies": getattr(v, "allergies", None), "emergency_contact": getattr(v, "emergency_contact", None),
                    **({k: getattr(v, k) for k in ("is_active", "last_login")} if hasattr(v, "is_active") else {})}
        return v


class ProfileUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    notify_login_alerts: bool | None = None
    notify_reminders: bool | None = None
    notify_digest: bool | None = None
    allergies: str | None = Field(default=None, max_length=300)
    emergency_contact: str | None = Field(default=None, max_length=160)

    @field_validator("full_name", "allergies", "emergency_contact")
    @classmethod
    def clean_name(cls, v: str | None) -> str | None:
        return clean_text(v) if v is not None else v


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def strong(cls, v: str) -> str:
        return _strong(v)


class AdminUserOut(UserOut):
    is_active: bool = True
    clinic_id: uuid.UUID | None = None
    last_login: datetime | None = None
    prediction_count: int = 0
    locked: bool = False


class AdminUserUpdate(BaseModel):
    role: Literal["super_admin", "admin", "clinician", "researcher", "patient"] | None = None
    is_active: bool | None = None
    email_verified: bool | None = None
    unlock: bool | None = None
    reset_2fa: bool | None = None


class TokenResponse(BaseModel):
    """For API clients (POST /auth/token): bearer tokens in the body instead of cookies."""
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class AuthOut(BaseModel):
    """Browser sign-in: tokens are in httpOnly cookies; the body carries the user and the CSRF token."""
    user: UserOut
    csrf_token: str
    access_expires_in: int
    # only for app clients that ask for tokens (header X-Auth-Mode: token), e.g. the Android app
    access_token: str | None = None
    refresh_token: str | None = None


class RegisterOut(BaseModel):
    message: str
    email: str
    verification_required: bool
    user: UserOut | None = None
    csrf_token: str | None = None
    access_token: str | None = None
    refresh_token: str | None = None


class EmailRequest(BaseModel):
    email: EmailStr


class TokenRequest(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class RefreshRequest(BaseModel):
    refresh_token: str | None = Field(default=None, max_length=200)


class ResetPasswordRequest(BaseModel):
    token: str = Field(default="", max_length=200)          # from the link
    email: str | None = Field(default=None, max_length=254)  # or e-mail + 6-digit code typed into the app
    code: str | None = Field(default=None, pattern=r"^\s*\d{6}\s*$")
    password: str = Field(min_length=8, max_length=128)

    @field_validator("password")
    @classmethod
    def strong(cls, v: str) -> str:
        return _strong(v)


class SessionOut(BaseModel):
    id: uuid.UUID
    device: str
    ip: str | None
    method: str
    created_at: datetime
    last_used_at: datetime
    current: bool


class MessageOut(BaseModel):
    message: str


# ------------------------------------------------------------------ prediction
class Region(BaseModel):
    box: list[int]
    share: float


class PatientInfo(BaseModel):
    patient_ref: str | None = None
    patient_age: int | None = None
    patient_sex: str | None = None
    lesion_site: str | None = None
    skin_type: int | None = None
    skin_type_source: str | None = None


class PredictionResponse(PatientInfo):
    owner_id: uuid.UUID | None = None
    change_check: dict | None = None
    annotations: list | None = None
    assigned_to: uuid.UUID | None = None
    id: uuid.UUID
    predicted_class: LesionClass
    class_name: str
    confidence: float
    similar: list[dict] | None = None   # closest labelled reference pictures
    skin_conditions: list[dict] | None = None   # deep analysis: skin-condition model on the same photo
    confidence_range: list[float] | None = None   # [low, high]: where the AI's models agree
    all_class_scores: dict[str, float]
    top_3_classes: list[dict]
    risk_level: Literal["high", "medium", "low"]
    description: str
    low_confidence: bool
    image_url: str
    gradcam_image_url: str | None
    shap_image_url: str | None
    top_regions: list[Region] | None = None
    processing_time_ms: int
    created_at: datetime
    saved: bool = False
    analysis_type: Literal["dermoscopic"] = "dermoscopic"
    image_type_scores: dict[str, float] | None = None
    second_opinion: dict | None = None   # optional local vision model (advisory)
    review_status: str | None = None
    reviewed_class: str | None = None
    notes: str | None = None
    model_version: str | None = None
    quality_score: float | None = None
    user_name: str | None = None
    uncertainty: dict | None = None


class ConditionScore(BaseModel):
    name: str
    probability: float
    range: list[float] | None = None   # [low, high]: where the model's heads and views agree


class ScreeningResponse(BaseModel):
    """Returned instead of a lesion prediction when the upload is not a dermoscopic image."""
    id: uuid.UUID | None = None        # saved everyday skin-photo analysis (GET /api/skin-analyses/{id})
    analysis_type: Literal["clinical", "rejected"]
    image_type: str
    image_type_scores: dict[str, float]
    message: str
    skin_conditions: list[ConditionScore] | None = None
    malignancy_risk: dict | None = None
    location: dict | None = None   # where on the photo: pointer, area box, spots, heat map (fractions of the photo)
    similar: list[dict] | None = None   # closest labelled reference pictures (services/similar_service.py)
    image_url: str
    processing_time_ms: int


class PredictionItem(PatientInfo):
    owner_id: uuid.UUID | None = None
    change_check: dict | None = None
    assigned_to: uuid.UUID | None = None
    id: uuid.UUID
    original_filename: str
    predicted_class: str
    class_name: str
    confidence: float
    all_class_scores: dict[str, float]
    image_url: str
    gradcam_image_url: str | None
    shap_image_url: str | None
    processing_time_ms: int
    created_at: datetime
    saved: bool
    notes: str | None = None
    user_name: str | None = None
    risk_level: str | None = None
    review_status: str | None = None


class HistoryPage(BaseModel):
    items: list[PredictionItem]
    total: int
    page: int
    page_size: int
    pages: int


class SaveRequest(BaseModel):
    saved: bool = True
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("notes")
    @classmethod
    def clean_notes(cls, v: str | None) -> str | None:
        return clean_text(v, 2000, multiline=True)


# ------------------------------------------------------------------ generation
class GenerateRequest(BaseModel):
    class_label: LesionClass
    num_images: int = Field(default=8, ge=1, le=16)
    guidance: float = Field(default=2.0, ge=0.0, le=6.0)
    steps: int = Field(default=50, ge=10, le=200)
    seed: int | None = None


class GeneratedImage(BaseModel):
    id: uuid.UUID
    class_label: str
    url: str
    created_at: datetime


class GenerateResponse(BaseModel):
    class_label: str
    images: list[GeneratedImage]
    elapsed_ms: int
    model_version: str
    resolution: int
