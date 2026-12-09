"""Second factor by e-mail code, trusted devices and the organisation's 2FA policy.

E-mail codes: 6 digits, valid 10 minutes, single use, stored as a salted SHA-256 hash, at most 5 wrong attempts
per code, a new code at most every 60 seconds (a new code replaces the previous one).
Trusted devices: an opaque random token in an httpOnly cookie (30 days); only its hash is stored, revocable.
Policy (admin console): require 2FA for nobody, admins only, or everyone. A user who must use 2FA but has not
set up any method gets e-mail codes automatically.
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from fastapi import Request, Response
from sqlalchemy import update
from sqlalchemy.orm import Session

from config import settings
from models.db_models import EmailOtp, TrustedDevice, User
from services import email_service, settings_service
from services.auth_service import _aware, device_label, now

CODE_TTL = timedelta(minutes=10)
MAX_ATTEMPTS = 5
RESEND_SECONDS = 60
TRUST_DAYS = 30
TRUST_COOKIE = "sf_trust"
ADMIN_ROLES = {"admin", "super_admin"}


def _hash(user: User, code: str) -> str:
    return hashlib.sha256(f"{user.id}:{code}:{settings.SECRET_KEY}".encode()).hexdigest()


def mask_email(email: str) -> str:
    name, _, domain = email.partition("@")
    return f"{name[:1]}{'•' * max(1, len(name) - 2)}{name[-1:] if len(name) > 1 else ''}@{domain}"


# ------------------------------------------------------------------ policy
def policy_requires(user: User) -> bool:
    rule = settings_service.get("security_policy").get("require_2fa", "none")
    return rule == "all" or (rule == "admins" and user.role in ADMIN_ROLES)


def methods(user: User) -> list[str]:
    """Second-factor methods this user can use right now ([] = no 2FA needed)."""
    m = []
    if user.totp_enabled:
        m.append("totp")
    if user.email_2fa_enabled or (policy_requires(user) and not user.totp_enabled):
        m.append("email")
    if m and user.recovery_codes:
        m.append("recovery_code")
    return m


# ------------------------------------------------------------------ e-mail codes
def seconds_until_resend(db: Session, user: User) -> int:
    # only an outstanding (unused) code blocks a new one: after a code was used, the next sign-in gets one at once
    last = (db.query(EmailOtp).filter(EmailOtp.user_id == user.id, EmailOtp.used_at.is_(None))
            .order_by(EmailOtp.created_at.desc()).first())
    if last is None:
        return 0
    left = RESEND_SECONDS - (now() - _aware(last.created_at)).total_seconds()
    return max(0, int(left + 0.999))


def send_code(db: Session, user: User, force: bool = False) -> int:
    """Send a new code; returns 0 on success or the seconds to wait before another one is allowed."""
    wait = seconds_until_resend(db, user)
    if wait and not force:
        return wait
    db.execute(update(EmailOtp).where(EmailOtp.user_id == user.id, EmailOtp.used_at.is_(None)).values(used_at=now()))
    code = f"{secrets.randbelow(10 ** 6):06d}"
    db.add(EmailOtp(user_id=user.id, code_hash=_hash(user, code), expires_at=now() + CODE_TTL, attempts=0))
    db.commit()
    email_service.send(email_service.login_code_email(user.email, user.full_name, code, int(CODE_TTL.total_seconds() // 60)))
    return 0


def verify_code(db: Session, user: User, code: str) -> str:
    """"ok" | "invalid" | "expired" | "too_many" (the code is then cancelled: request a new one)."""
    code = (code or "").strip()
    otp = (db.query(EmailOtp).filter(EmailOtp.user_id == user.id, EmailOtp.used_at.is_(None))
           .order_by(EmailOtp.created_at.desc()).first())
    if otp is None:
        return "expired"
    if _aware(otp.expires_at) < now():
        otp.used_at = now()
        db.commit()
        return "expired"
    if secrets.compare_digest(otp.code_hash, _hash(user, code)):
        otp.used_at = now()
        db.commit()
        return "ok"
    otp.attempts += 1
    if otp.attempts >= MAX_ATTEMPTS:
        otp.used_at = now()
        db.commit()
        return "too_many"
    db.commit()
    return "invalid"


# ------------------------------------------------------------------ trusted devices
def is_trusted(db: Session, user: User, request: Request) -> bool:
    raw = request.cookies.get(TRUST_COOKIE)
    if not raw:
        return False
    row = db.query(TrustedDevice).filter(TrustedDevice.token_hash == hashlib.sha256(raw.encode()).hexdigest()).first()
    return bool(row and row.user_id == user.id and row.revoked_at is None and _aware(row.expires_at) > now())


def trust(db: Session, user: User, request: Request, response: Response) -> None:
    raw = secrets.token_urlsafe(32)
    db.add(TrustedDevice(user_id=user.id, token_hash=hashlib.sha256(raw.encode()).hexdigest(),
                         label=device_label(request.headers.get("user-agent")), expires_at=now() + timedelta(days=TRUST_DAYS)))
    db.commit()
    response.set_cookie(TRUST_COOKIE, raw, max_age=TRUST_DAYS * 86400, httponly=True, secure=settings.COOKIE_SECURE,
                        samesite="strict", path=f"{settings.API_PREFIX}/auth", domain=settings.COOKIE_DOMAIN)


def revoke_trusted(db: Session, user_id, device_id=None) -> int:
    q = update(TrustedDevice).where(TrustedDevice.user_id == user_id, TrustedDevice.revoked_at.is_(None))
    if device_id is not None:
        q = q.where(TrustedDevice.id == device_id)
    n = db.execute(q.values(revoked_at=now())).rowcount
    db.commit()
    return n


def trusted_list(db: Session, user: User) -> list[dict]:
    rows = (db.query(TrustedDevice).filter(TrustedDevice.user_id == user.id, TrustedDevice.revoked_at.is_(None),
                                           TrustedDevice.expires_at > now()).order_by(TrustedDevice.created_at.desc()).all())
    return [{"id": str(r.id), "device": r.label, "created_at": r.created_at, "expires_at": r.expires_at} for r in rows]
