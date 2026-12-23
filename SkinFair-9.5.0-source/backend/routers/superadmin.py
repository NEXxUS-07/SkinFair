"""Admin console (/admin): user lifecycle, system, backups, security overview, policy and feature switches.

Super-admin only unless marked otherwise. Regular admins can manage ordinary accounts (create, reset password,
sign out) but never see or touch super-admin accounts. Every action is written to the audit log.
"""
from __future__ import annotations

import platform
import secrets
import shutil
import sys
import time
import uuid
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from config import settings
from limiter import limiter
from netutil import real_ip
from database import get_db
from models.db_models import AuditLog, AutomationJob, EmailLog, Prediction, User, UserSession
from services import backup_service, email_service, settings_service
from services.audit_service import audit
from services.auth_service import (REFRESH_COOKIE, AuthError, _aware, _set_cookies, create_access_token,
                                   Issued, hash_password, now, require_admin, require_super_admin, revoke_sessions,
                                   send_reset, sha256)

router = APIRouter(prefix="/admin", tags=["admin console"])
# under /auth because the refresh cookie (needed to return afterwards) is only sent to /api/auth
auth_router = APIRouter(prefix="/auth", tags=["admin console"])
STARTED = time.time()
IMP_RETURN_COOKIE = "sf_imp_return"
IMPERSONATION_MINUTES = 30


def _target(db: Session, uid: uuid.UUID, actor: User) -> User:
    u = db.get(User, uid)
    if u is None or (u.role == "super_admin" and actor.role != "super_admin"):
        raise AuthError(404, "not_found", "User not found")
    return u


# ------------------------------------------------------------------ users
class UserCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=120)
    role: Literal["super_admin", "admin", "clinician", "researcher", "patient"] = "clinician"
    password: str | None = Field(None, min_length=8, max_length=128)  # empty: the user gets a "set password" e-mail
    clinic_id: uuid.UUID | None = None   # super admin only; others create accounts in their own clinic


class ConfirmIn(BaseModel):
    confirm_email: str


class ResetPasswordIn(BaseModel):
    mode: Literal["link", "temporary"] = "link"


# ------------------------------------------------------------------ phones & connections (approval of new phones)
def _phone_row(db: Session, sess: UserSession) -> dict:
    from services.auth_service import device_label
    u = db.get(User, sess.user_id)
    return {"id": str(sess.id), "user": {"id": str(u.id), "name": u.full_name, "email": u.email, "role": u.role,
                                          "avatar_url": u.avatar_path} if u else None,
            "device": device_label(sess.user_agent), "ip": sess.ip, "created_at": sess.created_at,
            "last_used_at": sess.last_used_at, "approval": sess.approval}


def _visible(actor: User, db: Session, sess: UserSession) -> bool:
    if actor.role == "super_admin":
        return True
    u = db.get(User, sess.user_id)
    return bool(u and u.clinic_id == actor.clinic_id)


@router.get("/phones")
def phones(db: Session = Depends(get_db), me: User = Depends(require_admin)) -> dict:
    """Phones waiting for approval, and the phones connected recently (the app signs in with tokens, not cookies)."""
    from services import device_approval
    pend = (db.query(UserSession).filter(UserSession.approval == "pending", UserSession.revoked_at.is_(None))
            .order_by(UserSession.created_at.desc()).limit(100).all())
    conn = (db.query(UserSession).filter(UserSession.approval.is_(None), UserSession.revoked_at.is_(None),
                                         UserSession.user_agent.ilike("%Android%"))
            .order_by(UserSession.last_used_at.desc()).limit(50).all())
    return {"enabled": device_approval.enabled(), "can_change": me.role == "super_admin",
            "pending": [_phone_row(db, x) for x in pend if _visible(me, db, x)],
            "connected": [_phone_row(db, x) for x in conn if _visible(me, db, x)]}


class PairIn(BaseModel):
    code: str = Field(min_length=6, max_length=12)


@router.post("/phones/pair")
@limiter.limit("10/minute")
def pair_phone(body: PairIn, request: Request, db: Session = Depends(get_db), me: User = Depends(require_admin)) -> dict:
    """Approve the phone in front of you: type the 6-digit code it shows (like a Bluetooth pairing code)."""
    code = "".join(ch for ch in body.code if ch.isdigit())
    sess = (db.query(UserSession).filter(UserSession.approval == "pending", UserSession.pair_code == code,
                                         UserSession.revoked_at.is_(None)).first() if len(code) == 6 else None)
    if sess is None or not _visible(me, db, sess):
        audit(db, request, "device.pair_failed", me, outcome="failure")
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No phone is waiting with this code. Check the code on the phone.")
    out = decide_phone(sess.id, PhoneDecision(accept=True), request, db, me)
    u = db.get(User, sess.user_id)
    return {**out, "user": u.full_name if u else None}


class PhoneDecision(BaseModel):
    accept: bool


@router.post("/phones/{sid}")
def decide_phone(sid: uuid.UUID, body: PhoneDecision, request: Request, db: Session = Depends(get_db),
                 me: User = Depends(require_admin)) -> dict:
    from models.db_models import KnownDevice
    from services import device_approval
    sess = db.get(UserSession, sid)
    if sess is None or sess.approval != "pending" or not _visible(me, db, sess):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No phone waiting with this id")
    if body.accept:
        sess.approval, sess.pair_code = None, None
        if sess.device_id:
            kd = db.query(KnownDevice).filter_by(user_id=sess.user_id, device_hash=sha256(f"{sess.user_id}:{sess.device_id}")).first()
            if kd:
                kd.approved_at = now()
    else:
        sess.approval, sess.revoked_at = "rejected", now()
    db.commit()
    audit(db, request, "device.approved" if body.accept else "device.rejected", me, target_type="session", target_id=sess.id,
          details={"user_id": str(sess.user_id)})
    device_approval.notify_user(db, sess, body.accept)
    return {"id": str(sess.id), "accepted": body.accept}


@router.post("/phones/{sid}/disconnect")
def disconnect_phone(sid: uuid.UUID, request: Request, db: Session = Depends(get_db), me: User = Depends(require_admin)) -> dict:
    sess = db.get(UserSession, sid)
    if sess is None or not _visible(me, db, sess):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Phone not found")
    sess.revoked_at = now()
    db.commit()
    audit(db, request, "device.disconnected", me, target_type="session", target_id=sess.id)
    return {"disconnected": True}


class PhonePolicy(BaseModel):
    enabled: bool


@router.put("/phones/settings")
def phones_settings(body: PhonePolicy, request: Request, db: Session = Depends(get_db),
                    me: User = Depends(require_super_admin)) -> dict:
    pol = settings_service.get("security_policy")
    settings_service.set_value(db, "security_policy", {**pol, "approve_new_phones": body.enabled}, me.email)
    audit(db, request, "admin.approve_new_phones", me, details={"enabled": body.enabled})
    return {"enabled": body.enabled}


# ------------------------------------------------------------------ Sign-in with Google
APP_PACKAGE = "ai.skinfair.app"
APP_SHA1 = "02:5E:DE:44:68:55:A0:58:55:7B:54:7F:C5:CD:6E:A8:31:18:04:39"   # the phone app's signing certificate (new key from 9.7)


class GoogleSigninIn(BaseModel):
    client_id: str = Field("", max_length=200)
    client_secret: str | None = Field(None, max_length=200)   # None: keep the saved one; "": remove it


@router.get("/google-signin")
def google_signin_get(_: User = Depends(require_super_admin)) -> dict:
    from services import google_signin
    return {**google_signin.public(), "android_package": APP_PACKAGE, "android_sha1": APP_SHA1,
            "redirect_uri": f"{settings.PUBLIC_URL}{settings.API_PREFIX}/auth/google/callback"}


@router.put("/google-signin")
def google_signin_put(body: GoogleSigninIn, request: Request, db: Session = Depends(get_db),
                      me: User = Depends(require_super_admin)) -> dict:
    from services import crypto, google_signin
    cid = body.client_id.strip()
    if cid and not cid.endswith(".apps.googleusercontent.com"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The client ID ends with .apps.googleusercontent.com")
    cur = settings_service.get("google_signin")
    value = {"client_id": cid, "client_secret_enc": cur.get("client_secret_enc"), "updated": now().isoformat()}
    if body.client_secret is not None:
        value["client_secret_enc"] = crypto.encrypt(body.client_secret.strip()) if body.client_secret.strip() else None
    settings_service.set_value(db, "google_signin", value, me.email)
    audit(db, request, "admin.google_signin_update", me, details={"client_id": cid, "secret_changed": body.client_secret is not None})
    return google_signin_get(me)


# ------------------------------------------------------------------ AI models page
def _core_models() -> list[dict]:
    """The built-in models, with what they do and whether they are running."""
    from services import lesion_detector, model_registry
    from services.ml_service import MLService
    st = MLService.instance().status()
    ens = st.get("ensemble") or {}
    sw = model_registry.config()["switches"]
    return [
        {"id": "main", "name": "EfficientNet-B0 classifier", "role": "Main lesion model (7 types), trained on HAM10000 + synthetic images",
         "loaded": bool(st.get("classifier")), "switch": None, "weight": ens.get("main_weight")},
        {"id": "dino", "name": "DINOv2 classifier", "role": "Ensemble member: a second view of the lesion", "loaded": bool(ens.get("members")),
         "switch": sw["dino"], "weight": (ens.get("members") or [{}])[0].get("weight")},
        {"id": "clip", "name": "CLIP head", "role": "Ensemble member on CLIP image features", "loaded": bool(ens.get("clip_head")),
         "switch": sw["clip"], "weight": (ens.get("clip_head") or {}).get("weight")},
        {"id": "panderm", "name": "PanDerm Base", "role": "Dermatology foundation model (Nature Medicine 2025) + trained head",
         "loaded": bool(st.get("panderm")), "switch": sw["panderm"], "weight": (ens.get("panderm") or {}).get("weight")},
        {"id": "spot_finder", "name": "RF-DETR spot finder", "role": "Draws a box around each lesion in the photo",
         "loaded": lesion_detector.available(), "switch": sw["spot_finder"], "weight": None},
        {"id": "screening", "name": "CLIP photo check", "role": "Checks the photo type first (close-up, skin photo, not skin)",
         "loaded": bool(st.get("screening")), "switch": None, "weight": None},
        {"id": "diffusion", "name": "Synthetic image generator", "role": "Makes training images for rare lesion types",
         "loaded": bool(st.get("diffusion")), "switch": None, "weight": None},
    ]


def _extra_out(m: dict) -> dict:
    from services import model_registry
    return {**{k: m.get(k) for k in ("key", "repo", "name", "enabled", "weight", "credit")},
            "link": f"https://huggingface.co/{m['repo']}", "effective_share": model_registry.shares().get(m["key"], 0.0),
            "trained": model_registry.head_info(m["key"]), **model_registry.status(m["key"])}


@router.get("/ai-models")
def ai_models(_: User = Depends(require_super_admin)) -> dict:
    from services import model_registry
    from services.ml_service import MLService
    ens = MLService.instance().status().get("ensemble") or {}
    return {"core": _core_models(), "extra": [_extra_out(m) for m in model_registry.config()["extra"]],
            "combined": ens.get("combined")}


class SwitchesIn(BaseModel):
    dino: bool | None = None
    clip: bool | None = None
    panderm: bool | None = None
    spot_finder: bool | None = None


@router.put("/ai-models/switches")
def ai_switches(body: SwitchesIn, request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)) -> dict:
    from services import model_registry
    cfg = model_registry.config()
    cfg["switches"].update({k: v for k, v in body.model_dump().items() if v is not None})
    model_registry.save(db, cfg, me.email)
    audit(db, request, "ai.switches", me, details=cfg["switches"])
    return ai_models(me)


class AddModelIn(BaseModel):
    link: str = Field(min_length=3, max_length=300)
    name: str | None = Field(None, max_length=80)
    token: str | None = Field(None, max_length=200)    # Hugging Face read token for gated models: used once, never saved


@router.post("/ai-models/extra", status_code=201)
def ai_add(body: AddModelIn, request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)) -> dict:
    """Add an image-and-text model from its Hugging Face link and start downloading it."""
    from sanitize import clean_text
    from services import model_registry
    try:
        repo = model_registry.parse_link(body.link)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    cfg = model_registry.config()
    key = "medsiglip" if repo.lower() == "google/medsiglip-448" else model_registry.key_for(repo)
    if not any(m["key"] == key for m in cfg["extra"]):
        if len(cfg["extra"]) >= 8:
            raise HTTPException(status.HTTP_409_CONFLICT, "At most 8 extra models. Remove one first.")
        cfg["extra"].append({"key": key, "repo": repo, "name": clean_text(body.name or repo.split("/")[-1], 80), "enabled": True,
                             "weight": 0.0, "credit": f"{repo} (huggingface.co/{repo})"})
        model_registry.save(db, cfg, me.email)
    audit(db, request, "ai.model_add", me, details={"repo": repo})
    model_registry.start_download(key, repo, (body.token or "").strip() or None)
    return next(_extra_out(m) for m in model_registry.config()["extra"] if m["key"] == key)


class DownloadIn(BaseModel):
    token: str | None = Field(None, max_length=200)


@router.post("/ai-models/extra/{key}/download")
def ai_download(key: str, body: DownloadIn, request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)) -> dict:
    from services import model_registry
    m = next((x for x in model_registry.config()["extra"] if x["key"] == key), None)
    if m is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Model not found")
    audit(db, request, "ai.model_download", me, details={"repo": m["repo"]})
    model_registry.start_download(key, m["repo"], (body.token or "").strip() or None)
    return _extra_out(m)


class ExtraIn(BaseModel):
    enabled: bool | None = None
    weight: float | None = Field(None, ge=0.0, le=0.5)


@router.put("/ai-models/extra/{key}")
def ai_update(key: str, body: ExtraIn, request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)) -> dict:
    from services import model_registry
    cfg = model_registry.config()
    m = next((x for x in cfg["extra"] if x["key"] == key), None)
    if m is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Model not found")
    if body.enabled is not None:
        m["enabled"] = body.enabled
    if body.weight is not None:
        m["weight"] = round(body.weight, 2)
    model_registry.save(db, cfg, me.email)
    audit(db, request, "ai.model_update", me, details={"key": key, "enabled": m["enabled"], "weight": m["weight"]})
    return _extra_out(m)


@router.delete("/ai-models/extra/{key}")
def ai_remove(key: str, request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)) -> dict:
    """Remove the model's files (MedSigLIP stays listed so it can be downloaded again; other models are removed)."""
    from services import model_registry
    cfg = model_registry.config()
    model_registry.remove(key)
    if key == "medsiglip":
        for m in cfg["extra"]:
            if m["key"] == key:
                m["weight"] = 0.0
    else:
        cfg["extra"] = [m for m in cfg["extra"] if m["key"] != key]
    model_registry.save(db, cfg, me.email)
    audit(db, request, "ai.model_remove", me, details={"key": key})
    return {"removed": True}


# ------------------------------------------------------------------ clinician / researcher account requests
@router.get("/role-requests")
def role_requests(db: Session = Depends(get_db), _: User = Depends(require_super_admin)) -> list[dict]:
    """Accounts waiting for a super admin: they asked to be a clinician or researcher (super admins only)."""
    rows = db.query(User).filter(User.requested_role.isnot(None)).order_by(User.role_requested_at.desc()).all()
    return [{"id": str(u.id), "email": u.email, "full_name": u.full_name, "role": u.role, "requested_role": u.requested_role,
             "requested_at": u.role_requested_at, "email_verified": u.email_verified, "avatar_url": u.avatar_path} for u in rows]


@router.get("/role-requests/history")
def role_request_history(db: Session = Depends(get_db), _: User = Depends(require_super_admin)) -> list[dict]:
    """The last 30 decisions on account requests (from the audit log), with the person's current role."""
    rows = (db.query(AuditLog).filter(AuditLog.action.in_(["user.role_request_accepted", "user.role_request_rejected"]))
            .order_by(AuditLog.created_at.desc()).limit(30).all())
    out = []
    for a in rows:
        u = db.get(User, uuid.UUID(str(a.target_id))) if a.target_id else None
        out.append({"at": a.created_at, "accepted": a.action.endswith("accepted"), "role": (a.details or {}).get("role"),
                    "by": a.actor_email, "user": {"id": str(u.id), "full_name": u.full_name, "email": u.email, "role": u.role,
                                                  "avatar_url": u.avatar_path} if u else None})
    return out


class RoleDecision(BaseModel):
    accept: bool


@router.post("/role-requests/{uid}")
def decide_role_request(uid: uuid.UUID, body: RoleDecision, request: Request, db: Session = Depends(get_db),
                        me: User = Depends(require_super_admin)) -> dict:
    u = db.get(User, uid)
    if u is None or not u.requested_role:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No request from this account")
    role = u.requested_role
    if body.accept:
        u.role = role
    u.requested_role, u.role_requested_at = None, None
    db.commit()
    audit(db, request, "user.role_request_" + ("accepted" if body.accept else "rejected"), me, target_type="user",
          target_id=u.id, details={"role": role, "email": u.email})
    from services.role_requests import notify_user
    notify_user(db, u, body.accept, role)
    return {"id": str(u.id), "role": u.role, "accepted": body.accept}


@router.post("/users", status_code=201)
def create_user(body: UserCreate, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)) -> dict:
    if body.role == "super_admin" and admin.role != "super_admin":
        raise AuthError(403, "forbidden", "Only a super-admin can create super-admin accounts")
    email = body.email.lower()
    if db.query(User).filter(User.email == email).first():
        raise AuthError(409, "email_taken", "An account with this email already exists")
    if body.password:
        from services.policy_service import check_password
        check_password(body.password)
    u = User(email=email, full_name=body.full_name.strip(), role=body.role, email_verified=True, email_verified_at=now(),
             hashed_password=hash_password(body.password or secrets.token_urlsafe(32)), password_changed_at=now(),
             clinic_id=(body.clinic_id if admin.role == "super_admin" and body.clinic_id else admin.clinic_id))
    db.add(u)
    db.commit()
    if not body.password:
        send_reset(db, u)
    audit(db, request, "admin.user_create", admin, target_type="user", target_id=u.id,
          details={"email": email, "role": body.role, "invite_link": not body.password})
    return {"id": str(u.id), "email": u.email, "invited": not body.password}


@router.delete("/users/{uid}", status_code=204)
def delete_user(uid: uuid.UUID, body: ConfirmIn, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_super_admin)) -> Response:
    u = _target(db, uid, admin)
    if u.id == admin.id:
        raise AuthError(400, "self_delete", "You cannot delete your own account here")
    if body.confirm_email.strip().lower() != u.email:
        raise AuthError(400, "confirm_mismatch", "Type the user's e-mail address to confirm")
    if u.role == "super_admin" and db.query(User).filter(User.role == "super_admin").count() <= 1:
        raise AuthError(400, "last_super_admin", "The last super-admin cannot be deleted")
    from models.db_models import AuthToken, EmailOtp, KnownDevice, Reminder, TrustedDevice
    email, n = u.email, db.query(Prediction).filter(Prediction.user_id == u.id).count()
    # sign-in data goes with the account; analyses are patient records and are kept (shown without a clinician)
    for model in (AuthToken, UserSession, KnownDevice, Reminder, EmailOtp, TrustedDevice):
        db.query(model).filter(model.user_id == u.id).delete(synchronize_session=False)
    db.query(Prediction).filter(Prediction.user_id == u.id).update({Prediction.user_id: None}, synchronize_session=False)
    # 10.0 personal cosmetic records (selfies, 3D scans, product checks) and plans go with the account, photos too.
    # Payment records stay with the gateway (Razorpay/Stripe dashboard); the local copies are removed.
    from models.db_models import FaceScan, PaymentOrder, ProductCheck, Scan3D, Subscription
    from routers.beauty import _remove_file
    for model in (FaceScan, Scan3D):
        for r in db.query(model).filter(model.user_id == u.id).all():
            _remove_file(r.image_path)
    for model in (FaceScan, Scan3D, ProductCheck, Subscription, PaymentOrder):
        db.query(model).filter(model.user_id == u.id).delete(synchronize_session=False)
    db.delete(u)
    db.commit()
    audit(db, request, "admin.user_delete", admin, target_type="user", target_id=uid,
          details={"email": email, "analyses_kept": n})
    return Response(status_code=204)


@router.post("/users/{uid}/reset-password")
def admin_reset_password(uid: uuid.UUID, body: ResetPasswordIn, request: Request, db: Session = Depends(get_db),
                         admin: User = Depends(require_admin)) -> dict:
    u = _target(db, uid, admin)
    out: dict = {"mode": body.mode}
    if body.mode == "temporary":
        temp = f"{secrets.token_urlsafe(9)}#{secrets.randbelow(90) + 10}"
        u.hashed_password, u.password_changed_at = hash_password(temp), now()
        u.failed_login_count, u.locked_until = 0, None
        db.commit()
        revoke_sessions(db, u.id)
        out["temporary_password"] = temp  # shown once to the admin, never stored in plain text
    else:
        send_reset(db, u)
        out["message"] = f"A reset link was e-mailed to {u.email}."
    audit(db, request, "admin.user_reset_password", admin, target_type="user", target_id=u.id,
          details={"email": u.email, "mode": body.mode})
    return out


@router.post("/users/{uid}/sign-out")
def force_sign_out(uid: uuid.UUID, request: Request, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)) -> dict:
    u = _target(db, uid, admin)
    from services.mfa_service import revoke_trusted
    n = revoke_sessions(db, u.id)
    revoke_trusted(db, u.id)
    audit(db, request, "admin.user_sign_out", admin, target_type="user", target_id=u.id,
          details={"email": u.email, "sessions": n})
    return {"sessions_revoked": n}


@auth_router.post("/impersonate/{uid}")
def impersonate(uid: uuid.UUID, request: Request, response: Response, db: Session = Depends(get_db),
                admin: User = Depends(require_super_admin)) -> dict:
    """Read-only "view as": a 30-minute session as the user in which every change is refused."""
    if getattr(request.state, "impersonated_by", None):
        raise AuthError(400, "already_impersonating", "Exit the current view first")
    u = _target(db, uid, admin)
    if u.id == admin.id or not u.is_active:
        raise AuthError(400, "cannot_impersonate", "Choose another, active account")
    back = request.cookies.get(REFRESH_COOKIE)
    if not back:
        raise AuthError(400, "cookie_session_required", "View-as works from the web or desktop app only")
    raw = secrets.token_urlsafe(48)
    sess = UserSession(user_id=u.id, refresh_hash=sha256(raw), user_agent=(request.headers.get("user-agent") or "")[:300],
                       ip=real_ip(request) or None, method="view_as", impersonator_id=admin.id,
                       expires_at=now() + timedelta(minutes=IMPERSONATION_MINUTES))
    db.add(sess)
    db.commit()
    access, ttl = create_access_token(u, sess.id)
    _set_cookies(response, Issued(access, raw, request.cookies.get("sf_csrf") or secrets.token_urlsafe(24), ttl, sess))
    response.set_cookie(IMP_RETURN_COOKIE, back, max_age=IMPERSONATION_MINUTES * 60 + 3600, httponly=True,
                        secure=settings.COOKIE_SECURE, samesite="strict", path=f"{settings.API_PREFIX}/auth",
                        domain=settings.COOKIE_DOMAIN)
    audit(db, request, "admin.impersonate_start", admin, target_type="user", target_id=u.id, details={"email": u.email})
    return {"viewing_as": u.email, "expires_in": IMPERSONATION_MINUTES * 60}


# ------------------------------------------------------------------ system
def _dir_size(p) -> int:
    try:
        return sum(f.stat().st_size for f in p.rglob("*") if f.is_file())
    except OSError:
        return 0


@router.get("/system")
def system(db: Session = Depends(get_db), _: User = Depends(require_super_admin)) -> dict:
    from services.ml_service import MLService
    ml = MLService.instance()
    du = shutil.disk_usage(settings.DATA_DIR)
    data = {name: _dir_size(p) for name, p in (
        ("uploads", settings.STATIC_DIR / "uploads"), ("explanations", settings.STATIC_DIR / "explanations"),
        ("generated", settings.STATIC_DIR / "generated"), ("backups", settings.backup_dir),
        ("outbox", settings.outbox_dir), ("models", settings.MODELS_DIR))}
    if settings.DATABASE_URL.startswith("sqlite"):
        from pathlib import Path
        db_file = Path(settings.DATABASE_URL.replace("sqlite:///", "", 1))
        data["database"] = db_file.stat().st_size if db_file.exists() else 0
    models = []
    for f in sorted(settings.MODELS_DIR.glob("*")) if settings.MODELS_DIR.exists() else []:
        if f.is_file() and f.suffix in (".pth", ".onnx", ".json", ".npz", ".pt"):
            models.append({"name": f.name, "bytes": f.stat().st_size, "modified": f.stat().st_mtime})
    jobs = [{"key": j.key, "enabled": j.enabled, "last_run_at": j.last_run_at, "last_status": j.last_status,
             "next_run_at": j.next_run_at} for j in db.query(AutomationJob).order_by(AutomationJob.key)]
    return {
        "version": settings.APP_VERSION, "env": settings.ENV, "python": sys.version.split()[0],
        "platform": platform.platform(terse=True), "uptime_seconds": int(time.time() - STARTED),
        "database": "sqlite" if settings.DATABASE_URL.startswith("sqlite") else "postgresql",
        "model": {**ml.status(), "version": settings.MODEL_VERSION, "onnx_available": ml.onnx is not None or
                  getattr(ml, "_onnx_parked", None) is not None, "onnx_enabled": settings_service.get("onnx")["enabled"]},
        "models": models, "jobs": jobs,
        "email": {"configured": email_service.is_configured(),
                  "failed": db.query(EmailLog).filter(EmailLog.status == "failed").count(),
                  "retrying": db.query(EmailLog).filter(EmailLog.status == "retrying").count()},
        "disk": {"total": du.total, "used": du.used, "free": du.free, "data": data},
        "counts": {"users": db.query(User).count(), "analyses": db.query(Prediction).count(),
                   "active_sessions": db.query(UserSession).filter(UserSession.revoked_at.is_(None),
                                                                   UserSession.expires_at > now()).count()},
    }


class OnnxIn(BaseModel):
    enabled: bool


@router.put("/system/onnx")
def toggle_onnx(body: OnnxIn, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_super_admin)) -> dict:
    from services.ml_service import MLService
    settings_service.set_value(db, "onnx", {"enabled": body.enabled}, admin.email)
    runtime = MLService.instance().set_onnx(body.enabled)
    audit(db, request, "admin.onnx_toggle", admin, details={"enabled": body.enabled, "runtime": runtime})
    return {"enabled": body.enabled, "runtime": runtime}


@router.get("/logs")
def logs(level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO", q: str | None = Query(None, max_length=100),
         limit: int = Query(300, ge=1, le=1000), _: User = Depends(require_super_admin)) -> list[dict]:
    from security import RING
    order = ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]
    rows = [r for r in RING.records if order.index(r["level"]) >= order.index(level) if r["level"] in order]
    if q:
        rows = [r for r in rows if q.lower() in r["message"].lower() or q.lower() in r["logger"].lower()]
    return list(reversed(rows[-limit:]))


# ------------------------------------------------------------------ backups
class RestoreIn(BaseModel):
    confirm: str


@router.get("/backups")
def backups(_: User = Depends(require_super_admin)) -> dict:
    return {"supported": backup_service.supported(), "items": backup_service.listing(), "keep": settings.BACKUP_KEEP}


@router.post("/backups", status_code=201)
def create_backup(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    try:
        b = backup_service.create()
    except backup_service.BackupError as e:
        raise AuthError(400, "backup_failed", str(e)) from e
    audit(db, request, "admin.backup_create", admin, details={"file": b["name"]})
    return b


@router.get("/backups/{name}")
def download_backup(name: str, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_super_admin)) -> FileResponse:
    try:
        p = backup_service.path(name)
    except backup_service.BackupError as e:
        raise AuthError(404, "not_found", str(e)) from e
    audit(db, request, "admin.backup_download", admin, details={"file": name})
    return FileResponse(p, filename=name, media_type="application/octet-stream")


def _restored(request: Request, admin_email: str, admin_id, details: dict) -> dict:
    from database import SessionLocal
    with SessionLocal() as db2:  # the restored database gets the audit row too
        audit(db2, request, "admin.backup_restore", None, actor_email=admin_email, details=details)
    return {"restored": True, "safety_backup": details.get("safety_backup"),
            "message": "Database restored. Everyone, including you, may need to sign in again."}


@router.post("/backups/{name}/restore")
def restore_backup(name: str, body: RestoreIn, request: Request, admin: User = Depends(require_super_admin)) -> dict:
    if body.confirm != "RESTORE":
        raise AuthError(400, "confirm_mismatch", "Type RESTORE to confirm")
    try:
        safety = backup_service.restore(name=name)
    except backup_service.BackupError as e:
        raise AuthError(400, "restore_failed", str(e)) from e
    return _restored(request, admin.email, admin.id, {"file": name, "safety_backup": safety["name"]})


class CopySettingsIn(BaseModel):
    dir: str = Field("", max_length=500)
    keep: int = Field(14, ge=1, le=365)


@router.get("/backups-copy")
def backup_copy_settings(_: User = Depends(require_super_admin)) -> dict:
    return {"settings": settings_service.get("backup_copy"), "copies": backup_service.copies()}


@router.put("/backups-copy")
def put_backup_copy(body: CopySettingsIn, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_super_admin)) -> dict:
    d = body.dir.strip()
    if d:
        try:
            d = str(backup_service.check_copy_dir(d))
        except backup_service.BackupError as e:
            raise AuthError(422, "bad_folder", str(e)) from e
    out = settings_service.set_value(db, "backup_copy", {"dir": d, "keep": body.keep}, admin.email)
    audit(db, request, "admin.backup_copy_update", admin, details={"dir": d, "keep": body.keep})
    copied = None
    if d and backup_service.supported():   # copy the newest backup now, so the folder is useful at once
        items = [b for b in backup_service.listing() if b["kind"] == "regular"]
        if items:
            copied = backup_service.copy_out(backup_service.path(items[0]["name"]))
    return {"settings": out, "copies": backup_service.copies(), "copied_now": copied}


@router.post("/backups-copy/{name}/restore")
def restore_backup_copy(name: str, body: RestoreIn, request: Request, admin: User = Depends(require_super_admin)) -> dict:
    if body.confirm != "RESTORE":
        raise AuthError(400, "confirm_mismatch", "Type RESTORE to confirm")
    try:
        safety = backup_service.restore_copy(name)
    except backup_service.BackupError as e:
        raise AuthError(400, "restore_failed", str(e)) from e
    return _restored(request, admin.email, admin.id, {"file": name, "from": "copy folder", "safety_backup": safety["name"]})


@router.post("/backups-upload/restore")
async def restore_upload(request: Request, file: UploadFile = File(...), confirm: str = Query(...),
                         admin: User = Depends(require_super_admin)) -> dict:
    if confirm != "RESTORE":
        raise AuthError(400, "confirm_mismatch", "Type RESTORE to confirm")
    data = await file.read(2 * 1024 ** 3)
    try:
        safety = backup_service.restore(data=data)
    except backup_service.BackupError as e:
        raise AuthError(400, "restore_failed", str(e)) from e
    return _restored(request, admin.email, admin.id, {"file": file.filename, "safety_backup": safety["name"]})


# ------------------------------------------------------------------ security overview
@router.get("/security")
def security_overview(days: int = Query(7, ge=1, le=90), db: Session = Depends(get_db),
                      admin: User = Depends(require_admin)) -> dict:
    since = now() - timedelta(days=days)
    hide_super = admin.role != "super_admin"
    failed = (db.query(AuditLog).filter(AuditLog.action.in_(["auth.login", "auth.2fa_verify"]),
                                        AuditLog.outcome == "failure", AuditLog.created_at >= since)
              .order_by(AuditLog.created_at.desc()).limit(200).all())
    by_ip = dict(db.query(AuditLog.ip, func.count()).filter(AuditLog.action == "auth.login", AuditLog.outcome == "failure",
                                                           AuditLog.created_at >= since).group_by(AuditLog.ip).all())
    uq = db.query(User)
    if hide_super:
        uq = uq.filter(User.role != "super_admin")
    locked = [u for u in uq.filter(User.locked_until.isnot(None)).all() if _aware(u.locked_until) > now()]
    sq = (db.query(UserSession, User).join(User, User.id == UserSession.user_id)
          .filter(UserSession.revoked_at.is_(None), UserSession.expires_at > now()))
    if hide_super:
        sq = sq.filter(User.role != "super_admin")
    from services.auth_service import device_label
    sessions = [{"id": str(s.id), "user": u.email, "role": u.role, "device": device_label(s.user_agent), "ip": s.ip,
                 "method": s.method, "created_at": s.created_at, "last_used_at": s.last_used_at,
                 "view_as": s.impersonator_id is not None}
                for s, u in sq.order_by(UserSession.last_used_at.desc()).limit(500).all()]
    with_2fa = uq.filter((User.totp_enabled.is_(True)) | (User.email_2fa_enabled.is_(True))).count()
    return {
        "failed_sign_ins": [{"at": r.created_at, "email": r.actor_email, "ip": r.ip, "reason": (r.details or {}).get("reason"),
                             "action": r.action} for r in failed],
        "failed_by_ip": sorted(({"ip": k or "?", "count": v} for k, v in by_ip.items()), key=lambda d: -d["count"])[:20],
        "locked_accounts": [{"id": str(u.id), "email": u.email, "locked_until": u.locked_until,
                             "failed_attempts": u.failed_login_count} for u in locked],
        "sessions": sessions,
        "two_factor": {"users": uq.count(), "with_2fa": with_2fa},
        "policy": settings_service.get("security_policy"),
    }


@router.delete("/sessions/{sid}", status_code=204)
def revoke_any_session(sid: uuid.UUID, request: Request, db: Session = Depends(get_db),
                       admin: User = Depends(require_admin)) -> Response:
    s = db.get(UserSession, sid)
    if s is None:
        raise AuthError(404, "not_found", "Session not found")
    _target(db, s.user_id, admin)
    s.revoked_at = now()
    db.commit()
    audit(db, request, "admin.session_revoke", admin, target_type="session", target_id=sid,
          details={"user_id": str(s.user_id)})
    return Response(status_code=204)


class PolicyIn(BaseModel):
    require_2fa: Literal["none", "admins", "all"] = "none"
    password_min_length: int = Field(8, ge=8, le=64)
    password_require_symbol: bool = False
    allowed_signup_domains: list[str] = Field(default_factory=list, max_length=50)
    session_timeout_minutes: int = Field(0, ge=0, le=24 * 60)
    breach_check: bool = True


@router.get("/policy")
def get_policy(_: User = Depends(require_admin)) -> dict:
    return settings_service.get("security_policy")


@router.put("/policy")
def put_policy(body: PolicyIn, request: Request, db: Session = Depends(get_db),
               admin: User = Depends(require_super_admin)) -> dict:
    value = body.model_dump()
    value["allowed_signup_domains"] = sorted({d.strip().lower().lstrip("@") for d in body.allowed_signup_domains
                                              if d.strip()})
    before = settings_service.get("security_policy")
    out = settings_service.set_value(db, "security_policy", value, admin.email)
    audit(db, request, "admin.policy_update", admin,
          details={k: {"from": before.get(k), "to": v} for k, v in value.items() if before.get(k) != v})
    return out


# ------------------------------------------------------------------ feature switches
@router.get("/features")
def get_features(_: User = Depends(require_super_admin)) -> dict:
    return {"features": settings_service.FEATURES, "roles": settings_service.ROLES,
            "allowed": settings_service.get("features")}


@router.put("/features")
def put_features(body: dict[str, list[str]], request: Request, db: Session = Depends(get_db),
                 admin: User = Depends(require_super_admin)) -> dict:
    clean = {}
    for k, roles in body.items():
        if k not in settings_service.FEATURES:
            raise AuthError(422, "unknown_feature", f"Unknown feature: {k}")
        clean[k] = sorted({r for r in roles if r in settings_service.ROLES} | {"super_admin", "admin"})
    out = settings_service.set_value(db, "features", {**settings_service.get("features"), **clean}, admin.email)
    audit(db, request, "admin.features_update", admin, details=clean)
    return out


# ------------------------------------------------------------------ rate limits
@router.get("/rate-limits")
def rate_limits(hours: int = Query(24, ge=1, le=168), _: User = Depends(require_super_admin)) -> dict:
    from collections import Counter

    from limiter import limiter
    from main import app
    from security import RATE_EVENTS
    since = time.time() - hours * 3600
    events = [e for e in RATE_EVENTS if e["at"] >= since]
    configured = []
    for top in app.routes:  # FastAPI wraps each included router; read the original router's routes
        inner = getattr(top, "original_router", None)
        for route in (inner.routes if inner else [top]):
            ep = getattr(route, "endpoint", None)
            if ep is None:
                continue
            for lim in limiter._route_limits.get(f"{ep.__module__}.{ep.__name__}", []):
                path = (settings.API_PREFIX if inner else "") + route.path
                configured.append({"path": path, "methods": sorted(getattr(route, "methods", None) or []),
                                   "limit": str(lim.limit)})
    return {
        "enabled": limiter.enabled, "per": "client IP address", "configured": sorted(configured, key=lambda c: c["path"]),
        "blocked_total": len(events),
        "by_path": [{"path": p, "count": c} for p, c in Counter(e["path"] for e in events).most_common(20)],
        "by_ip": [{"ip": p, "count": c} for p, c in Counter(e["ip"] for e in events).most_common(20)],
        "recent": [{**e, "at": e["at"]} for e in list(events)[-100:][::-1]],
    }


# ------------------------------------------------------------------ local AI (Ollama)
class OllamaIn(BaseModel):
    enabled: bool = False
    base_url: str = Field("http://127.0.0.1:11434", max_length=300)
    model: str = Field("", max_length=200)
    vision_model: str = Field("", max_length=200)
    use_for_assistant: bool = True
    use_for_summaries: bool = True
    vision_second_opinion: bool = False


def _check_base_url(url: str) -> str:
    from urllib.parse import urlparse
    u = urlparse(url.strip())
    if u.scheme not in ("http", "https") or not u.hostname:
        raise AuthError(422, "invalid_url", "Use a URL like http://127.0.0.1:11434")
    return url.strip().rstrip("/")


@router.get("/ollama")
def get_ollama(_: User = Depends(require_super_admin)) -> dict:
    from services import ollama_service
    return {"settings": ollama_service.config(), "evaluation": ollama_service.evaluation(),
            "evaluation_status": {k: v for k, v in ollama_service.EVAL_STATE.items() if k != "result"}}


@router.put("/ollama")
def put_ollama(body: OllamaIn, request: Request, db: Session = Depends(get_db),
               admin: User = Depends(require_super_admin)) -> dict:
    value = {**body.model_dump(), "base_url": _check_base_url(body.base_url)}
    out = settings_service.set_value(db, "ollama", value, admin.email)
    audit(db, request, "admin.ollama_update", admin, details={k: v for k, v in value.items()})
    return out


class OllamaTestIn(BaseModel):
    base_url: str = Field("http://127.0.0.1:11434", max_length=300)


@router.post("/ollama/test")
def test_ollama(body: OllamaTestIn, _: User = Depends(require_super_admin)) -> dict:
    from services import ollama_service
    return ollama_service.test_connection(_check_base_url(body.base_url))


class OllamaEvalIn(BaseModel):
    per_class: int = Field(10, ge=2, le=100)
    model: str | None = Field(None, max_length=200)


@router.post("/ollama/evaluate", status_code=202)
def evaluate_ollama(body: OllamaEvalIn, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_super_admin)) -> dict:
    from services import ollama_service
    if not (body.model or ollama_service.config().get("vision_model")):
        raise AuthError(400, "no_vision_model", "Choose a vision model first")
    if not ollama_service.start_evaluation(body.per_class, body.model):
        raise AuthError(409, "busy", "An evaluation is already running")
    audit(db, request, "admin.ollama_evaluate", admin, details=body.model_dump())
    return {"started": True}


# ------------------------------------------------------------------ e-mail alerts to admins
class AlertsIn(BaseModel):
    recipients: list[EmailStr] = Field(default_factory=list, max_length=20)
    new_user: bool = True
    account_locked: bool = True
    sign_in: bool = False
    sign_out: bool = False
    failed_sign_in: bool = False
    user_deleted: bool = True


@router.get("/alerts")
def get_alerts(db: Session = Depends(get_db), _: User = Depends(require_super_admin)) -> dict:
    from services import alert_service
    return {"settings": settings_service.get("alerts"), "effective_recipients": alert_service.recipients(db),
            "mail_configured": email_service.is_configured()}


@router.put("/alerts")
def put_alerts(body: AlertsIn, request: Request, db: Session = Depends(get_db),
               admin: User = Depends(require_super_admin)) -> dict:
    value = {**body.model_dump(), "recipients": sorted({str(r).lower() for r in body.recipients})}
    out = settings_service.set_value(db, "alerts", value, admin.email)
    audit(db, request, "admin.alerts_update", admin, details=value)
    return out


@router.post("/alerts/test")
def test_alert(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from services import alert_service
    to = alert_service.recipients(db)
    for addr in to:
        email_service.send(email_service.Email(
            addr, "[SkinFair] Test alert", email_service._layout("Alerts work", "You will receive account activity "
                                                                    "alerts at this address."), "Alerts work.", None, "alert_test"))
    return {"sent_to": to, "mail_configured": email_service.is_configured()}


# ------------------------------------------------------------------ sign-in / sign-out activity
ACTIVITY_ACTIONS = {
    "auth.login": "sign_in", "auth.logout": "sign_out", "auth.logout_all": "sign_out_all", "auth.session_revoke": "session_ended",
    "admin.session_revoke": "session_ended", "admin.user_sign_out": "forced_sign_out", "auth.register": "account_created",
    "admin.user_create": "account_created", "auth.2fa_verify": "two_step", "auth.password_reset": "password_reset",
    "admin.impersonate_start": "view_as", "admin.impersonate_end": "view_as_end",
}


@router.get("/activity")
def activity(days: int = Query(7, ge=1, le=90), user: str | None = Query(None, max_length=255),
             kind: str | None = Query(None, max_length=30), outcome: Literal["success", "failure"] | None = None,
             page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200), db: Session = Depends(get_db),
             admin: User = Depends(require_admin)) -> dict:
    """Who signed in and out, when, from where; plus who is online now."""
    from services.auth_service import device_label
    since = now() - timedelta(days=days)
    actions = [a for a, k in ACTIVITY_ACTIONS.items() if kind is None or k == kind]
    q = db.query(AuditLog).filter(AuditLog.action.in_(actions), AuditLog.created_at >= since)
    hidden = set()
    if admin.role != "super_admin":
        hidden = {e for (e,) in db.query(User.email).filter(User.role == "super_admin")}
        if hidden:
            q = q.filter(AuditLog.actor_email.notin_(hidden))
    if user:
        q = q.filter(AuditLog.actor_email.ilike(f"%{user.strip()}%"))
    if outcome:
        q = q.filter(AuditLog.outcome == outcome)
    total = q.count()
    rows = q.order_by(AuditLog.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    items = [{"at": r.created_at, "user": r.actor_email, "event": ACTIVITY_ACTIONS.get(r.action, r.action),
              "outcome": r.outcome, "ip": r.ip, "device": device_label(r.user_agent) if r.user_agent else None,
              "method": (r.details or {}).get("method"), "reason": (r.details or {}).get("reason")} for r in rows]

    day_start = now().replace(hour=0, minute=0, second=0, microsecond=0)
    base = db.query(AuditLog).filter(AuditLog.created_at >= day_start)
    online_since = now() - timedelta(days=30)   # narrowed below: live now, or used in the last 5 minutes
    sq = (db.query(UserSession, User).join(User, User.id == UserSession.user_id)
          .filter(UserSession.revoked_at.is_(None), UserSession.expires_at > now(), UserSession.last_used_at >= online_since))
    if admin.role != "super_admin":
        sq = sq.filter(User.role != "super_admin")
    online = {}
    # online = the app is open on a device right now (live connection), or the account was used in the last minutes
    from services import live_service
    live_now = live_service.online_ids()
    recent = now() - timedelta(minutes=5)
    for s_, u in sq.all():
        used = s_.last_used_at
        if used is not None and used.tzinfo is None:
            used = used.replace(tzinfo=recent.tzinfo)
        if str(u.id) not in live_now and (used is None or used < recent):
            continue
        online.setdefault(u.email, {"user": u.email, "name": u.full_name, "role": u.role,
                                    "last_active": s_.last_used_at, "device": device_label(s_.user_agent), "ip": s_.ip})
    # per user: last sign-in and last sign-out
    uq = db.query(User) if admin.role == "super_admin" else db.query(User).filter(User.role != "super_admin")
    people = []
    for u in uq.order_by(User.last_login.desc().nullslast()).limit(200):
        last_out = (db.query(AuditLog.created_at).filter(AuditLog.actor_email == u.email,
                    AuditLog.action.in_(["auth.logout", "auth.logout_all"])).order_by(AuditLog.created_at.desc()).first())
        people.append({"user": u.email, "name": u.full_name, "role": u.role, "last_sign_in": u.last_login,
                       "last_sign_out": last_out[0] if last_out else None, "online": u.email in online,
                       "created_at": u.created_at, "active": u.is_active})
    # charts: per day for the chosen period, new users per week for the last 8 weeks
    start = (now() - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
    per_day = {(start + timedelta(days=i)).date().isoformat(): {"sign_ins": 0, "failed": 0, "sign_outs": 0}
               for i in range(days)}
    for a, o, t in (db.query(AuditLog.action, AuditLog.outcome, AuditLog.created_at)
                    .filter(AuditLog.created_at >= start,
                            AuditLog.action.in_(["auth.login", "auth.2fa_verify", "auth.logout", "auth.logout_all"]))):
        d = per_day.get(_aware(t).date().isoformat())
        if d is None:
            continue
        if a in ("auth.logout", "auth.logout_all"):
            d["sign_outs"] += 1
        elif o == "failure":
            d["failed"] += 1
        elif a == "auth.login":
            d["sign_ins"] += 1
    week0 = (now() - timedelta(days=now().weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    weeks = []
    for i in range(7, -1, -1):
        ws = week0 - timedelta(weeks=i)
        n = db.query(User).filter(User.created_at >= ws, User.created_at < ws + timedelta(weeks=1)).count()
        weeks.append({"week": ws.date().isoformat(), "new_users": n})
    return {
        "daily": [{"day": k, **v} for k, v in per_day.items()], "weekly_new_users": weeks,
        "stats": {
            "sign_ins_today": base.filter(AuditLog.action == "auth.login", AuditLog.outcome == "success").count(),
            "failed_today": base.filter(AuditLog.action.in_(["auth.login", "auth.2fa_verify"]), AuditLog.outcome == "failure").count(),
            "sign_outs_today": base.filter(AuditLog.action.in_(["auth.logout", "auth.logout_all"])).count(),
            "new_users_week": db.query(User).filter(User.created_at >= now() - timedelta(days=7)).count(),
            "online_now": len(online),
        },
        "online": sorted(online.values(), key=lambda o: o["last_active"], reverse=True),
        "people": people, "total": total, "page": page, "items": items,
    }


@router.get("/activity/export")
def activity_export(request: Request, days: int = Query(30, ge=1, le=365), db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    """CSV of sign-ins, sign-outs and failures (with device and IP) for the chosen period."""
    import csv
    import io

    from fastapi.responses import StreamingResponse

    from routers.history import _cell
    from services.auth_service import device_label
    q = db.query(AuditLog).filter(AuditLog.action.in_(list(ACTIVITY_ACTIONS)), AuditLog.created_at >= now() - timedelta(days=days))
    if admin.role != "super_admin":
        hidden = [e for (e,) in db.query(User.email).filter(User.role == "super_admin")]
        if hidden:
            q = q.filter(AuditLog.actor_email.notin_(hidden))
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["time_utc", "user", "event", "outcome", "method", "reason", "device", "ip"])
    rows = q.order_by(AuditLog.created_at.desc()).all()
    for r in rows:
        d = r.details or {}
        w.writerow([_aware(r.created_at).isoformat(), _cell(r.actor_email), ACTIVITY_ACTIONS.get(r.action, r.action), r.outcome,
                    _cell(d.get("method")), _cell(d.get("reason")), _cell(device_label(r.user_agent) if r.user_agent else ""), r.ip or ""])
    audit(db, request, "admin.activity_export", admin, details={"rows": len(rows), "days": days})
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f"attachment; filename=sign-in-activity-{days}d.csv"})


# ------------------------------------------------------------------ push notifications (Firebase)
class PushKeyIn(BaseModel):
    service_account: str = Field(..., min_length=50, max_length=20000)


@router.get("/push")
def get_push(db: Session = Depends(get_db), _: User = Depends(require_super_admin)) -> dict:
    from models.db_models import PushDevice
    from services import push_service
    return {**push_service.public(), "devices": db.query(PushDevice).count()}


@router.put("/push")
def put_push(body: PushKeyIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from services import push_service
    try:
        out = push_service.save_service_account(db, body.service_account, admin.email)
    except push_service.PushError as e:
        raise AuthError(422, "bad_key", str(e)) from e
    audit(db, request, "admin.push_update", admin, details={"project_id": out["project_id"]})
    return out


@router.delete("/push")
def delete_push(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from services import push_service
    out = push_service.clear(db, admin.email)
    audit(db, request, "admin.push_update", admin, details={"cleared": True})
    return out


@router.post("/push/test")
def test_push(db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from services import push_service
    n = push_service.notify_users(db, [admin.id], "SkinFair test", "Push notifications are working.", {"type": "test"})
    return {"sent": n, "message": f"Sent to {n} of your phone(s)." if n else
            "Nothing sent: open the SkinFair phone app, sign in and allow notifications first."}


# ------------------------------------------------------------------ monitoring
@router.get("/monitor")
def monitor(minutes: int = Query(60, ge=10, le=1440), db: Session = Depends(get_db), _: User = Depends(require_admin)) -> dict:
    from services import monitor_service
    return {"health": monitor_service.health(db), "series": monitor_service.series(minutes)}


# ------------------------------------------------------------------ factory reset
class ResetIn(BaseModel):
    confirm: str


@router.post("/delete-patient-records")
def delete_patient_records(body: ResetIn, request: Request, db: Session = Depends(get_db),
                           admin: User = Depends(require_super_admin)) -> dict:
    """Delete every analysis (patient record): photos, results, heat maps, reviews, case chat, share links and follow-up
    reminders. Accounts, settings and mail stay. A safety backup is made first."""
    if body.confirm != "DELETE PATIENT RECORDS":
        raise AuthError(400, "confirm_mismatch", "Type DELETE PATIENT RECORDS to confirm")
    safety = None
    if backup_service.supported():
        try:
            safety = backup_service.create("safety")["name"]
        except backup_service.BackupError as e:
            raise AuthError(400, "backup_failed", f"The safety backup failed, so nothing was deleted: {e}") from e
    from models.db_models import Appointment, CaseMessage, CaseRead, Prediction, Reminder, ShareLink
    n = db.query(Prediction).count()
    db.query(CaseMessage).delete(synchronize_session=False)   # chat on a case is part of the record
    db.query(CaseRead).delete(synchronize_session=False)
    db.query(Appointment).update({Appointment.prediction_id: None}, synchronize_session=False)  # bookings stay
    db.query(ShareLink).delete(synchronize_session=False)
    db.query(Reminder).delete(synchronize_session=False)
    db.query(Prediction).delete(synchronize_session=False)
    db.commit()
    files = 0
    for d in (settings.STATIC_DIR / "uploads", settings.STATIC_DIR / "explanations", settings.DATA_DIR / "chat"):
        for f in d.glob("*") if d.exists() else []:
            if f.is_file():
                f.unlink(missing_ok=True)
                files += 1
    audit(db, request, "admin.delete_patient_records", admin, details={"records": n, "files": files, "safety_backup": safety})
    return {"deleted": n, "files": files, "safety_backup": safety,
            "message": f"{n} patient records deleted. Accounts and settings were kept."}


@router.post("/factory-reset")
def factory_reset(body: ResetIn, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_super_admin)) -> dict:
    """Delete every account, analysis, setting and uploaded picture: the app starts as on a new computer
    ("Create the first account"). A safety backup is made first and kept in the backups folder."""
    if body.confirm != "DELETE EVERYTHING":
        raise AuthError(400, "confirm_mismatch", "Type DELETE EVERYTHING to confirm")
    safety = None
    if backup_service.supported():
        try:
            safety = backup_service.create("safety")["name"]
        except backup_service.BackupError as e:
            raise AuthError(400, "backup_failed", f"The safety backup failed, so nothing was deleted: {e}") from e
    from models.db_models import Base
    who = admin.email
    db.rollback()
    for table in reversed(Base.metadata.sorted_tables):
        db.execute(table.delete())
    db.commit()
    for sub in ("uploads", "explanations", "generated", "avatars"):
        d = settings.STATIC_DIR / sub
        for f in d.glob("*") if d.exists() else []:
            if f.is_file():
                f.unlink(missing_ok=True)
    out_dir = settings.outbox_dir
    for f in out_dir.glob("*") if out_dir.exists() else []:
        f.unlink(missing_ok=True)
    settings_service.clear_cache()
    from services import automation_service
    automation_service.ensure_jobs(db)
    import logging
    logging.getLogger("skinfair").warning("factory reset by %s; safety backup %s", who, safety)
    return {"reset": True, "safety_backup": safety,
            "message": "Everything was deleted. Create the first account to start again."}


# ------------------------------------------------------------------ showcase data
@router.get("/demo-data")
def demo_status(db: Session = Depends(get_db), _: User = Depends(require_super_admin)) -> dict:
    from services import demo_service
    return {"loaded": demo_service.present(db)}


@router.post("/demo-data")
def demo_load(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    """Fill the app with marked sample patients, analyses over time, reviews, a booked check-up and a conversation."""
    from services import demo_service
    try:
        r = demo_service.load(db, admin)
    except ValueError as e:
        raise AuthError(409, "demo_data", str(e)) from e
    audit(db, request, "admin.demo_load", admin, details={"analyses": r["analyses"]})
    return r


@router.delete("/demo-data")
def demo_remove(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    """Remove only the showcase data (patients DEMO-… and the demo patient account). Real data is not touched."""
    from services import demo_service
    r = demo_service.remove(db)
    audit(db, request, "admin.demo_remove", admin, details=r)
    return r


# ------------------------------------------------------------------ data retention
class RetentionIn(BaseModel):
    photos_months: int = Field(0, ge=0, le=240)
    chats_months: int = Field(0, ge=0, le=240)


@router.get("/retention")
def retention_get(_: User = Depends(require_super_admin)) -> dict:
    from services.settings_service import get
    return get("retention")


@router.put("/retention")
def retention_set(body: RetentionIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from services.settings_service import get, set_value
    cfg = {**get("retention"), **body.model_dump()}
    set_value(db, "retention", cfg, admin.email)
    audit(db, request, "admin.retention", admin, details=body.model_dump())
    return cfg


@router.post("/retention/run")
def retention_run(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    """Apply the retention limits now (a safety backup is made first)."""
    from services import retention_service
    try:
        r = retention_service.run(db, admin.email)
    except backup_service.BackupError as e:
        raise AuthError(400, "backup_failed", f"The safety backup failed, so nothing was deleted: {e}") from e
    audit(db, request, "admin.retention_run", admin, details={k: v for k, v in r.items() if k != "reason"})
    return r


# ------------------------------------------------------------------ clinics (several clinics on one server)
class ClinicIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)


class MoveIn(BaseModel):
    clinic_id: uuid.UUID


@router.get("/clinics")
def clinics(db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> list[dict]:
    from models.db_models import Clinic
    q = db.query(Clinic).order_by(Clinic.created_at)
    if admin.role != "super_admin":
        q = q.filter(Clinic.id == admin.clinic_id)
    counts = dict(db.query(User.clinic_id, func.count()).group_by(User.clinic_id).all())
    return [{"id": str(c.id), "name": c.name, "members": counts.get(c.id, 0), "created_at": c.created_at} for c in q.all()]


@router.post("/clinics", status_code=201)
def create_clinic(body: ClinicIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from models.db_models import Clinic
    name = body.name.strip()
    if db.query(Clinic).filter(func.lower(Clinic.name) == name.lower()).first():
        raise AuthError(409, "clinic_exists", "A clinic with this name already exists")
    c = Clinic(name=name)
    db.add(c)
    db.commit()
    audit(db, request, "admin.clinic_create", admin, details={"name": name})
    return {"id": str(c.id), "name": c.name, "members": 0}


@router.patch("/clinics/{cid}")
def rename_clinic(cid: uuid.UUID, body: ClinicIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from models.db_models import Clinic
    c = db.get(Clinic, cid)
    if c is None:
        raise AuthError(404, "not_found", "Clinic not found")
    c.name = body.name.strip()
    db.commit()
    audit(db, request, "admin.clinic_rename", admin, details={"name": c.name})
    return {"id": str(c.id), "name": c.name}


@router.put("/users/{uid}/clinic")
def move_user(uid: uuid.UUID, body: MoveIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from models.db_models import Clinic
    u, c = db.get(User, uid), db.get(Clinic, body.clinic_id)
    if u is None or c is None:
        raise AuthError(404, "not_found", "Account or clinic not found")
    u.clinic_id = c.id
    db.commit()
    audit(db, request, "admin.user_clinic", admin, target_type="user", target_id=u.id, details={"clinic": c.name})
    return {"user": str(u.id), "clinic": c.name}


# ------------------------------------------------------------------ Google Drive backups
@router.get("/gdrive")
def gdrive_status(_: User = Depends(require_super_admin)) -> dict:
    from services import google_drive
    return google_drive.status()


@router.post("/gdrive/connect")
def gdrive_connect(request: Request, admin: User = Depends(require_super_admin)) -> dict:
    from services import google_drive
    try:
        return {"url": google_drive.start_url(str(admin.id), str(request.base_url))}
    except google_drive.DriveError as e:
        raise AuthError(400, "gdrive", str(e)) from e


@router.post("/gdrive/backup")
def gdrive_backup(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from services import google_drive
    r = google_drive.backup_now(db, admin.email)
    audit(db, request, "admin.gdrive_backup", admin, outcome="success" if r.get("uploaded") else "failure",
          details={k: v for k, v in r.items() if k in ("file", "error", "reason")})
    if r.get("skipped"):
        raise AuthError(400, "gdrive", r["reason"])
    if not r.get("uploaded"):
        raise AuthError(502, "gdrive", r["error"])
    return r


@router.delete("/gdrive")
def gdrive_disconnect(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from services import google_drive
    google_drive.disconnect(db, admin.email)
    audit(db, request, "admin.gdrive_disconnect", admin)
    return google_drive.status()



# ------------------------------------------------------------------ PanDerm (optional extra AI model)
@router.get("/panderm")
def panderm_status(_: User = Depends(require_super_admin)) -> dict:
    import json

    from panderm import CREDIT, VARIANTS
    from services import panderm_install
    from services.ml_service import MLService
    ms = MLService.instance()
    res = settings.RESULTS_DIR / "panderm_head.json"
    report = json.loads(res.read_text()) if res.exists() else None
    return {"adopted": bool(ms.panderm_cfg), "installed": ms.panderm_ckpt() is not None, "active": ms.panderm is not None,
            "weight": (ms.panderm_cfg or {}).get("weight"), "credit": CREDIT, "variant": (ms.panderm_cfg or {}).get("variant", "base"),
            "size_mb": VARIANTS.get((ms.panderm_cfg or {}).get("variant", "base"), VARIANTS["base"])[2],
            "evaluation": {"decision": report.get("decision"), "val": report.get("val"), "test": report.get("test (reported once)")} if report else None,
            "download": panderm_install.state()}


@router.post("/panderm/download", status_code=202)
def panderm_download(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_super_admin)) -> dict:
    from services import panderm_install
    from services.ml_service import MLService
    if not MLService.instance().panderm_cfg:
        raise HTTPException(status.HTTP_409_CONFLICT, "PanDerm did not improve accuracy in testing, so it is not used")
    audit(db, request, "admin.panderm_download", admin)
    return panderm_install.start()


# ------------------------------------------------------------------ admin panel network lock
class AdminNetworkIn(BaseModel):
    enabled: bool = False
    allowed: list[str] = Field(default_factory=list, max_length=20)


@router.get("/ping")
def admin_ping(_: User = Depends(require_admin)) -> dict:
    """The admin panel calls this first: 403 admin_network means it is opened from outside the allowed networks."""
    return {"ok": True}


@router.get("/network")
def admin_network_get(request: Request, _: User = Depends(require_super_admin)) -> dict:
    from services import admin_network
    from services.settings_service import get
    ip = real_ip(request)
    return {**get("admin_network"), "your_ip": ip, "suggested": admin_network.suggest(ip)}


@router.put("/network")
def admin_network_set(body: AdminNetworkIn, request: Request, db: Session = Depends(get_db),
                      admin: User = Depends(require_super_admin)) -> dict:
    from services import admin_network
    from services.settings_service import set_value
    nets = [n.strip() for n in body.allowed if n and n.strip()]
    try:
        nets = [str(n) for n in admin_network.parse(nets)]
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Not a valid network address: {e}") from e
    cfg = {"enabled": body.enabled, "allowed": nets}
    ip = real_ip(request)
    if not admin_network.allowed(ip, cfg):
        raise HTTPException(status.HTTP_409_CONFLICT, f"This would lock you out: your address {ip} is not in the list. "
                            "Add your network first (or make the change on the SkinFair computer itself).")
    set_value(db, "admin_network", cfg, admin.email)
    audit(db, request, "admin.network_lock", admin, details=cfg)
    return {**cfg, "your_ip": ip, "suggested": admin_network.suggest(ip)}


# ------------------------------------------------------------------ hospital link (HL7 / FHIR)
class HospitalLinkIn(BaseModel):
    mode: Literal["off", "fhir", "hl7_http", "hl7_mllp"] = "off"
    url: str | None = Field(None, max_length=500)
    host: str | None = Field(None, max_length=255)
    port: int = Field(2575, ge=1, le=65535)
    tls: bool = False
    token: str | None = Field(None, max_length=2000)        # new token; empty = keep; "-" = remove
    sending_facility: str = Field("SKINFAIR", max_length=40)
    receiving_app: str = Field("", max_length=40)
    receiving_facility: str = Field("", max_length=40)
    auto_on_review: bool = False


@router.get("/hospital-link")
def get_hospital_link(_: User = Depends(require_super_admin)) -> dict:
    from services import hospital_link
    return hospital_link.public()


@router.put("/hospital-link")
def put_hospital_link(body: HospitalLinkIn, request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)) -> dict:
    import re as _re

    from services import hospital_link
    from services.crypto import encrypt
    if body.mode in ("fhir", "hl7_http") and not _re.match(r"^https?://[^\s]{3,}$", body.url or ""):
        raise HTTPException(422, "Enter the web address of the hospital system (https://…)")
    if body.mode == "hl7_mllp" and not _re.match(r"^[A-Za-z0-9.-]{1,255}$", body.host or ""):
        raise HTTPException(422, "Enter the host name or IP address of the HL7 interface")
    cur = hospital_link.config()
    v = body.model_dump(exclude={"token"})
    for k in ("sending_facility", "receiving_app", "receiving_facility"):
        v[k] = _re.sub(r"[|^~\\&\r\n]", "", v[k] or "")
    v["token_enc"] = None if body.token == "-" else encrypt(body.token) if body.token else cur.get("token_enc")
    settings_service.set_value(db, hospital_link.KEY, v, me.email)
    audit(db, request, "hospital_link.update", me, details={"mode": body.mode, "auto_on_review": body.auto_on_review})
    return hospital_link.public()


@router.post("/hospital-link/test")
def test_hospital_link(request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)) -> dict:
    """Check the connection without sending patient data (FHIR: /metadata; HL7 over HTTPS: reachable; MLLP: TCP)."""
    import socket as _socket

    import httpx as _httpx

    from services import hospital_link
    c = hospital_link.config()
    try:
        if c["mode"] == "fhir":
            r = _httpx.get(c["url"].rstrip("/") + "/metadata", headers=hospital_link._headers(c, "application/fhir+json"), timeout=10)
            ok, detail = r.status_code < 400, f"FHIR server answered HTTP {r.status_code}"
        elif c["mode"] == "hl7_http":
            r = _httpx.request("OPTIONS", c["url"], headers=hospital_link._headers(c, "text/plain"), timeout=10)
            ok, detail = r.status_code < 500, f"Server answered HTTP {r.status_code}"
        elif c["mode"] == "hl7_mllp":
            with _socket.create_connection((c["host"], int(c["port"])), timeout=8):
                pass
            ok, detail = True, f"Connected to {c['host']}:{c['port']}"
        else:
            ok, detail = False, "The hospital link is off"
    except Exception as e:  # noqa: BLE001
        ok, detail = False, f"{type(e).__name__}: {str(e)[:160]}"
    audit(db, request, "hospital_link.test", me, outcome="success" if ok else "failure", details={"detail": detail})
    return {"ok": ok, "detail": detail}


# ------------------------------------------------------------------ cloud server: address, check, move the clinic
class CloudIn(BaseModel):
    url: str | None = Field(None, max_length=300)
    moved: bool = False          # phones are offered to switch to the cloud address


def _cloud_url(v: str | None) -> str | None:
    import re as _re
    if not v:
        return None
    v = v.strip().rstrip("/")
    if not _re.match(r"^https://[A-Za-z0-9.-]+(:\d{1,5})?$", v):
        raise HTTPException(422, "Enter the cloud server's address, e.g. https://skin.example.org")
    return v


@router.get("/cloud")
def get_cloud(_: User = Depends(require_super_admin)) -> dict:
    return {**settings_service.get("cloud_server"), "built_in_database": backup_service.supported()}


@router.post("/cloud/check")
def check_cloud(body: CloudIn, _: User = Depends(require_super_admin)) -> dict:
    """Is a SkinFair server answering at that address?"""
    import httpx as _httpx
    url = _cloud_url(body.url)
    if not url:
        raise HTTPException(422, "Enter the address first")
    try:
        h = _httpx.get(f"{url}/api/health", timeout=12, follow_redirects=True).json()
        if "classifier" not in h:
            return {"ok": False, "detail": "Something answers there, but it is not SkinFair."}
        return {"ok": True, "detail": f"SkinFair {h.get('version', '')} answers" + ("" if h.get("classifier") else " (AI still loading)")}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "detail": f"No answer: {type(e).__name__}"}


@router.put("/cloud")
def put_cloud(body: CloudIn, request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)) -> dict:
    url = _cloud_url(body.url)
    v = {"url": url, "moved": bool(body.moved and url)}
    settings_service.set_value(db, "cloud_server", v, me.email)
    audit(db, request, "cloud.update", me, details=v)
    return get_cloud(me)


class MoveExportIn(BaseModel):
    password: str = Field(min_length=10, max_length=200)


@router.post("/cloud/export")
def cloud_export(body: MoveExportIn, request: Request, db: Session = Depends(get_db), me: User = Depends(require_super_admin)):
    """Download a password-protected move package (database + photos) to import on the cloud server."""
    from starlette.background import BackgroundTask

    from services import cloud_move
    try:
        f = cloud_move.export(body.password)
    except cloud_move.MoveError as e:
        raise HTTPException(409, str(e)) from e
    audit(db, request, "cloud.export", me, details={"bytes": f.stat().st_size})
    return FileResponse(f, filename=f"skinfair-move-{now().strftime('%Y%m%d-%H%M')}.sfmove", media_type="application/octet-stream",
                        background=BackgroundTask(lambda: f.unlink(missing_ok=True)))


@router.post("/cloud/import")
async def cloud_import(request: Request, file: UploadFile = File(...), password: str = Query(..., min_length=10, max_length=200),
                       confirm: str = Query(...), admin: User = Depends(require_super_admin)) -> dict:
    """On the new server: replace its data with the clinic's move package (a safety backup is made first)."""
    from services import cloud_move
    if confirm != "MOVE":
        raise AuthError(400, "confirm_mismatch", "Type MOVE to confirm")
    data = await file.read(4 * 1024 ** 3)
    try:
        r = cloud_move.import_package(data, password)
    except (cloud_move.MoveError, backup_service.BackupError) as e:
        raise AuthError(400, "move_failed", str(e)) from e
    return {**_restored(request, admin.email, admin.id, {"file": file.filename, "files": r["files"], "safety_backup": r["safety_backup"]["name"], "move": True}),
            "files": r["files"]}
