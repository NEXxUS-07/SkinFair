"""Authentication core.

* Passwords: bcrypt (cost 12). Plain passwords are never stored or logged.
* Access token: short-lived JWT (``ACCESS_TOKEN_EXPIRE_MINUTES``, default 15) carrying the session id.
* Refresh token: opaque random string, rotated on every refresh, stored only as a SHA-256 hash.
  Presenting an already-rotated refresh token revokes the whole session (token-theft detection).
* Browsers get both tokens as ``httpOnly`` cookies (``Secure`` + ``SameSite=Strict``) plus a readable CSRF cookie
  for the double-submit check in ``security.py``. API clients can use ``Authorization: Bearer`` instead.
* E-mail tokens (verify / reset) are single-use, hashed, and expire (reset: 15 minutes).
* Brute-force protection: after ``LOCKOUT_THRESHOLD`` failed passwords the account is locked for ``LOCKOUT_MINUTES``.
"""
from __future__ import annotations

import hashlib
import logging
import re
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import Depends, HTTPException, Request, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from jwt import PyJWTError as JWTError
from sqlalchemy import update
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from models.db_models import AuthToken, KnownDevice, User, UserSession
from services import email_service

log = logging.getLogger("skinfair.auth")
ALGORITHM = "HS256"
ACCESS_COOKIE, REFRESH_COOKIE, CSRF_COOKIE, DEVICE_COOKIE = "sf_access", "sf_refresh", "sf_csrf", "sf_device"
REFRESH_PATH = f"{settings.API_PREFIX}/auth"
bearer = HTTPBearer(auto_error=False)
_DUMMY_HASH = bcrypt.hashpw(b"timing-equaliser", bcrypt.gensalt(12)).decode()


def now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(d: datetime | None) -> datetime | None:
    """SQLite returns naive datetimes; treat them as UTC."""
    return d.replace(tzinfo=timezone.utc) if d is not None and d.tzinfo is None else d


class AuthError(HTTPException):
    """HTTPException with a machine-readable code, rendered as {"error": {"code", "message"}}."""

    def __init__(self, status_code: int, code: str, message: str, headers: dict | None = None):
        super().__init__(status_code, message, headers)
        self.code = code


# ------------------------------------------------------------------ passwords
def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode()[:72], bcrypt.gensalt(12)).decode()


def verify_password(password: str, hashed: str | None) -> bool:
    try:
        return bcrypt.checkpw(password.encode()[:72], (hashed or _DUMMY_HASH).encode()) and hashed is not None
    except ValueError:
        return False


def sha256(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


# ------------------------------------------------------------------ devices
def device_label(ua: str | None) -> str:
    ua = ua or ""
    browser = next((b for p, b in ((r"Edg/", "Edge"), (r"OPR/|Opera", "Opera"), (r"SkinFairDesktop|Electron", "Desktop app"),
                                   (r"Firefox/", "Firefox"), (r"Chrome/", "Chrome"), (r"Safari/", "Safari")) if re.search(p, ua)),
                   "Browser" if ua.startswith("Mozilla") else "API client")
    os_ = next((o for p, o in ((r"iPhone|iPad", "iOS"), (r"Android", "Android"), (r"Windows", "Windows"),
                               (r"Mac OS X|Macintosh", "macOS"), (r"CrOS", "ChromeOS"), (r"Linux", "Linux")) if re.search(p, ua)), "")
    return f"{browser} on {os_}" if os_ else browser


def client_ip(request: Request) -> str | None:
    from netutil import real_ip
    return real_ip(request) or None


def _device_id(request: Request, response: Response) -> str:
    # the phone app sends its own stable id (it does not use cookies); browsers get a long-lived cookie
    did = request.headers.get("x-device-id") or request.cookies.get(DEVICE_COOKIE)
    if not did or not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", did):
        did = secrets.token_urlsafe(24)
        response.set_cookie(DEVICE_COOKIE, did, max_age=400 * 24 * 3600, httponly=True, secure=settings.COOKIE_SECURE,
                            samesite="lax", path="/", domain=settings.COOKIE_DOMAIN)
    return did


def _remember_device(db: Session, user: User, device_id: str, request: Request) -> bool:
    """Record the device; return True when it is new for a user who already had other devices."""
    h = sha256(f"{user.id}:{device_id}")
    known = db.query(KnownDevice).filter_by(user_id=user.id, device_hash=h).first()
    if known:
        known.last_seen, known.last_ip = now(), client_ip(request)
        return False
    had_devices = db.query(KnownDevice).filter_by(user_id=user.id).count() > 0
    db.add(KnownDevice(user_id=user.id, device_hash=h, label=device_label(request.headers.get("user-agent")),
                       last_ip=client_ip(request)))
    return had_devices


# ------------------------------------------------------------------ tokens
def create_access_token(user: User, session_id: uuid.UUID) -> tuple[str, int]:
    ttl = settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    t = now()
    payload = {"sub": str(user.id), "role": user.role, "sid": str(session_id), "typ": "access",
               "iat": int(t.timestamp()), "exp": t + timedelta(seconds=ttl), "jti": secrets.token_hex(8)}
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=ALGORITHM), ttl


@dataclass
class Issued:
    access_token: str
    refresh_token: str
    csrf_token: str
    expires_in: int
    session: UserSession


def _set_cookies(response: Response, issued: Issued) -> None:
    common = {"httponly": True, "secure": settings.COOKIE_SECURE, "samesite": "strict", "domain": settings.COOKIE_DOMAIN}
    response.set_cookie(ACCESS_COOKIE, issued.access_token, max_age=issued.expires_in, path="/", **common)
    response.set_cookie(REFRESH_COOKIE, issued.refresh_token, max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
                        path=REFRESH_PATH, **common)
    # readable by JS so the SPA can echo it in the X-CSRF-Token header (double-submit cookie)
    response.set_cookie(CSRF_COOKIE, issued.csrf_token, max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400, path="/",
                        httponly=False, secure=settings.COOKIE_SECURE, samesite="strict", domain=settings.COOKIE_DOMAIN)


def clear_cookies(response: Response) -> None:
    for name, path in ((ACCESS_COOKIE, "/"), (REFRESH_COOKIE, REFRESH_PATH), (CSRF_COOKIE, "/")):
        response.delete_cookie(name, path=path, domain=settings.COOKIE_DOMAIN, secure=settings.COOKIE_SECURE,
                               samesite="strict")


def start_session(db: Session, user: User, request: Request, response: Response, method: str = "password",
                  set_cookies: bool = True, notify: bool = True) -> Issued:
    """Create a session (device), issue tokens, e-mail a short "signed in successfully" note (if switched on)."""
    device_id = _device_id(request, response)
    new_device = _remember_device(db, user, device_id, request)
    raw_refresh = secrets.token_urlsafe(48)
    sess = UserSession(user_id=user.id, refresh_hash=sha256(raw_refresh), device_id=device_id,
                       user_agent=(request.headers.get("user-agent") or "")[:300], ip=client_ip(request), method=method,
                       expires_at=now() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS if set_cookies else settings.APP_REFRESH_TOKEN_EXPIRE_DAYS))
    from services import device_approval
    from security import token_mode_var
    phone = (not set_cookies) or bool(token_mode_var.get())   # the phone app signs in with tokens, never cookies
    held = device_approval.needs_approval(db, user, sha256(f"{user.id}:{device_id}"), phone=phone, method=method)
    if held:
        sess.approval = "pending"
        sess.pair_code = f"{secrets.randbelow(1_000_000):06d}"   # the phone shows it; the admin types it to approve
    db.add(sess)
    user.last_login = now()
    user.failed_login_count = 0
    user.locked_until = None
    db.flush()
    access, ttl = create_access_token(user, sess.id)
    issued = Issued(access, raw_refresh, secrets.token_urlsafe(24), ttl, sess)
    db.commit()
    if set_cookies:
        _set_cookies(response, issued)
    if held:
        device_approval.notify_admins(db, user, sess)
    if notify and user.notify_login_alerts:
        email_service.send(email_service.login_alert_email(user.email, user.full_name, device_label(sess.user_agent),
                                                           sess.ip, now()))
    log.info("sign-in user=%s method=%s device=%s new_device=%s", user.id, method, device_label(sess.user_agent), new_device)
    if notify and method != "impersonation":
        from services import geo_alert
        geo_alert.check_in_background(user.id, sess.ip, device_label(sess.user_agent))
    return issued


REFRESH_GRACE_S = 90   # phone app: a repeated refresh within this time is a lost answer being retried


def rotate_refresh(db: Session, raw: str, request: Request, response: Response, set_cookies: bool = True) -> tuple[User, Issued]:
    h = sha256(raw)
    sess = db.query(UserSession).filter(UserSession.refresh_hash == h).first()
    retry = False
    if sess is None:
        reused = db.query(UserSession).filter(UserSession.previous_hash == h).first()
        if (not set_cookies and reused and reused.revoked_at is None
                and (now() - _aware(reused.last_used_at)).total_seconds() <= REFRESH_GRACE_S):
            # phone app: the answer to the last refresh never reached it (connection lost mid-request):
            # the same token again within a few seconds is that retry, not theft. Issue a new token.
            sess, retry = reused, True
        else:
            if reused and reused.revoked_at is None:
                # an old token was replayed long after rotation: assume theft, kill the session
                reused.revoked_at = now()
                db.commit()
                log.warning("refresh token reuse detected; session %s revoked", reused.id)
            raise AuthError(401, "invalid_refresh", "Session expired, please sign in again")
    if sess.revoked_at is not None or _aware(sess.expires_at) < now():
        raise AuthError(401, "invalid_refresh", "Session expired, please sign in again")
    # 10.2: a hard limit on how long one sign-in lasts, however often it is used (a stolen device stays useful for less)
    max_days = settings.SESSION_MAX_DAYS if set_cookies else settings.APP_SESSION_MAX_DAYS
    if sess.created_at and (now() - _aware(sess.created_at)).days >= max_days:
        sess.revoked_at = now()
        db.commit()
        raise AuthError(401, "session_max_age", "For your security, please sign in again.")
    from services.policy_service import session_timeout_minutes
    idle = session_timeout_minutes()
    if idle and (now() - _aware(sess.last_used_at)).total_seconds() > idle * 60 + settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60:
        sess.revoked_at = now()
        db.commit()
        raise AuthError(401, "session_timeout", "You were signed out after a period of inactivity. Please sign in again.")
    user = db.get(User, sess.user_id)
    if user is None or not user.is_active:
        raise AuthError(401, "invalid_refresh", "Session expired, please sign in again")
    new_raw = secrets.token_urlsafe(48)
    if retry:   # keep the token the device holds as "previous", so one more retry still works
        sess.refresh_hash, sess.last_used_at = sha256(new_raw), now()
    else:
        sess.previous_hash, sess.refresh_hash, sess.last_used_at = h, sha256(new_raw), now()
    # sliding sign-in: every use keeps the device signed in for another period (the phone app: 90 days)
    sess.expires_at = now() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS if set_cookies else settings.APP_REFRESH_TOKEN_EXPIRE_DAYS)
    sess.ip = client_ip(request)
    access, ttl = create_access_token(user, sess.id)
    issued = Issued(access, new_raw, request.cookies.get(CSRF_COOKIE) or secrets.token_urlsafe(24), ttl, sess)
    db.commit()
    if set_cookies:
        _set_cookies(response, issued)
    return user, issued


def revoke_sessions(db: Session, user_id: uuid.UUID, except_id: uuid.UUID | None = None) -> int:
    q = update(UserSession).where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
    if except_id is not None:
        q = q.where(UserSession.id != except_id)
    n = db.execute(q.values(revoked_at=now())).rowcount
    db.commit()
    return n


# ------------------------------------------------------------------ e-mail tokens
def issue_email_token(db: Session, user: User, purpose: str, raw: str | None = None) -> str:
    ttl = (timedelta(minutes=settings.RESET_TOKEN_EXPIRE_MINUTES) if purpose == "reset_password"
           else timedelta(hours=settings.VERIFY_TOKEN_EXPIRE_HOURS))
    # a new link invalidates earlier unused links for the same purpose
    db.execute(update(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == purpose,
                                       AuthToken.used_at.is_(None)).values(used_at=now()))
    raw = raw or secrets.token_urlsafe(32)
    db.add(AuthToken(user_id=user.id, purpose=purpose, token_hash=sha256(raw), expires_at=now() + ttl))
    db.commit()
    return raw


def check_email_token(db: Session, raw: str, purpose: str) -> AuthToken:
    tok = db.query(AuthToken).filter_by(token_hash=sha256(raw or ""), purpose=purpose).first()
    if tok is None:
        raise AuthError(400, "invalid_token", "This link is invalid. Request a new one.")
    if tok.used_at is not None:
        raise AuthError(400, "token_used", "This link has already been used. Request a new one.")
    if _aware(tok.expires_at) < now():
        raise AuthError(400, "token_expired", "This link has expired. Request a new one.")
    return tok


def consume_email_token(db: Session, raw: str, purpose: str) -> User:
    tok = check_email_token(db, raw, purpose)
    tok.used_at = now()
    user = db.get(User, tok.user_id)
    if user is None or not user.is_active:
        raise AuthError(400, "invalid_token", "This link is invalid. Request a new one.")
    return user


def send_verification(db: Session, user: User) -> None:
    raw = issue_email_token(db, user, "verify_email")
    email_service.send(email_service.verification_email(user.email, user.full_name,
                                                        f"{settings.PUBLIC_URL}/verify-email?token={raw}"))


def reset_code_token(user_id: str, code: str) -> str:
    """The reset secret is a 6-digit code typed into the app (links to the desktop app cannot open on a phone);
    it is bound to the account, so the same code for two accounts never collides."""
    return f"{user_id}:{(code or '').strip()}"


def send_reset(db: Session, user: User) -> None:
    code = f"{secrets.randbelow(10**6):06d}"
    raw = issue_email_token(db, user, "reset_password", reset_code_token(user.id, code))
    email_service.send(email_service.reset_email(user.email, user.full_name,
                                                 f"{settings.PUBLIC_URL}/reset-password?token={raw}", code))


# ------------------------------------------------------------------ login checks
def authenticate(db: Session, email: str, password: str) -> User:
    user = db.query(User).filter(User.email == email.lower().strip()).first()
    if user is None:
        verify_password(password, None)  # same bcrypt cost whether or not the account exists
        raise AuthError(401, "invalid_credentials", "Invalid email or password")
    check_locked(user)
    if not verify_password(password, user.hashed_password):
        raise register_failure(db, user)
    if not user.is_active:
        raise AuthError(403, "account_disabled", "This account has been disabled")
    if verification_required() and not user.email_verified:
        raise AuthError(403, "email_not_verified", "Please verify your e-mail address first. Check your inbox or "
                        "request a new link.")
    return user


def verification_required() -> bool:
    if settings.EMAIL_VERIFICATION_MODE == "off":
        return False
    if settings.EMAIL_VERIFICATION_MODE == "auto":
        return email_service.is_configured()
    return settings.REQUIRE_EMAIL_VERIFICATION


def register_failure(db: Session, user: User) -> AuthError:
    """Count a wrong password or 2FA code; lock the account after LOCKOUT_THRESHOLD. Returns the error to raise."""
    user.failed_login_count = (user.failed_login_count or 0) + 1
    if user.failed_login_count >= settings.LOCKOUT_THRESHOLD:
        user.locked_until = now() + timedelta(minutes=settings.LOCKOUT_MINUTES)
        user.failed_login_count = 0
        db.commit()
        log.warning("account locked after repeated failures: %s", user.id)
        email_service.send(email_service.account_locked_email(user.email, user.full_name, settings.LOCKOUT_MINUTES))
        return AuthError(423, "account_locked", f"Too many failed attempts. Your account is locked for "
                         f"{settings.LOCKOUT_MINUTES} minutes.", {"Retry-After": str(settings.LOCKOUT_MINUTES * 60)})
    db.commit()
    left = settings.LOCKOUT_THRESHOLD - user.failed_login_count
    return AuthError(401, "invalid_credentials",
                     "Invalid email or password" + (f" ({left} attempt{'s' if left > 1 else ''} left)" if left <= 2 else ""))


def check_locked(user: User) -> None:
    locked = _aware(user.locked_until)
    if locked and locked > now():
        mins = max(1, int((locked - now()).total_seconds() // 60) + 1)
        raise AuthError(423, "account_locked", f"Too many failed attempts. Try again in {mins} minute(s) or reset "
                        "your password.", {"Retry-After": str(mins * 60)})


# ------------------------------------------------------------------ dependencies
def _decode(token: str) -> dict:
    data = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
    if data.get("typ") != "access":
        raise JWTError("wrong token type")
    return data


def current_session_id(request: Request) -> uuid.UUID | None:
    return getattr(request.state, "session_id", None)


def get_current_user(request: Request, cred: HTTPAuthorizationCredentials | None = Depends(bearer),
                     db: Session = Depends(get_db)) -> User:
    unauthorized = AuthError(401, "not_authenticated", "Not authenticated", {"WWW-Authenticate": "Bearer"})
    token = cred.credentials if cred else request.cookies.get(ACCESS_COOKIE)
    if not token:
        raise unauthorized
    try:
        data = _decode(token)
        user = db.get(User, uuid.UUID(data["sub"]))
        sid = uuid.UUID(data["sid"])
    except (JWTError, ValueError, TypeError, KeyError):
        raise unauthorized from None
    sess = db.get(UserSession, sid)
    if user is None or not user.is_active or sess is None or sess.revoked_at is not None:
        raise unauthorized
    request.state.session_id = sid
    request.state.user_id = user.id
    if sess.approval:
        from services import device_approval
        if sess.approval == "rejected":
            raise AuthError(401, "device_rejected", "This phone was not approved. Ask your clinic.")
        path = request.url.path.removeprefix(settings.API_PREFIX)
        if not path.startswith(device_approval.WAITING_PATHS):
            raise AuthError(403, "device_pending", "This phone is waiting for your clinic to approve it.")
    if sess.impersonator_id is not None:
        request.state.impersonated_by = sess.impersonator_id
        if request.method in ("POST", "PUT", "PATCH", "DELETE") and not request.url.path.endswith(
                ("/auth/logout", "/auth/impersonation/exit", "/auth/refresh")):
            raise AuthError(403, "read_only", "Read-only view: changes are not allowed while viewing as another user.")
    return user


def feature_required(feature: str):
    """Dependency: the current user's role must be allowed to use this feature (admin console switches)."""
    def dep(user: User = Depends(get_current_user)) -> User:
        from services.settings_service import get
        if user.role not in ADMIN_ROLES and user.role not in get("features").get(feature, [user.role]):
            raise AuthError(403, "feature_disabled", "This feature is turned off for your role by an administrator.")
        return user
    return dep


ADMIN_ROLES = {"admin", "super_admin"}


def is_admin(user: User | None) -> bool:
    return bool(user) and user.role in ADMIN_ROLES


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role not in ADMIN_ROLES:
        raise AuthError(403, "forbidden", "Admin only")
    return user


def require_super_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "super_admin":
        raise AuthError(403, "forbidden", "Super-admin only")
    return user


def ensure_admin(db: Session) -> None:
    """Create the admin from ADMIN_EMAIL / ADMIN_PASSWORD when both are set (servers). Otherwise nothing is created:
    the first person to open the app makes the first account (POST /auth/setup)."""
    if settings.ADMIN_EMAIL and settings.ADMIN_PASSWORD and \
            not db.query(User).filter(User.email == settings.ADMIN_EMAIL.lower()).first():
        db.add(User(email=settings.ADMIN_EMAIL.lower(), full_name=settings.ADMIN_NAME, email_verified=True,
                    email_verified_at=now(), hashed_password=hash_password(settings.ADMIN_PASSWORD), role="admin"))
        db.commit()
    if db.query(User).filter(User.role == "super_admin").first():
        return
    if settings.SUPER_ADMIN_EMAIL:
        email = settings.SUPER_ADMIN_EMAIL.lower()
        u = db.query(User).filter(User.email == email).first()
        if u is None:
            if not settings.SUPER_ADMIN_PASSWORD:
                log.warning("SUPER_ADMIN_EMAIL is set but SUPER_ADMIN_PASSWORD is empty: super-admin not created")
                return
            u = User(email=email, full_name=settings.SUPER_ADMIN_NAME, email_verified=True, email_verified_at=now(),
                     hashed_password=hash_password(settings.SUPER_ADMIN_PASSWORD))
            db.add(u)
        u.role = "super_admin"
    else:  # no super-admin configured: the first admin account becomes super-admin
        u = db.query(User).filter(User.role == "admin").order_by(User.created_at).first()
        if u is None:
            return
        u.role = "super_admin"
    db.commit()
    log.info("super-admin: %s", u.email)
