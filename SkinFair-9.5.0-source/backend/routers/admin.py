"""Admin-only user management."""
from __future__ import annotations

import csv
import io
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import HTMLResponse, StreamingResponse
from typing import Literal

from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import AuditLog, Prediction, User
from schemas.prediction import AdminUserOut, AdminUserUpdate
from services import email_service
from services.audit_service import audit
from services.auth_service import _aware, now, require_admin, revoke_sessions

router = APIRouter(prefix="/admin", tags=["admin"])


def _out(u: User, counts: dict) -> AdminUserOut:
    locked = _aware(u.locked_until)
    return AdminUserOut.model_validate(u).model_copy(update={
        "prediction_count": counts.get(u.id, 0), "locked": bool(locked and locked > now()), "clinic_id": u.clinic_id})


def _counts(db: Session) -> dict:
    return dict(db.query(Prediction.user_id, func.count()).group_by(Prediction.user_id).all())


@router.get("/users", response_model=list[AdminUserOut])
def users(db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> list[AdminUserOut]:
    counts = _counts(db)
    q = db.query(User)
    if admin.role != "super_admin":  # regular admins neither see nor manage super-admin accounts, nor other clinics
        q = q.filter(User.role != "super_admin", User.clinic_id == admin.clinic_id)
    return [_out(u, counts) for u in q.order_by(User.created_at).all()]


@router.patch("/users/{uid}", response_model=AdminUserOut)
def update_user(uid: uuid.UUID, body: AdminUserUpdate, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)) -> AdminUserOut:
    u = db.get(User, uid)
    if not u or (admin.role != "super_admin" and (u.role == "super_admin" or u.clinic_id != admin.clinic_id)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if body.role == "super_admin" and admin.role != "super_admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a super-admin can grant the super-admin role")
    if u.id == admin.id and (body.is_active is False or (body.role and body.role != admin.role)):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You cannot demote or disable your own account")
    if body.role is not None:
        u.role = body.role
    if body.is_active is not None:
        u.is_active = body.is_active
        if not body.is_active:
            revoke_sessions(db, u.id)
    if body.email_verified:
        u.email_verified, u.email_verified_at = True, now()
    if body.unlock:
        u.locked_until, u.failed_login_count = None, 0
    if body.reset_2fa:  # lost phone: the user signs in with the password and can set up 2FA again
        u.totp_enabled, u.totp_secret, u.totp_pending_secret, u.totp_last_step, u.recovery_codes = False, None, None, None, None
        u.email_2fa_enabled = False
        revoke_sessions(db, u.id)
        from services.mfa_service import revoke_trusted
        revoke_trusted(db, u.id)
    db.commit()
    audit(db, request, "admin.user_update", admin, target_type="user", target_id=u.id,
          details={**body.model_dump(exclude_none=True), "email": u.email})
    return _out(u, _counts(db))


@router.get("/outbox")
def outbox(_: User = Depends(require_admin)) -> dict:
    """E-mails captured locally when SMTP is not configured (development / desktop mode)."""
    return {"smtp_configured": email_service.is_configured(), "messages": email_service.outbox()}


@router.get("/outbox/{mid}", response_class=HTMLResponse)
def outbox_message(mid: str, request: Request, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)) -> HTMLResponse:
    body = email_service.outbox_html(mid)
    if body is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
    audit(db, request, "admin.outbox_view", admin, target_type="email", target_id=mid)
    # rendered inside a sandboxed iframe by the UI; forbid scripts here as well
    return HTMLResponse(body, headers={"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:"})


def _audit_query(db: Session, action: str | None, user: str | None, patient_ref: str | None, outcome: str | None,
                 since: datetime | None, until: datetime | None):
    q = db.query(AuditLog)
    if action:
        q = q.filter(AuditLog.action.like(f"{action.rstrip('*')}%"))
    if user:
        q = q.filter(AuditLog.actor_email.ilike(f"%{user}%"))
    if patient_ref:
        q = q.filter(AuditLog.patient_ref == patient_ref)
    if outcome:
        q = q.filter(AuditLog.outcome == outcome)
    if since:
        q = q.filter(AuditLog.created_at >= since)
    if until:
        q = q.filter(AuditLog.created_at <= until)
    return q.order_by(AuditLog.created_at.desc())


def _row(r: AuditLog) -> dict:
    return {"id": str(r.id), "created_at": r.created_at, "actor_email": r.actor_email, "action": r.action,
            "outcome": r.outcome, "target_type": r.target_type, "target_id": r.target_id, "patient_ref": r.patient_ref,
            "ip": r.ip, "user_agent": r.user_agent, "request_id": r.request_id, "details": r.details}


@router.get("/audit")
def audit_log(action: str | None = None, user: str | None = Query(None, max_length=255),
              patient_ref: str | None = Query(None, max_length=64), outcome: str | None = None,
              since: datetime | None = None, until: datetime | None = None,
              page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
              db: Session = Depends(get_db), _: User = Depends(require_admin)) -> dict:
    q = _audit_query(db, action, user, patient_ref, outcome, since, until)
    total = q.count()
    return {"total": total, "page": page, "page_size": page_size,
            "items": [_row(r) for r in q.offset((page - 1) * page_size).limit(page_size).all()]}


@router.get("/audit/export")
def audit_export(request: Request, action: str | None = None, user: str | None = None, patient_ref: str | None = None,
                 outcome: str | None = None, since: datetime | None = None, until: datetime | None = None,
                 db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> StreamingResponse:
    rows = _audit_query(db, action, user, patient_ref, outcome, since, until).limit(50000).all()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["created_at", "actor_email", "action", "outcome", "target_type", "target_id", "patient_ref", "ip",
                "request_id", "details"])
    clean = lambda v: "'" + v if isinstance(v, str) and v[:1] in ("=", "+", "-", "@") else v  # noqa: E731
    for r in rows:
        w.writerow([r.created_at.isoformat(), clean(r.actor_email), r.action, r.outcome, r.target_type, r.target_id,
                    clean(r.patient_ref), r.ip, r.request_id, clean(str(r.details or ""))])
    audit(db, request, "admin.audit_export", admin, details={"rows": len(rows)})
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=audit-log.csv"})


# ------------------------------------------------------------------ mail settings
class MailSettingsIn(BaseModel):
    host: str = Field("", max_length=255)
    port: int = Field(587, ge=1, le=65535)
    security: Literal["starttls", "ssl", "none"] = "starttls"
    user: str = Field("", max_length=255)
    password: str | None = Field(None, max_length=512)   # None/empty = keep the saved password
    clear_password: bool = False
    sender: str = Field("", max_length=255, alias="from")

    model_config = {"populate_by_name": True}


class MailTestIn(MailSettingsIn):
    to: EmailStr


def _merged_cfg(body: MailSettingsIn) -> dict:
    from services.settings_service import mail_config
    saved = mail_config()
    pw = "" if body.clear_password else (body.password if body.password else saved.get("password", ""))
    return {"host": body.host.strip(), "port": body.port, "security": body.security, "user": body.user.strip(),
            "from": body.sender.strip(), "password": pw}


@router.get("/mail")
def mail_settings(_: User = Depends(require_admin)) -> dict:
    from services.settings_service import mail_public
    from database import SessionLocal
    from models.db_models import EmailLog
    with SessionLocal() as db:
        last = (db.query(EmailLog).filter(EmailLog.status.in_(["sent", "failed", "retrying"]), EmailLog.kind != "test")
                .order_by(EmailLog.created_at.desc()).first())
        last_out = last and {"status": last.status, "to": last.to, "subject": last.subject, "at": last.created_at,
                             "error": last.last_error}
    return {"settings": mail_public(), "presets": email_service.PRESETS, "configured": email_service.is_configured(),
            "last": last_out}


@router.put("/mail")
def save_mail_settings(body: MailSettingsIn, request: Request, db: Session = Depends(get_db),
                       admin: User = Depends(require_admin)) -> dict:
    from services import crypto
    from services.settings_service import get, mail_public, set_value
    current = get("mail")
    fixed = email_service.normalize({"host": body.host.strip(), "port": body.port, "security": body.security,
                                     "user": body.user.strip(), "from": body.sender.strip()})
    # saving the SMTP form switches to user name + password; the Google client details are kept for later
    value = {**current, **fixed, "auth": "smtp",
             "password_enc": None if body.clear_password else current.get("password_enc")}
    if body.password:
        value["password_enc"] = crypto.encrypt(body.password)
    set_value(db, "mail", value, admin.email)
    audit(db, request, "admin.mail_settings", admin, details={"host": value["host"], "port": value["port"],
                                                            "password_changed": bool(body.password) or body.clear_password})
    # sign in to the server right away so a broken set-up is reported now, not when a user waits for a code
    from services.settings_service import mail_config
    ok, message = email_service.check_connection(mail_config()) if value["host"] else (True, "")
    changes = [f"security set to {fixed['security'].upper()} for port {fixed['port']}"] if fixed["security"] != body.security else []
    if fixed["from"] != body.sender.strip():
        changes.append(f"From address set to {fixed['from']}")
    return {"settings": mail_public(), "configured": email_service.is_configured(),
            "check": {"ok": ok, "message": message}, "corrected": changes}


class GoogleClientIn(BaseModel):
    client_id: str = Field(min_length=10, max_length=300)
    client_secret: str | None = Field(None, max_length=300)  # empty = keep the saved one


@router.put("/mail/google/client")
def save_google_client(body: GoogleClientIn, request: Request, db: Session = Depends(get_db),
                       admin: User = Depends(require_admin)) -> dict:
    from services import crypto
    from services.settings_service import get, mail_public, set_value
    cur = get("mail")
    if not body.client_secret and not cur.get("google_client_secret_enc"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Paste the client secret too")
    value = {**cur, "google_client_id": body.client_id.strip(),
             "google_client_secret_enc": crypto.encrypt(body.client_secret.strip()) if body.client_secret else cur.get("google_client_secret_enc")}
    set_value(db, "mail", value, admin.email)
    audit(db, request, "admin.mail_google_client", admin, details={"client_id": body.client_id[:24] + "…"})
    return {"settings": mail_public()}


@router.post("/mail/google/start")
def google_start(request: Request, admin: User = Depends(require_admin)) -> dict:
    from services import google_mail
    try:
        return {"url": google_mail.start_url(str(admin.id), str(request.base_url))}
    except google_mail.GoogleMailError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e)) from e


@router.post("/mail/google/disconnect")
def google_disconnect(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    from services import google_mail
    from services.settings_service import mail_public
    google_mail.disconnect(db, admin.email)
    audit(db, request, "admin.mail_google_disconnect", admin)
    return {"settings": mail_public()}


@router.post("/mail/check")
def check_mail(_: User = Depends(require_admin)) -> dict:
    """Sign in to the saved mail server now (green / red status on the Mail page)."""
    from services.settings_service import mail_config
    ok, message = email_service.check_connection(mail_config())
    return {"ok": ok, "message": message}


@router.post("/mail/test")
def test_mail(body: MailTestIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    from services.settings_service import mail_config
    active = mail_config()
    # Gmail connected with Google sign-in and no new password typed: test the connection that is really in use
    use_google = active.get("auth") == "google" and not body.password
    cfg = active if use_google else _merged_cfg(body)
    ok, message = email_service.send_test(str(body.to), email_service.normalize(cfg))
    audit(db, request, "admin.mail_test", admin, outcome="success" if ok else "failure", details={"to": str(body.to)})
    return {"ok": ok, "message": message}


@router.get("/email-log")
def email_log(status_filter: str | None = Query(None, alias="status"), page: int = Query(1, ge=1),
              page_size: int = Query(50, ge=1, le=200), db: Session = Depends(get_db),
              _: User = Depends(require_admin)) -> dict:
    from models.db_models import EmailLog
    q = db.query(EmailLog)
    if status_filter:
        q = q.filter(EmailLog.status == status_filter)
    total = q.count()
    rows = q.order_by(EmailLog.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    counts = dict(db.query(EmailLog.status, func.count()).group_by(EmailLog.status).all())
    return {"total": total, "counts": counts, "items": [
        {"id": str(r.id), "created_at": r.created_at, "to": r.to, "subject": r.subject, "kind": r.kind, "status": r.status,
         "attempts": r.attempts, "last_error": r.last_error, "next_retry_at": r.next_retry_at, "sent_at": r.sent_at}
        for r in rows]}


@router.post("/email-log/{eid}/retry")
def retry_email(eid: uuid.UUID, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    from models.db_models import EmailLog
    r = db.get(EmailLog, eid)
    if r is None or not r.payload:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This message can no longer be re-sent.")
    ok = email_service.deliver(email_service.Email(r.to, r.subject, r.payload["html"], r.payload["text"],
                                                   r.payload.get("link"), r.kind), r.id, r.attempts)
    audit(db, request, "admin.email_retry", admin, target_type="email", target_id=eid, outcome="success" if ok else "failure")
    db.refresh(r)
    return {"ok": ok, "status": r.status, "last_error": r.last_error}


@router.get("/overview")
def overview(db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    """One summary for the admin panel's home page: people, analyses, what waits for someone, problems, the engine."""
    from datetime import timedelta
    import shutil

    from config import settings
    from models.db_models import SkinAnalysis
    from services import clinic_service, live_service
    from services.ml_service import MLService
    glob = clinic_service.is_global(admin)
    day = now().replace(hour=0, minute=0, second=0, microsecond=0)
    week = now() - timedelta(days=7)
    users = db.query(User)
    if not glob:
        users = users.filter(User.clinic_id == admin.clinic_id, User.role != "super_admin")
    ids = [u for (u,) in users.with_entities(User.id).all()]
    pred = db.query(Prediction).filter(Prediction.user_id.in_(ids)) if ids else db.query(Prediction).filter(False)
    skin = db.query(SkinAnalysis).filter(SkinAnalysis.user_id.in_(ids)) if ids else db.query(SkinAnalysis).filter(False)
    audit_q = db.query(AuditLog).filter(AuditLog.created_at >= week)
    if not glob:
        emails = [e for (e,) in users.with_entities(User.email).all()]
        audit_q = audit_q.filter(AuditLog.actor_email.in_(emails or [""]))
    recent = sorted(
        [{"kind": "lesion", "id": str(p.id), "title": p.predicted_class, "at": p.created_at, "link": f"/report/{p.id}"}
         for p in pred.order_by(Prediction.created_at.desc()).limit(6)]
        + [{"kind": "skin", "id": str(s.id), "title": s.top_condition, "at": s.created_at, "link": f"/skin-analysis/{s.id}"}
           for s in skin.order_by(SkinAnalysis.created_at.desc()).limit(6)],
        key=lambda x: _aware(x["at"]), reverse=True)[:8]
    from models.db_models import UserSession
    pq_ = db.query(UserSession).filter(UserSession.approval == "pending", UserSession.revoked_at.is_(None))
    pending_phones = pq_.filter(UserSession.user_id.in_(ids)).count() if ids else 0
    disk = shutil.disk_usage(settings.STATIC_DIR if settings.STATIC_DIR.exists() else ".")
    svc = MLService.instance()
    online = live_service.online_ids()
    return {
        "users": {"total": len(ids), "new_week": users.filter(User.created_at >= week).count(),
                  "online": len([i for i in ids if str(i) in online])},
        "analyses": {"today": pred.filter(Prediction.created_at >= day).count() + skin.filter(SkinAnalysis.created_at >= day).count(),
                     "week": pred.filter(Prediction.created_at >= week).count() + skin.filter(SkinAnalysis.created_at >= week).count(),
                     "total": pred.count() + skin.count()},
        "waiting": {"reviews": pred.filter(Prediction.review_status == "pending").count(), "phones": pending_phones},
        "problems": {"crashes_week": audit_q.filter(AuditLog.action == "app.crash").count(),
                     "overrides_week": audit_q.filter(AuditLog.action == "prediction.override").count(),
                     "failed_signins_week": audit_q.filter(AuditLog.action == "auth.login", AuditLog.outcome == "failure").count()},
        "engine": {"ready": svc.is_ready(), "error": svc.error, "loading": svc.loading()},
        "disk": {"free_gb": round(disk.free / 1e9, 1), "used_pct": round(100 * (1 - disk.free / disk.total))},
        "version": settings.APP_VERSION,
        "recent": recent,
    }


@router.get("/usage")
def usage(days: int = Query(30, ge=7, le=365), db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    """How SkinFair is used: analyses per day (lesion and skin photo), active people, analysis speed, the busiest
    users, and connected phones. Scoped to the admin's clinic, like the overview."""
    from collections import Counter
    from datetime import timedelta

    from models.db_models import SkinAnalysis, UserSession
    from services import clinic_service

    since = now() - timedelta(days=days)
    users = db.query(User)
    if not clinic_service.is_global(admin):
        users = users.filter(User.clinic_id == admin.clinic_id, User.role != "super_admin")
    people = {u.id: u for u in users.all()}
    ids = list(people) or [uuid.uuid4()]
    lesion = db.query(Prediction.created_at, Prediction.user_id, Prediction.processing_time_ms).filter(
        Prediction.created_at >= since, Prediction.user_id.in_(ids)).all()
    skin = db.query(SkinAnalysis.created_at, SkinAnalysis.user_id).filter(
        SkinAnalysis.created_at >= since, SkinAnalysis.user_id.in_(ids)).all()

    per_day = {(since + timedelta(days=i + 1)).date().isoformat(): [0, 0] for i in range(days)}
    for at, *_ in lesion:
        per_day.setdefault(_aware(at).date().isoformat(), [0, 0])[0] += 1
    for at, _u in skin:
        per_day.setdefault(_aware(at).date().isoformat(), [0, 0])[1] += 1
    by_user = Counter([u for _, u, _ in lesion] + [u for _, u in skin])
    ms = sorted(m for *_, m in lesion if m)

    def active(d):
        cut = now() - timedelta(days=d)
        return sum(1 for u in people.values() if u.last_login and _aware(u.last_login) >= cut)

    phones = db.query(UserSession).filter(UserSession.user_id.in_(ids), UserSession.revoked_at.is_(None),
                                          UserSession.device_id.isnot(None), UserSession.last_used_at >= now() - timedelta(days=30)).count()
    return {
        "days": days,
        "per_day": [{"date": k, "lesion": v[0], "skin": v[1]} for k, v in sorted(per_day.items())],
        "totals": {"lesion": len(lesion), "skin": len(skin), "analyses": len(lesion) + len(skin),
                   "per_day_avg": round((len(lesion) + len(skin)) / days, 1)},
        "people": {"total": len(people), "active_7d": active(7), "active_30d": active(30),
                   "new": sum(1 for u in people.values() if u.created_at and _aware(u.created_at) >= since)},
        "speed_ms": {"median": ms[len(ms) // 2] if ms else None, "p90": ms[int(len(ms) * 0.9)] if ms else None},
        "top_users": [{"name": people[u].full_name or people[u].email, "role": people[u].role, "analyses": n}
                      for u, n in by_user.most_common(5) if u in people],
        "phones_active_30d": phones,
    }


class AnnounceIn(BaseModel):
    title: str = Field(..., min_length=2, max_length=120)
    text: str = Field(..., min_length=2, max_length=500)
    to: Literal["all", "patients", "doctors", "people"] = "all"
    user_ids: list[uuid.UUID] = Field(default_factory=list, max_length=500)
    link: str | None = Field(None, max_length=200)


@router.post("/announce")
def announce(body: AnnounceIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    """Send an alert to people of the clinic (everyone, patients, doctors, or chosen people): on the bell, live in the
    app and as a phone notification, e-mail to those who are away. E.g. clinic closed, a screening day, a reminder."""
    from sanitize import clean_text
    from services import clinic_service
    from services.care_service import tell

    q = db.query(User).filter(User.is_active.is_(True), User.id != admin.id)
    if not clinic_service.is_global(admin):
        q = q.filter(User.clinic_id == admin.clinic_id, User.role != "super_admin")
    if body.to == "patients":
        q = q.filter(User.role == "patient")
    elif body.to == "doctors":
        q = q.filter(User.role.in_(["clinician", "admin"]))
    elif body.to == "people":
        if not body.user_ids:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose at least one person")
        q = q.filter(User.id.in_(body.user_ids))
    ids = [u.id for u in q.all()]
    if not ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Nobody to send this to")
    link = body.link if body.link and body.link.startswith("/") and not body.link.startswith("//") else "/"
    title, text = clean_text(body.title, 120), clean_text(body.text, 500, multiline=True)
    tell(db, ids, {"type": "admin.message", "id": uuid.uuid4().hex[:16], "by_id": str(admin.id)}, title, text, link,
         "Open SkinFair")
    audit(db, request, "admin.announce", admin, details={"to": body.to, "people": len(ids), "title": title})
    return {"sent_to": len(ids)}
