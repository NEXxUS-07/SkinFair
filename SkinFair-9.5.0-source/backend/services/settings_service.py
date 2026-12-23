"""Runtime settings stored in the database (admin console), falling back to .env defaults.

    get("mail") -> dict      set_value(db, "mail", {...}, user)

Keys: mail, security_policy, features, onnx, ollama. Values are JSON; secrets inside them are encrypted with
services/crypto.py and never returned to the browser. Reads are cached for a few seconds.
"""
from __future__ import annotations

import copy
import threading
import time

from sqlalchemy.orm import Session

from config import settings
from database import SessionLocal
from models.db_models import AppSetting
from services import crypto

ROLES = ["super_admin", "admin", "clinician", "researcher", "patient"]
# patients get the simple app: camera, finding care and the assistant (not batch analysis or the image generator)
PATIENT_FEATURES = {"assistant", "live_camera", "care_finder", "messages", "appointments", "spot_finder", "second_opinion",
                    "pdf_report", "share", "lesion_tracking", "library", "weather", "body_map",
                    "look_switch", "share_app", "instant_alerts", "motion_background", "update_prompt",
                    "deep_analysis", "photo_guide", "lesion_outline", "scalp_check", "wound_check", "onboarding",
                    "face_check", "ingredient_check", "scan_3d", "payments"}
FEATURES = {"assistant": "AI assistant", "generator": "Synthetic generator", "live_camera": "Live camera",
            "care_finder": "Find care nearby", "batch": "Batch analysis",
            "messages": "Messages with the care team", "send_alerts": "Send alerts (with tones)",
            "appointments": "Appointments and check-ups", "spot_finder": "Spot finder (boxes on lesions)",
            "second_opinion": "MedSigLIP second opinion", "pdf_report": "PDF reports", "share": "Share results",
            "lesion_tracking": "Lesion tracking", "library": "Conditions & medicines", "weather": "Weather and skin advice",
            "body_map": "3D body map", "phone_camera": "Phone as camera for the computer", "poster": "Clinic poster",
            "analytics": "Analytics",
            # 9.4: the newer parts of the app, each can be switched on or off per role
            "full_dashboard": "Full dashboard (charts, AI and data)", "look_switch": "Switch between new and old look",
            "share_app": "Share the app button", "instant_alerts": "Instant alerts switch",
            "motion_background": "Moving dot background", "swipe_review": "Swipe to approve reviews on phones",
            "update_prompt": "Update prompt in the phone app",
            # 9.7.1
            "deep_analysis": "Deep analysis (heat map, spots, skin conditions)", "photo_guide": "Photo guide before the camera",
            # 9.8
            "lesion_outline": "Lesion outline and automatic ABCD", "scalp_check": "Hair and scalp check",
            "wound_check": "Wound and burn check (healing chart)", "onboarding": "Welcome tour for each role",
            "plugins": "Extra AI models (plugins)",
            # 10.0
            "face_check": "Face skin analysis (selfie)", "ingredient_check": "Product ingredient checker",
            "scan_3d": "3D skin scan", "payments": "Payments and plans"}


def _defaults() -> dict:
    return {
        "mail": {"host": settings.SMTP_HOST, "port": settings.SMTP_PORT, "security": settings.SMTP_SECURITY,
                 "user": settings.SMTP_USER, "from": settings.MAIL_FROM, "password_enc": None},
        "security_policy": {"require_2fa": "none",          # none | admins | all
                            "password_min_length": 8, "password_require_symbol": False,
                            "allowed_signup_domains": [],     # empty = any domain
                            "session_timeout_minutes": 0,     # 0 = off (idle sign-out)
                            "breach_check": True,             # Have I Been Pwned k-anonymity check
                            "approve_new_phones": settings.APPROVE_NEW_PHONES_DEFAULT},      # a new phone waits for an administrator's approval
        "features": {k: [r for r in ROLES if r != "patient" or k in PATIENT_FEATURES] for k in FEATURES},
        "onnx": {"enabled": True},
        "medsiglip": {"weight": 0.0},
        "google_signin": {"client_id": "", "client_secret_enc": None},   # MedSigLIP share of the final result (0 = second opinion only)
        # admin e-mail alerts; recipients empty = every super admin's own address
        "backup_copy": {"dir": "", "keep": 14},
        "push": {},
        # data retention (Admin panel -> Data): 0 = keep for ever. A safety backup is made before anything is deleted.
        "self_test": {},
        "gdrive": {},
        "retention": {"photos_months": 0, "chats_months": 0, "last_run": None, "last_result": None},
        # admin panel network lock (Admin panel -> Security): off by default; this computer is always allowed
        "admin_network": {"enabled": False, "allowed": []},
        "alerts": {"recipients": [], "new_user": True, "account_locked": True, "sign_in": False, "sign_out": False,
                   "failed_sign_in": False, "user_deleted": True},
        "ollama": {"enabled": False, "base_url": "http://127.0.0.1:11434", "model": "", "vision_model": "",
                   "use_for_assistant": True, "use_for_summaries": True, "vision_second_opinion": False},
    }


_cache: dict[str, tuple[float, dict]] = {}
_lock = threading.Lock()
TTL = 5.0


def get(key: str) -> dict:
    with _lock:
        hit = _cache.get(key)
        if hit and time.monotonic() - hit[0] < TTL:
            return copy.deepcopy(hit[1])
    value = copy.deepcopy(_defaults().get(key, {}))
    try:
        with SessionLocal() as db:
            row = db.get(AppSetting, key)
            if row is not None:
                value.update(row.value or {})
    except Exception:  # noqa: BLE001 - table may not exist yet during start-up
        pass
    with _lock:
        _cache[key] = (time.monotonic(), value)
    return copy.deepcopy(value)


def set_value(db: Session, key: str, value: dict, actor_email: str | None = None) -> dict:
    row = db.get(AppSetting, key)
    if row is None:
        row = AppSetting(key=key, value=value, updated_by=actor_email)
        db.add(row)
    else:
        row.value, row.updated_by = value, actor_email
    db.commit()
    with _lock:
        _cache.pop(key, None)
    return get(key)


def clear_cache() -> None:
    with _lock:
        _cache.clear()


# ------------------------------------------------------------------ mail helpers
def mail_config() -> dict:
    """Effective SMTP config with the decrypted password (server side only)."""
    m = get("mail")
    pw = crypto.decrypt(m.get("password_enc"))
    if pw is None and m.get("host") == settings.SMTP_HOST:
        pw = settings.SMTP_PASSWORD  # .env default
    return {**{k: v for k, v in m.items() if k not in ("password_enc", "google_client_secret_enc", "google_refresh_enc")},
            "google_refresh_enc": m.get("google_refresh_enc"), "password": pw or ""}


def mail_public() -> dict:
    """Safe to send to the browser: never includes the password."""
    m = get("mail")
    has_pw = bool(m.get("password_enc")) or (m.get("host") == settings.SMTP_HOST and bool(settings.SMTP_PASSWORD))
    hidden = ("password_enc", "google_client_secret_enc", "google_refresh_enc", "client_secret_enc")
    return {**{k: v for k, v in m.items() if k not in hidden}, "has_password": has_pw,
            "has_google_secret": bool(m.get("google_client_secret_enc")), "google_connected": bool(m.get("google_refresh_enc"))}
