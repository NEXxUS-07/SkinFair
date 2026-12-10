"""Authentication endpoints.

Browser flow (httpOnly cookies + CSRF header):
    POST /auth/register -> e-mail with verification link -> POST /auth/verify-email (signs in)
    POST /auth/login | POST /auth/refresh | POST /auth/logout | POST /auth/logout-all
    POST /auth/forgot-password -> e-mail with reset link (15 min, single use) -> POST /auth/reset-password
    GET  /auth/google/login -> Google -> GET /auth/google/callback (optional, when configured)
API clients:
    POST /auth/token returns bearer + refresh tokens in the body; POST /auth/refresh accepts {"refresh_token"}.
"""
from __future__ import annotations

import logging
import secrets
import time
from html import escape as html_escape
import uuid
from urllib.parse import urlencode

import httpx
from typing import Literal
from pydantic import BaseModel, Field
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import User, UserSession
from schemas.prediction import (AuthOut, EmailRequest, LoginRequest, MessageOut, MfaChallenge, MfaVerify,
                                MfaToken, PasswordChange, PasswordConfirm, ProfileUpdate, RefreshRequest, RegisterOut,
                                RegisterRequest, ResetPasswordRequest, SessionOut, TokenRequest, TokenResponse,
                                TotpCode, TotpDisable, UserOut)
from services import policy_service, email_service
from services import mfa_service
from services import twofactor_service as tf
from services.audit_service import audit
from services.auth_service import (CSRF_COOKIE, REFRESH_COOKIE, AuthError, Issued, authenticate, check_email_token,
                                   check_locked, register_failure, verification_required,
                                   clear_cookies, consume_email_token, current_session_id, device_label,
                                   get_current_user, hash_password, now, revoke_sessions, rotate_refresh, send_reset,
                                   send_verification, start_session, verify_password, reset_code_token)

router = APIRouter(prefix="/auth", tags=["auth"])
log = logging.getLogger("skinfair.auth")
LIMIT = settings.RATE_LIMIT_AUTH
GENERIC_SENT = "If an account exists for that e-mail, we have sent a link to it."
OAUTH_STATE_COOKIE = "sf_oauth_state"
OAUTH_APP_COOKIE = "sf_oauth_app"
MFA_COOKIE = "sf_mfa"


def _check_second_factor(db: Session, user: User, code: str | None, recovery_code: str | None) -> str:
    """Verify an authenticator or recovery code; consume it. Returns the method used or raises (counts as a failure)."""
    secret = tf.decrypt(user.totp_secret) if user.totp_enabled else None
    if code and secret:
        step = tf.verify_code(secret, code, user.totp_last_step)
        if step is not None:
            user.totp_last_step = step
            db.commit()
            return "totp"
    if code and "email" in mfa_service.methods(user):
        result = mfa_service.verify_code(db, user, code)
        if result == "ok":
            return "email"
        if result == "too_many":
            register_failure(db, user)
            raise AuthError(400, "code_cancelled", "Too many wrong codes. Request a new code.")
        if result == "expired" and not secret and not recovery_code:
            raise AuthError(400, "code_expired", "This code has expired or was already used. Request a new code.")
    if recovery_code:
        remaining = tf.use_recovery_code(user.recovery_codes, recovery_code)
        if remaining is not None:
            user.recovery_codes = remaining
            db.commit()
            return "recovery_code"
    err = register_failure(db, user)
    if err.code == "invalid_credentials":
        err = AuthError(401, "invalid_2fa_code", "That code is not valid. Check the code (or the time on your phone) and try again.")
    raise err


def _challenge(db: Session, user: User, method: str) -> MfaChallenge:
    m = mfa_service.methods(user)
    sent, wait = False, 0
    if "email" in m and "totp" not in m:  # e-mail is the only method: send the code straight away
        wait = mfa_service.send_code(db, user)
        sent = wait == 0
        wait = wait or mfa_service.RESEND_SECONDS
    return MfaChallenge(mfa_token=tf.mfa_token(user.id, method), methods=m, email_sent=sent,
                        email_hint=mfa_service.mask_email(user.email) if "email" in m else None, resend_in=wait)


def _audited_login(db: Session, request: Request, email: str, password: str) -> User:
    try:
        user = authenticate(db, email, password)
    except AuthError as e:
        audit(db, request, "auth.login", outcome="failure", actor_email=email.lower(), details={"reason": e.code})
        raise
    return user


def _tokens(issued: Issued) -> dict:
    from security import token_mode_var
    return {"access_token": issued.access_token, "refresh_token": issued.refresh_token} if token_mode_var.get() else {}


def _auth_out(user: User, issued: Issued) -> AuthOut:
    return AuthOut(user=UserOut.model_validate(user), csrf_token=issued.csrf_token, access_expires_in=issued.expires_in,
                   **_tokens(issued))


# ------------------------------------------------------------------ discovery
@router.get("/providers")
def providers() -> dict:
    """What the sign-in page should offer."""
    from services import google_signin
    return {"google": google_signin.web_enabled(), "google_app_client_id": google_signin.client_id() or None,
            # the phone app's browser fallback works only through a public https address (Google refuses others)
            "google_app_browser": google_signin.web_enabled() and settings.PUBLIC_URL.startswith("https://"),
            "email_verification": verification_required(),
            "email_delivery": "smtp" if email_service.is_configured() else "outbox",
            # true only outside production while the seeded admin still has the documented default password
            "demo_account": False,
            # brand-new installation: the sign-in page shows "Create the first account"
            "setup_required": _no_users()}


def _no_users() -> bool:
    from database import SessionLocal
    with SessionLocal() as db:
        return db.query(User.id).first() is None


@router.post("/setup", response_model=AuthOut, status_code=status.HTTP_201_CREATED)
@limiter.limit("5/minute")
def first_account(request: Request, response: Response, body: RegisterRequest, db: Session = Depends(get_db)) -> AuthOut:
    """Only on a brand-new installation (no accounts at all): the first account, a super admin, signed in at once."""
    from netutil import via_tunnel
    if via_tunnel(request):  # an empty installation must not be claimable from the internet
        raise AuthError(403, "setup_local_only", "Create the first account on the computer where SkinFair is installed.")
    if db.query(User.id).first() is not None:
        raise AuthError(409, "setup_done", "This SkinFair installation already has accounts. Please sign in.")
    policy_service.check_password(body.password)
    user = User(email=body.email.lower(), full_name=body.full_name, hashed_password=hash_password(body.password),
                role="super_admin", email_verified=True, email_verified_at=now(), password_changed_at=now())
    db.add(user)
    db.commit()
    audit(db, request, "auth.setup", user, details={"first_account": True})
    return _auth_out(user, start_session(db, user, request, response))


# ------------------------------------------------------------------ sign-up + verification
@router.post("/register", response_model=RegisterOut, status_code=status.HTTP_201_CREATED)
@limiter.limit("5/minute")
def register(request: Request, response: Response, body: RegisterRequest, db: Session = Depends(get_db)) -> RegisterOut:
    email = body.email.lower()
    if db.query(User.id).first() is None:
        raise AuthError(409, "setup_required", "Create the first (administrator) account first.")
    policy_service.check_signup_domain(email)
    if db.query(User).filter(User.email == email).first():
        raise AuthError(409, "email_taken", "An account with this email already exists")
    policy_service.check_password(body.password)
    # everyone starts as a patient; a clinician / researcher account is a request for a super admin
    user = User(email=email, full_name=body.full_name, hashed_password=hash_password(body.password), role="patient",
                email_verified=not verification_required(), password_changed_at=now())
    if body.role in ("clinician", "researcher"):
        user.requested_role, user.role_requested_at = body.role, now()
    db.add(user)
    db.commit()
    audit(db, request, "auth.register", user, details={"requested_role": user.requested_role} if user.requested_role else None)
    if user.requested_role:
        from services.role_requests import notify_super_admins
        notify_super_admins(db, user)
    if not user.email_verified:
        send_verification(db, user)
        return RegisterOut(message="Account created. Check your inbox to verify your e-mail address.", email=email,
                           verification_required=True)
    issued = start_session(db, user, request, response, notify=False)
    email_service.send(email_service.welcome_email(user.email, user.full_name))
    return RegisterOut(message="Account created.", email=email, verification_required=False,
                       user=UserOut.model_validate(user), csrf_token=issued.csrf_token, **_tokens(issued))


@router.post("/verify-email", response_model=AuthOut)
@limiter.limit(LIMIT)
def verify_email(request: Request, response: Response, body: TokenRequest, db: Session = Depends(get_db)) -> AuthOut:
    user = consume_email_token(db, body.token, "verify_email")
    user.email_verified, user.email_verified_at = True, now()
    db.commit()
    audit(db, request, "auth.email_verified", user)
    return _auth_out(user, start_session(db, user, request, response))


@router.post("/resend-verification", response_model=MessageOut, status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("3/minute")
def resend_verification(request: Request, body: EmailRequest, db: Session = Depends(get_db)) -> MessageOut:
    user = db.query(User).filter(User.email == body.email.lower()).first()
    if user and user.is_active and not user.email_verified:
        send_verification(db, user)
    return MessageOut(message=GENERIC_SENT)


# ------------------------------------------------------------------ sign-in / sessions
@router.post("/login", response_model=AuthOut | MfaChallenge)
@limiter.limit(LIMIT)
def login(request: Request, response: Response, body: LoginRequest, db: Session = Depends(get_db)):
    user = _audited_login(db, request, body.email, body.password)
    used = None
    if mfa_service.methods(user) and not mfa_service.is_trusted(db, user, request):
        if not body.otp:
            audit(db, request, "auth.login", user, outcome="mfa_required")
            return _challenge(db, user, "password")
        used = _check_second_factor(db, user, body.otp, body.otp)
    issued = start_session(db, user, request, response)
    audit(db, request, "auth.login", user, details={"mfa": used or ("trusted_device" if mfa_service.methods(user) else None)})
    return _auth_out(user, issued)


@router.post("/2fa/email/send")
@limiter.limit("10/minute")
def send_email_code(request: Request, body: MfaToken, db: Session = Depends(get_db)) -> dict:
    """Send (or re-send, at most once a minute) the e-mail sign-in code during a pending sign-in."""
    parsed = tf.read_mfa_token(body.mfa_token or request.cookies.get(MFA_COOKIE, ""))
    user = db.get(User, parsed[0]) if parsed else None
    if user is None or "email" not in mfa_service.methods(user):
        raise AuthError(401, "mfa_expired", "This sign-in attempt expired. Please sign in again.")
    wait = mfa_service.send_code(db, user)
    if wait:
        raise AuthError(429, "resend_wait", f"Please wait {wait} seconds before requesting another code.",
                        {"Retry-After": str(wait)})
    audit(db, request, "auth.2fa_email_sent", user)
    return {"sent": True, "email_hint": mfa_service.mask_email(user.email), "resend_in": mfa_service.RESEND_SECONDS}


@router.post("/2fa/verify", response_model=AuthOut)
@limiter.limit(LIMIT)
def verify_2fa(request: Request, response: Response, body: MfaVerify, db: Session = Depends(get_db)) -> AuthOut:
    """Second step of sign-in: MFA token (body, or cookie after Google sign-in) + authenticator/recovery code."""
    parsed = tf.read_mfa_token(body.mfa_token or request.cookies.get(MFA_COOKIE, ""))
    if parsed is None:
        raise AuthError(401, "mfa_expired", "This sign-in attempt expired. Please sign in again.")
    user = db.get(User, parsed[0])
    if user is None or not user.is_active or not mfa_service.methods(user):
        raise AuthError(401, "mfa_expired", "This sign-in attempt expired. Please sign in again.")
    check_locked(user)
    try:
        used = _check_second_factor(db, user, body.code, body.recovery_code)
    except AuthError as e:
        audit(db, request, "auth.2fa_verify", user, outcome="failure", details={"reason": e.code})
        raise
    issued = start_session(db, user, request, response, method=parsed[1])
    if body.trust_device:
        mfa_service.trust(db, user, request, response)
    response.delete_cookie(MFA_COOKIE, path=f"{settings.API_PREFIX}/auth/2fa")
    audit(db, request, "auth.login", user, details={"mfa": used, "method": parsed[1]})
    if used == "recovery_code":
        email_service.send(email_service.security_notice_email(
            user.email, user.full_name, "A recovery code was used to sign in",
            f"{len(user.recovery_codes or [])} recovery codes are left. Generate new ones in Settings → Security."))
    return _auth_out(user, issued)


@router.post("/token", response_model=TokenResponse)
@limiter.limit(LIMIT)
def token(request: Request, response: Response, body: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Bearer tokens for scripts and API clients (no cookies, no CSRF). With 2FA on, send "otp" too."""
    user = _audited_login(db, request, body.email, body.password)
    m = mfa_service.methods(user)
    if m:
        if not body.otp:
            if "email" in m and "totp" not in m:
                mfa_service.send_code(db, user)
                raise AuthError(401, "mfa_required", "Two-factor authentication is on: a code was e-mailed to you; "
                                "send it again with \"otp\".")
            raise AuthError(401, "mfa_required", "Two-factor authentication is on: include an \"otp\" code.")
        _check_second_factor(db, user, body.otp, body.otp)
    audit(db, request, "auth.token", user)
    issued = start_session(db, user, request, response, method="api", set_cookies=False)
    return TokenResponse(access_token=issued.access_token, refresh_token=issued.refresh_token,
                         expires_in=issued.expires_in, user=UserOut.model_validate(user))


@router.post("/refresh")
@limiter.limit("60/minute")
def refresh(request: Request, response: Response, body: RefreshRequest | None = None,
            db: Session = Depends(get_db)):
    if body and body.refresh_token:  # API client
        user, issued = rotate_refresh(db, body.refresh_token, request, response, set_cookies=False)
        return TokenResponse(access_token=issued.access_token, refresh_token=issued.refresh_token,
                             expires_in=issued.expires_in, user=UserOut.model_validate(user))
    raw = request.cookies.get(REFRESH_COOKIE)
    if not raw:
        raise AuthError(401, "not_authenticated", "Not authenticated")
    try:
        user, issued = rotate_refresh(db, raw, request, response)
    except AuthError:
        clear_cookies(response)
        raise
    return _auth_out(user, issued)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, body: RefreshRequest | None = None,
           db: Session = Depends(get_db)) -> Response:
    from services.auth_service import sha256

    raw = (body.refresh_token if body and body.refresh_token else None) or request.cookies.get(REFRESH_COOKIE)
    if raw:
        sess = db.query(UserSession).filter(UserSession.refresh_hash == sha256(raw)).first()
        if sess and sess.revoked_at is None:
            sess.revoked_at = now()
            db.commit()
            audit(db, request, "auth.logout", db.get(User, sess.user_id))
    resp = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_cookies(resp)
    resp.delete_cookie(IMP_RETURN_COOKIE, path=f"{settings.API_PREFIX}/auth", domain=settings.COOKIE_DOMAIN)
    return resp


# ------------------------------------------------------------------ read-only "view as" (super-admin)
IMP_RETURN_COOKIE = "sf_imp_return"


@router.post("/impersonation/exit", response_model=AuthOut)
def exit_impersonation(request: Request, response: Response, db: Session = Depends(get_db)) -> AuthOut:
    """End a read-only view-as session and return to the super-admin's own session."""
    from services.auth_service import sha256

    raw = request.cookies.get(REFRESH_COOKIE)
    sess = db.query(UserSession).filter(UserSession.refresh_hash == sha256(raw)).first() if raw else None
    back = request.cookies.get(IMP_RETURN_COOKIE)
    if sess is None or sess.impersonator_id is None or not back:
        raise AuthError(400, "not_impersonating", "You are not viewing as another user.")
    sess.revoked_at = now()
    db.commit()
    response.delete_cookie(IMP_RETURN_COOKIE, path=f"{settings.API_PREFIX}/auth", domain=settings.COOKIE_DOMAIN)
    admin, issued = rotate_refresh(db, back, request, response)
    audit(db, request, "admin.impersonate_end", admin, target_type="user", target_id=sess.user_id)
    return _auth_out(admin, issued)


@router.post("/logout-all", response_model=MessageOut)
def logout_all(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> MessageOut:
    n = revoke_sessions(db, user.id, except_id=current_session_id(request))
    mfa_service.revoke_trusted(db, user.id)
    audit(db, request, "auth.logout_all", user, details={"sessions": n})
    return MessageOut(message=f"Signed out of {n} other device{'s' if n != 1 else ''}.")


@router.get("/sessions", response_model=list[SessionOut])
def sessions(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[SessionOut]:
    cur = current_session_id(request)
    rows = (db.query(UserSession).filter(UserSession.user_id == user.id, UserSession.revoked_at.is_(None),
                                         UserSession.expires_at > now())
            .order_by(UserSession.last_used_at.desc()).limit(50).all())
    return [SessionOut(id=s.id, device=device_label(s.user_agent), ip=s.ip, method=s.method, created_at=s.created_at,
                       last_used_at=s.last_used_at, current=s.id == cur) for s in rows]


@router.delete("/sessions/{sid}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_session(sid: uuid.UUID, request: Request, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)) -> None:
    s = db.get(UserSession, sid)
    if s is None or s.user_id != user.id:
        raise AuthError(404, "not_found", "Session not found")
    s.revoked_at = now()
    db.commit()
    audit(db, request, "auth.session_revoke", user, target_type="session", target_id=sid)


# ------------------------------------------------------------------ password reset
@router.post("/forgot-password", response_model=MessageOut, status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("5/minute")
def forgot_password(request: Request, body: EmailRequest, db: Session = Depends(get_db)) -> MessageOut:
    user = db.query(User).filter(User.email == body.email.lower()).first()
    if user and user.is_active:
        send_reset(db, user)
    return MessageOut(message=GENERIC_SENT)  # same answer either way: no account enumeration


@router.get("/reset-password/validate")
@limiter.limit(LIMIT)
def validate_reset(request: Request, token: str, db: Session = Depends(get_db)) -> dict:
    check_email_token(db, token, "reset_password")
    return {"valid": True}


@router.post("/reset-password", response_model=MessageOut)
@limiter.limit(LIMIT)
def reset_password(request: Request, body: ResetPasswordRequest, db: Session = Depends(get_db)) -> MessageOut:
    if body.code:  # 6-digit code from the e-mail, typed into the app
        acct = db.query(User).filter(User.email == (body.email or "").lower().strip()).first()
        body.token = reset_code_token(acct.id if acct else "-", body.code)
    check_email_token(db, body.token, "reset_password")
    policy_service.check_password(body.password)
    user = consume_email_token(db, body.token, "reset_password")
    user.hashed_password = hash_password(body.password)
    user.password_changed_at = now()
    user.failed_login_count, user.locked_until = 0, None
    if not user.email_verified:  # following the link proves ownership of the address
        user.email_verified, user.email_verified_at = True, now()
    db.commit()
    revoke_sessions(db, user.id)
    mfa_service.revoke_trusted(db, user.id)
    audit(db, request, "auth.password_reset", user)
    email_service.send(email_service.password_changed_email(user.email, user.full_name))
    return MessageOut(message="Your password has been reset. You can sign in now.")


# ------------------------------------------------------------------ profile
@router.get("/features")
def my_features(request: Request, user: User = Depends(get_current_user)) -> dict:
    """Features the signed-in user's role may use (admin console switches) and whether this is a view-as session."""
    from services.settings_service import FEATURES, PATIENT_FEATURES, get
    allowed = get("features")
    imp = getattr(request.state, "impersonated_by", None)
    legacy = user.role == "patient" and not any("patient" in v for v in allowed.values())  # saved before patients existed
    full = user.role in ("admin", "super_admin")   # admins always have every feature, the newest included
    return {"features": {k: True if full else (k in PATIENT_FEATURES) if legacy else user.role in allowed.get(k, [user.role]) for k in FEATURES},
            "read_only": imp is not None, "viewing_as": user.email if imp else None, "version": settings.APP_VERSION}


class PushRegisterIn(BaseModel):
    token: str = Field(min_length=20, max_length=400)
    platform: str = Field("android", pattern=r"^(android|ios|web)$")


@router.post("/push/register")
def push_register(body: PushRegisterIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    """The phone app registers its Firebase token after the user allows notifications."""
    from models.db_models import PushDevice
    dev = db.query(PushDevice).filter(PushDevice.token == body.token).first()
    if dev is None:
        dev = PushDevice(user_id=user.id, token=body.token, platform=body.platform)
        db.add(dev)
    dev.user_id, dev.last_seen = user.id, now()
    db.commit()
    return {"registered": True}


@router.post("/push/unregister")
def push_unregister(body: PushRegisterIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    from models.db_models import PushDevice
    db.query(PushDevice).filter(PushDevice.token == body.token, PushDevice.user_id == user.id).delete()
    db.commit()
    return {"registered": False}


@router.post("/me/avatar", response_model=UserOut)
@limiter.limit("10/minute")
async def upload_avatar(request: Request, file: UploadFile = File(...), db: Session = Depends(get_db),
                        user: User = Depends(get_current_user)) -> User:
    """Profile picture: any JPG/PNG/WebP up to 5 MB; stored as a 256 px square JPEG with the metadata removed."""
    import io

    from PIL import Image, ImageOps
    data = await file.read(5 * 1024 * 1024 + 1)
    if len(data) > 5 * 1024 * 1024:
        raise AuthError(413, "too_large", "The picture must be smaller than 5 MB.")
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
        img = ImageOps.fit(img.convert("RGB"), (256, 256), Image.Resampling.LANCZOS)
    except Exception:  # noqa: BLE001
        raise AuthError(400, "invalid_image", "That file is not a picture we can read (use JPG, PNG or WebP).") from None
    folder = settings.STATIC_DIR / "avatars"
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{secrets.token_urlsafe(12)}.jpg"
    img.save(folder / name, "JPEG", quality=88)
    _remove_avatar(user)
    user.avatar_path = f"/static/avatars/{name}"
    db.commit()
    return user


def _remove_avatar(user: User) -> None:
    if user.avatar_path and user.avatar_path.startswith("/static/avatars/"):
        (settings.STATIC_DIR / "avatars" / user.avatar_path.rsplit("/", 1)[-1]).unlink(missing_ok=True)


@router.delete("/me/avatar", response_model=UserOut)
def delete_avatar(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> User:
    _remove_avatar(user)
    user.avatar_path = None
    db.commit()
    return user


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)) -> User:
    return user


class NotMeIn(BaseModel):
    token: str = Field(..., max_length=1000)


@router.post("/not-me")
@limiter.limit("10/hour")
def not_me(body: NotMeIn, request: Request, db: Session = Depends(get_db)) -> dict:
    """"This wasn't me" from the new-country e-mail: sign out everywhere and send a password-reset e-mail."""
    from services import geo_alert
    uid = geo_alert.read_not_me(body.token)
    user = db.get(User, uid) if uid else None
    if user is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This link is not valid any more. Sign in and change your password.")
    n = revoke_sessions(db, user.id)
    send_reset(db, user)
    audit(db, request, "auth.not_me", user, details={"sessions_signed_out": n})
    return {"signed_out": n, "reset_sent": True}


@router.patch("/me", response_model=UserOut)
def update_me(body: ProfileUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> User:
    for k, v in body.model_dump(exclude_none=True).items():
        if k in ("allergies", "emergency_contact"):
            v = v.strip() or None          # an empty field clears it
        setattr(user, k, v)
    db.commit()
    return user


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
@limiter.limit("5/minute")
def change_password(request: Request, body: PasswordChange, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)) -> None:
    if not verify_password(body.current_password, user.hashed_password):
        raise AuthError(400, "wrong_password", "Current password is incorrect")
    policy_service.check_password(body.new_password)
    user.hashed_password = hash_password(body.new_password)
    user.password_changed_at = now()
    db.commit()
    revoke_sessions(db, user.id, except_id=current_session_id(request))  # sign out other devices
    mfa_service.revoke_trusted(db, user.id)
    audit(db, request, "auth.password_change", user)
    email_service.send(email_service.password_changed_email(user.email, user.full_name))


# ------------------------------------------------------------------ Google sign-in (optional)
GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo"


def _google_redirect_uri() -> str:
    return f"{settings.PUBLIC_URL}{settings.API_PREFIX}/auth/google/callback"


def _google_account(db: Session, request: Request, sub: str, email: str, name: str) -> User:
    """The account for a Google sign-in: found by Google id or e-mail, linked, or created as a patient account."""
    user = db.query(User).filter(User.google_sub == sub).first() or db.query(User).filter(User.email == email).first()
    if user is None:
        policy_service.check_signup_domain(email)
        user = User(email=email, full_name=(name or email.split("@")[0])[:120], role="patient",
                    hashed_password=hash_password(secrets.token_urlsafe(32)), email_verified=True,
                    email_verified_at=now(), google_sub=sub)
        db.add(user)
        db.flush()
        audit(db, request, "auth.register", user, details={"method": "google"})
    elif user.google_sub is None:
        user.google_sub = sub  # link: Google has verified the same address
        if not user.email_verified:
            user.email_verified, user.email_verified_at = True, now()
    return user


class GoogleIdTokenIn(BaseModel):
    id_token: str = Field(min_length=20, max_length=4096)


@router.post("/google/idtoken", response_model=AuthOut | MfaChallenge)
@limiter.limit(LIMIT)
def google_idtoken(request: Request, response: Response, body: GoogleIdTokenIn, db: Session = Depends(get_db)):
    """Phone app: sign in (or sign up as a patient) with the Google account chosen on the phone."""
    from services import google_signin
    if not google_signin.app_enabled():
        raise AuthError(404, "not_configured", "Google sign-in is not set up on this server yet.")
    if _no_users():
        raise AuthError(409, "setup_required", "Create the first (administrator) account first.")
    try:
        info = google_signin.verify_id_token(body.id_token)
    except google_signin.GoogleTokenError as e:
        raise AuthError(401, "google_failed", str(e)) from e
    user = _google_account(db, request, info["sub"], info["email"], info["name"])
    if not user.is_active:
        raise AuthError(403, "account_disabled", "This account is disabled.")
    db.commit()
    if mfa_service.methods(user) and not mfa_service.is_trusted(db, user, request):
        audit(db, request, "auth.login", user, outcome="mfa_required", details={"method": "google"})
        return _challenge(db, user, "google")
    issued = start_session(db, user, request, response, method="google")
    audit(db, request, "auth.login", user, details={"method": "google_app"})
    return _auth_out(user, issued)


# Phone app, browser sign-in: Android's account picker needs the app's signing key registered with Google. When it is
# not (or fails), the app opens /auth/google/login?app=<secret> in the phone's browser and asks /auth/google/app-claim
# with the same secret until the browser sign-in has finished. The browser itself is not signed in.
_APP_PENDING: dict[str, tuple] = {}     # sha256(secret) -> (user id, created)
_APP_TTL = 300


def _app_key(secret_: str) -> str:
    import hashlib
    return hashlib.sha256(secret_.encode()).hexdigest()


def _app_prune() -> None:
    cut = time.monotonic() - _APP_TTL
    for k in [k for k, (_, t) in _APP_PENDING.items() if t < cut]:
        _APP_PENDING.pop(k, None)


def _app_done_page(ok: bool, text: str) -> HTMLResponse:
    title = "Signed in" if ok else "Google sign-in failed"
    colour = "#FF4F1A" if ok else "#ef4444"
    return HTMLResponse(f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title><style>body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0b0c;color:#fff;
font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px}}.b{{width:76px;height:76px;border-radius:24px;background:{colour};
display:flex;align-items:center;justify-content:center;margin:0 auto 18px;font-size:38px}}p{{color:rgba(255,255,255,.65)}}</style></head>
<body><main><div class="b">{'&#10003;' if ok else '!'}</div><h1>{title}</h1><p>{html_escape(text)}</p></main></body></html>""")


@router.get("/google/login", include_in_schema=False)
def google_login(app: str | None = Query(None, min_length=32, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")) -> RedirectResponse:
    from services import google_signin
    if not google_signin.web_enabled():
        if app:
            return _app_done_page(False, "Google sign-in in the browser is not set up on this server (an administrator adds the "
                                         "Google client secret in Admin panel → Google sign-in).")
        raise AuthError(404, "not_configured", "Google sign-in is not configured")
    if app and not settings.PUBLIC_URL.startswith("https://"):
        return _app_done_page(False, "Google sign-in in the phone's browser needs the server's public https address "
                                     "(PUBLIC_URL). Google refuses local addresses. Use the Google button in the app "
                                     "after an administrator registers the app in Google Cloud (Admin panel > Google sign-in).")
    state = secrets.token_urlsafe(24) + (".app" if app else "")
    q = urlencode({"client_id": google_signin.client_id(), "redirect_uri": _google_redirect_uri(), "response_type": "code",
                   "scope": "openid email profile", "state": state, "prompt": "select_account"})
    r = RedirectResponse(f"{GOOGLE_AUTH}?{q}", status_code=302)
    # Lax so the cookie comes back on the top-level redirect from accounts.google.com
    r.set_cookie(OAUTH_STATE_COOKIE, state, max_age=600, httponly=True, secure=settings.COOKIE_SECURE, samesite="lax",
                 path=f"{settings.API_PREFIX}/auth/google")
    if app:
        r.set_cookie(OAUTH_APP_COOKIE, app, max_age=600, httponly=True, secure=settings.COOKIE_SECURE, samesite="lax",
                     path=f"{settings.API_PREFIX}/auth/google")
    return r


class GoogleAppClaimIn(BaseModel):
    secret: str = Field(min_length=32, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")


@router.post("/google/app-claim")
@limiter.limit("90/minute")
def google_app_claim(request: Request, response: Response, body: GoogleAppClaimIn, db: Session = Depends(get_db)):
    """Phone app: finish a Google sign-in done in the phone's browser. {"pending": true} until it is done."""
    _app_prune()
    got = _APP_PENDING.pop(_app_key(body.secret), None)
    if got is None:
        return {"pending": True}
    user = db.get(User, got[0])
    if user is None or not user.is_active:
        raise AuthError(403, "account_disabled", "This account is disabled.")
    if mfa_service.methods(user) and not mfa_service.is_trusted(db, user, request):
        audit(db, request, "auth.login", user, outcome="mfa_required", details={"method": "google_browser"})
        return _challenge(db, user, "google")
    issued = start_session(db, user, request, response, method="google")
    audit(db, request, "auth.login", user, details={"method": "google_browser"})
    return _auth_out(user, issued)


@router.get("/google/callback", include_in_schema=False)
def google_callback(request: Request, code: str = "", state: str = "", error: str = "",
                    db: Session = Depends(get_db)) -> RedirectResponse:
    from services import google_signin
    app_secret = request.cookies.get(OAUTH_APP_COOKIE) if state.endswith(".app") else None
    if app_secret:   # started from the phone app: the result goes back to the app, not to this browser
        fail = lambda reason: _app_done_page(False, {"google_email_unverified": "Google has not verified this e-mail address.",  # noqa: E731
                                                     "account_disabled": "This account is disabled."}.get(reason, "Please go back to SkinFair and try again."))
    else:
        fail = lambda reason: RedirectResponse(f"/login?error={reason}", status_code=302)  # noqa: E731
    if not google_signin.web_enabled():
        return fail("google_not_configured")
    expected = request.cookies.get(OAUTH_STATE_COOKIE)
    if error or not code or not expected or not secrets.compare_digest(expected, state):
        return fail("google_failed")
    try:
        with httpx.Client(timeout=15) as c:
            tok = c.post(GOOGLE_TOKEN, data={"code": code, "client_id": google_signin.client_id(),
                                             "client_secret": google_signin.client_secret(),
                                             "redirect_uri": _google_redirect_uri(), "grant_type": "authorization_code"})
            tok.raise_for_status()
            info = c.get(GOOGLE_USERINFO, headers={"Authorization": f"Bearer {tok.json()['access_token']}"})
            info.raise_for_status()
            info = info.json()
    except (httpx.HTTPError, KeyError, ValueError):
        log.exception("google sign-in failed")
        return fail("google_failed")
    if not info.get("email") or not info.get("email_verified"):
        return fail("google_email_unverified")
    user = _google_account(db, request, str(info["sub"]), info["email"].lower(), info.get("name") or "")
    if not user.is_active:
        return fail("account_disabled")
    db.commit()
    if app_secret:
        _app_prune()
        _APP_PENDING[_app_key(app_secret)] = (user.id, time.monotonic())
        r = _app_done_page(True, "Go back to the SkinFair app: it finishes signing you in by itself.")
        r.delete_cookie(OAUTH_STATE_COOKIE, path=f"{settings.API_PREFIX}/auth/google")
        r.delete_cookie(OAUTH_APP_COOKIE, path=f"{settings.API_PREFIX}/auth/google")
        return r
    if mfa_service.methods(user) and not mfa_service.is_trusted(db, user, request):  # 2FA still applies after Google
        if "email" in mfa_service.methods(user) and "totp" not in mfa_service.methods(user):
            mfa_service.send_code(db, user)
        r = RedirectResponse("/login?mfa=1&methods=" + ",".join(mfa_service.methods(user)), status_code=302)
        r.set_cookie(MFA_COOKIE, tf.mfa_token(user.id, "google"), max_age=300, httponly=True, secure=settings.COOKIE_SECURE,
                     samesite="lax", path=f"{settings.API_PREFIX}/auth/2fa")
        r.delete_cookie(OAUTH_STATE_COOKIE, path=f"{settings.API_PREFIX}/auth/google")
        audit(db, request, "auth.login", user, outcome="mfa_required", details={"method": "google"})
        return r
    r = RedirectResponse("/", status_code=302)
    start_session(db, user, request, r, method="google")
    r.delete_cookie(OAUTH_STATE_COOKIE, path=f"{settings.API_PREFIX}/auth/google")
    audit(db, request, "auth.login", user, details={"method": "google"})
    return r


@router.get("/csrf")
def csrf(request: Request) -> dict:
    """Current CSRF token (the SPA also reads it from the sf_csrf cookie)."""
    return {"csrf_token": request.cookies.get(CSRF_COOKIE)}


# ------------------------------------------------------------------ two-factor management
@router.get("/2fa")
def twofa_status(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    return {"enabled": user.totp_enabled, "email_enabled": user.email_2fa_enabled,
            "recovery_codes_left": len(user.recovery_codes or []), "policy_required": mfa_service.policy_requires(user),
            "methods": mfa_service.methods(user), "trusted_devices": mfa_service.trusted_list(db, user),
            "email_hint": mfa_service.mask_email(user.email)}


@router.post("/2fa/email/setup")
@limiter.limit("5/minute")
def email2fa_setup(request: Request, body: PasswordConfirm, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)) -> dict:
    """Step 1 of turning on e-mail codes: confirm the password; a code is sent to prove the address works."""
    if not verify_password(body.password, user.hashed_password):
        raise AuthError(400, "wrong_password", "Current password is incorrect")
    wait = mfa_service.send_code(db, user)
    if wait:
        raise AuthError(429, "resend_wait", f"Please wait {wait} seconds before requesting another code.")
    return {"sent": True, "email_hint": mfa_service.mask_email(user.email), "resend_in": mfa_service.RESEND_SECONDS}


@router.post("/2fa/email/enable")
@limiter.limit("10/minute")
def email2fa_enable(request: Request, body: TotpCode, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)) -> dict:
    result = mfa_service.verify_code(db, user, body.code)
    if result != "ok":
        raise AuthError(400, "invalid_2fa_code", {"expired": "The code expired. Send a new one.",
                                                  "too_many": "Too many wrong codes. Send a new one."}.get(result, "That code is not valid."))
    user.email_2fa_enabled = True
    codes = None
    if not user.recovery_codes:
        codes, user.recovery_codes = tf.new_recovery_codes()
    db.commit()
    audit(db, request, "auth.2fa_email_enable", user)
    email_service.send(email_service.security_notice_email(user.email, user.full_name, "Sign-in codes by e-mail turned on",
                                                           "Signing in now needs a code that we e-mail to you."))
    return {"recovery_codes": codes}


@router.post("/2fa/email/disable", response_model=MessageOut)
@limiter.limit("5/minute")
def email2fa_disable(request: Request, body: PasswordConfirm, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)) -> MessageOut:
    if not verify_password(body.password, user.hashed_password):
        raise AuthError(400, "wrong_password", "Current password is incorrect")
    user.email_2fa_enabled = False
    if not user.totp_enabled:
        user.recovery_codes = None
    db.commit()
    audit(db, request, "auth.2fa_email_disable", user)
    note = " Your organisation still requires e-mail codes at sign-in." if mfa_service.policy_requires(user) and not user.totp_enabled else ""
    return MessageOut(message="Sign-in codes by e-mail are off." + note)


@router.delete("/2fa/trusted/{did}", status_code=status.HTTP_204_NO_CONTENT)
def forget_device(did: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> None:
    mfa_service.revoke_trusted(db, user.id, did)
    audit(db, request, "auth.trusted_device_revoke", user, target_id=did)


@router.delete("/2fa/trusted", status_code=status.HTTP_204_NO_CONTENT)
def forget_all_devices(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> None:
    mfa_service.revoke_trusted(db, user.id)
    audit(db, request, "auth.trusted_device_revoke", user, details={"all": True})


@router.post("/2fa/setup")
@limiter.limit("10/minute")
def twofa_setup(request: Request, body: PasswordConfirm, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)) -> dict:
    """Start enrolment: needs the current password; returns the QR code and the manual key (shown once)."""
    if user.totp_enabled:
        raise AuthError(409, "already_enabled", "Two-factor authentication is already on.")
    if not verify_password(body.password, user.hashed_password):
        raise AuthError(400, "wrong_password", "Current password is incorrect")
    secret = tf.new_secret()
    user.totp_pending_secret = tf.encrypt(secret)
    db.commit()
    uri = tf.otpauth_uri(secret, user.email)
    return {"secret": " ".join(secret[i:i + 4] for i in range(0, len(secret), 4)), "otpauth_uri": uri, "qr_svg": tf.qr_svg(uri)}


@router.post("/2fa/enable")
@limiter.limit("10/minute")
def twofa_enable(request: Request, body: TotpCode, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)) -> dict:
    secret = tf.decrypt(user.totp_pending_secret)
    if not secret:
        raise AuthError(400, "no_pending_setup", "Start the set-up again.")
    step = tf.verify_code(secret, body.code, None)
    if step is None:
        audit(db, request, "auth.2fa_enable", user, outcome="failure")
        raise AuthError(400, "invalid_2fa_code", "That code is not valid. Check the time on your phone and try again.")
    codes, hashes = tf.new_recovery_codes()
    user.totp_secret, user.totp_pending_secret, user.totp_enabled = user.totp_pending_secret, None, True
    user.totp_last_step, user.recovery_codes = step, hashes
    db.commit()
    revoke_sessions(db, user.id, except_id=current_session_id(request))
    audit(db, request, "auth.2fa_enable", user)
    email_service.send(email_service.security_notice_email(user.email, user.full_name, "Two-factor authentication turned on",
                                                           "Signing in now needs a code from your authenticator app."))
    return {"recovery_codes": codes}


@router.post("/2fa/disable", response_model=MessageOut)
@limiter.limit("5/minute")
def twofa_disable(request: Request, body: TotpDisable, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)) -> MessageOut:
    if not user.totp_enabled:
        raise AuthError(409, "not_enabled", "Two-factor authentication is not on.")
    if not verify_password(body.password, user.hashed_password):
        raise AuthError(400, "wrong_password", "Current password is incorrect")
    _check_second_factor(db, user, body.code, body.code)
    user.totp_enabled, user.totp_secret, user.totp_last_step = False, None, None
    if not user.email_2fa_enabled:
        user.recovery_codes = None
    db.commit()
    audit(db, request, "auth.2fa_disable", user)
    email_service.send(email_service.security_notice_email(user.email, user.full_name, "Two-factor authentication turned off",
                                                           "If this was not you, reset your password now."))
    return MessageOut(message="Two-factor authentication is off.")


@router.post("/2fa/recovery-codes")
@limiter.limit("5/minute")
def twofa_new_codes(request: Request, body: TotpCode, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)) -> dict:
    if not (user.totp_enabled or user.email_2fa_enabled):
        raise AuthError(409, "not_enabled", "Two-factor authentication is not on.")
    _check_second_factor(db, user, body.code, None)
    codes, user.recovery_codes = tf.new_recovery_codes()
    db.commit()
    audit(db, request, "auth.2fa_recovery_codes", user)
    return {"recovery_codes": codes}


@router.get("/activity")
def my_activity(limit: int = 30, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[dict]:
    """The signed-in user's own security events (sign-ins, password and 2FA changes)."""
    from models.db_models import AuditLog
    rows = (db.query(AuditLog).filter(AuditLog.user_id == user.id, AuditLog.action.like("auth.%"))
            .order_by(AuditLog.created_at.desc()).limit(max(1, min(limit, 100))).all())
    return [{"action": r.action, "outcome": r.outcome, "ip": r.ip, "device": device_label(r.user_agent),
             "created_at": r.created_at, "details": r.details} for r in rows]


class RoleRequestIn(BaseModel):
    role: Literal["clinician", "researcher"] | None = None   # None: withdraw the request


@router.post("/me/role-request")
@limiter.limit("5/minute")
def request_role(request: Request, body: RoleRequestIn, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)) -> dict:
    """A patient asks for a clinician / researcher account (or withdraws the request). A super admin decides."""
    if user.role != "patient":
        raise HTTPException(status.HTTP_409_CONFLICT, "Only patient accounts can ask for another account type")
    user.requested_role = body.role
    user.role_requested_at = now() if body.role else None
    db.commit()
    audit(db, request, "auth.role_request", user, details={"role": body.role})
    if body.role:
        from services.role_requests import notify_super_admins
        notify_super_admins(db, user)
    return {"requested_role": user.requested_role}


@router.get("/device-status")
def device_status(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    """Phone app: is this phone approved yet? (pending until an administrator approves it)"""
    sess = db.get(UserSession, request.state.session_id)
    pending = bool(sess and sess.approval == "pending")
    return {"status": "pending" if pending else "approved", "pair_code": sess.pair_code if pending else None}
