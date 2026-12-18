"""Secure share links for one analysis report: expiring, revocable, optional password, view count.

The link carries a random token (only its SHA-256 is stored). The public page shows the result, scores and
heatmap; patient details only if the sharer ticked "include patient details". Ten wrong passwords revoke the link.
"""
from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
import re
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import Prediction, ShareLink, User
from routers.history import _get
from services.audit_service import audit
from services.auth_service import _aware, get_current_user, hash_password, is_admin, now, verify_password
from services.ml_service import CLASS_INFO

router = APIRouter(tags=["share"])
MAX_FAILED = 10


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class ShareIn(BaseModel):
    expires_hours: int = Field(72, ge=1, le=24 * 30)
    password: str | None = Field(None, min_length=4, max_length=128)
    include_patient: bool = False
    # teledermatology: ask a specialist (no account) for an opinion
    purpose: Literal["view", "consult"] = "view"
    specialist_name: str | None = Field(None, max_length=120)
    specialist_email: EmailStr | None = None
    question: str | None = Field(None, max_length=2000)
    link_base: str | None = Field(None, max_length=300)   # the address the specialist can open (e.g. the internet link)

    @field_validator("link_base")
    @classmethod
    def _base(cls, v):
        if v and not re.match(r"^https?://[A-Za-z0-9.:\[\]-]+(/[\w./-]*)?$", v):
            raise ValueError("The link must start with http:// or https://")
        return v.rstrip("/") if v else None


STAFF = ("clinician", "admin", "super_admin")


def _link_out(s: ShareLink) -> dict:
    state = "revoked" if s.revoked_at else "expired" if _aware(s.expires_at) < now() else "active"
    out = {"id": str(s.id), "created_at": s.created_at, "expires_at": s.expires_at, "state": state,
           "password": bool(s.password_hash), "include_patient": s.include_patient, "views": s.views,
           "last_viewed_at": s.last_viewed_at, "purpose": s.purpose or "view"}
    if s.purpose == "consult":
        out.update(specialist_name=s.specialist_name, specialist_email=s.specialist_email, question=s.question,
                   opinion=s.opinion, answered_at=s.answered_at)
    return out


@router.post("/history/{pid}/shares", status_code=201)
def create_share(pid: uuid.UUID, body: ShareIn, request: Request, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)) -> dict:
    p = _get(db, user, pid)
    consult = body.purpose == "consult"
    if consult and user.role not in STAFF:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only clinic staff can ask a specialist")
    token = secrets.token_urlsafe(24)
    s = ShareLink(prediction_id=p.id, created_by=user.id, token_hash=_h(token), include_patient=body.include_patient,
                  password_hash=hash_password(body.password) if body.password else None,
                  expires_at=now() + timedelta(hours=body.expires_hours), purpose=body.purpose,
                  specialist_name=(body.specialist_name or "").strip() or None if consult else None,
                  specialist_email=str(body.specialist_email) if consult and body.specialist_email else None,
                  question=(body.question or "").strip() or None if consult else None)
    db.add(s)
    db.commit()
    base = body.link_base or settings.PUBLIC_URL.rstrip("/")
    if consult and s.specialist_email:
        from services import email_service
        try:
            email_service.send(email_service.consult_email(s.specialist_email, s.specialist_name, user.full_name,
                                                           f"{base}/s/{token}", s.expires_at.strftime("%d %b %Y %H:%M UTC"),
                                                           bool(body.password), sender_id=user.id))
        except Exception:  # noqa: BLE001 - the link is still shown to copy
            pass
    audit(db, request, "share.create", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"share_id": str(s.id), "hours": body.expires_hours, "password": bool(body.password),
                   "include_patient": body.include_patient, "purpose": body.purpose,
                   **({"specialist": s.specialist_email or s.specialist_name} if consult else {})})
    return {**_link_out(s), "url": f"{base}/s/{token}", "token": token}


@router.get("/history/{pid}/shares")
def list_shares(pid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[dict]:
    p = _get(db, user, pid)
    rows = db.query(ShareLink).filter(ShareLink.prediction_id == p.id).order_by(ShareLink.created_at.desc()).all()
    return [_link_out(s) for s in rows]


@router.delete("/shares/{sid}", status_code=204)
def revoke_share(sid: uuid.UUID, request: Request, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)) -> Response:
    s = db.get(ShareLink, sid)
    if s is None or (s.created_by != user.id and not is_admin(user)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Share link not found")
    s.revoked_at = s.revoked_at or now()
    db.commit()
    audit(db, request, "share.revoke", user, target_type="share", target_id=s.id)
    return Response(status_code=204)


class OpenIn(BaseModel):
    password: str | None = Field(None, max_length=128)


def _open(db: Session, request: Request, token: str, password: str | None) -> ShareLink:
    """The link behind a token, after the password check; 404 for unknown, revoked or expired links."""
    gone = HTTPException(status.HTTP_404_NOT_FOUND, "This link is invalid, has expired or was revoked.")
    if len(token) > 100:
        raise gone
    s = db.query(ShareLink).filter(ShareLink.token_hash == _h(token)).first()
    if s is None or s.revoked_at or _aware(s.expires_at) < now():
        raise gone
    if s.password_hash:
        pw = password or ""
        if not pw:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "This report is protected by a password.")
        if not verify_password(pw, s.password_hash):
            s.failed_attempts += 1
            if s.failed_attempts >= MAX_FAILED:
                s.revoked_at = now()
            db.commit()
            audit(db, request, "share.open", None, outcome="failure", target_type="share", target_id=s.id)
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong password.")
    if db.get(Prediction, s.prediction_id) is None:
        raise gone
    return s


@router.post("/public/share/{token}")
@limiter.limit("20/minute")
def open_share(token: str, request: Request, body: OpenIn | None = None, db: Session = Depends(get_db)) -> dict:
    """Public: the shared report. No sign-in; 404 for unknown, revoked or expired links."""
    s = _open(db, request, token, body.password if body else None)
    p = db.get(Prediction, s.prediction_id)
    s.views += 1
    s.last_viewed_at = now()
    db.commit()
    audit(db, request, "share.open", None, target_type="share", target_id=s.id, patient_ref=p.patient_ref)
    out = {
        "predicted_class": p.predicted_class, "class_name": CLASS_INFO[p.predicted_class][0],
        "risk_level": CLASS_INFO[p.predicted_class][1], "confidence": p.confidence,
        "all_class_scores": p.all_class_scores, "image_url": p.image_path, "gradcam_image_url": p.gradcam_path,
        "created_at": p.created_at, "model_version": p.model_version, "uncertainty": p.uncertainty,
        "review": {"status": p.review_status, "reviewed_class": p.reviewed_class, "source": p.review_source},
        "expires_at": s.expires_at, "shared_by": None,
    }
    if s.include_patient:
        out.update(patient_ref=p.patient_ref, patient_age=p.patient_age, patient_sex=p.patient_sex,
                   lesion_site=p.lesion_site, notes=p.notes)
    sharer = db.get(User, s.created_by) if s.created_by else None
    out["shared_by"] = sharer.full_name if sharer else None
    out["purpose"] = s.purpose or "view"
    if s.purpose == "consult":
        out.update(question=s.question, specialist_name=s.specialist_name, opinion=s.opinion, answered_at=s.answered_at,
                   history=_history(db, p))
    from services.private_media import ticket
    for row in [out, *out.get("history", [])]:
        for key in ("image_url", "gradcam_image_url"):
            if row.get(key):
                row[key] = ticket(row[key], "share", s.id)
    return out


def _history(db: Session, p: Prediction) -> list[dict]:
    """Earlier photos of the same spot (same patient and body site), newest first: what the specialist needs."""
    if not p.patient_ref or not p.user_id:
        return []
    q = db.query(Prediction).filter(Prediction.patient_ref == p.patient_ref, Prediction.id != p.id,
                                    Prediction.created_at < p.created_at)
    q = q.filter(Prediction.lesion_site == p.lesion_site) if p.lesion_site else q
    if p.user_id:
        q = q.filter(Prediction.user_id == p.user_id)
    return [{"created_at": h.created_at, "image_url": h.image_path, "predicted_class": h.predicted_class,
             "class_name": CLASS_INFO[h.predicted_class][0], "confidence": h.confidence,
             "change": (h.change_check or {}).get("verdict"), "reviewed_class": h.reviewed_class}
            for h in q.order_by(Prediction.created_at.desc()).limit(8).all()]


class OpinionIn(BaseModel):
    password: str | None = Field(None, max_length=128)
    name: str = Field(min_length=2, max_length=120)
    diagnosis: Literal["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc", "other"]
    diagnosis_text: str | None = Field(None, max_length=200)
    urgency: Literal["routine", "soon", "urgent"] = "routine"
    advice: str | None = Field(None, max_length=4000)


@router.post("/public/share/{token}/opinion")
@limiter.limit("10/minute")
def send_opinion(token: str, body: OpinionIn, request: Request, db: Session = Depends(get_db)) -> dict:
    """Public, consult links only: the specialist's opinion goes back into the case (once), and the clinic is told."""
    s = _open(db, request, token, body.password)
    if s.purpose != "consult":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This link is for viewing only.")
    if s.answered_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "An opinion was already sent with this link.")
    p = db.get(Prediction, s.prediction_id)
    label = CLASS_INFO[body.diagnosis][0] if body.diagnosis in CLASS_INFO else (body.diagnosis_text or "Other diagnosis")
    s.opinion = {"name": body.name.strip(), "diagnosis": body.diagnosis, "diagnosis_label": label,
                 "diagnosis_text": (body.diagnosis_text or "").strip() or None, "urgency": body.urgency,
                 "advice": (body.advice or "").strip() or None, "agrees_with_ai": body.diagnosis == p.predicted_class}
    s.answered_at = now()
    db.commit()
    audit(db, request, "share.opinion", None, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"share_id": str(s.id), "diagnosis": body.diagnosis, "urgency": body.urgency})
    from services.care_service import tell
    urgent = {"urgent": " (urgent)", "soon": " (see soon)"}.get(body.urgency, "")
    tell(db, [s.created_by, p.assigned_to], {"type": "consult.answered", "id": str(p.id)},
         f"Specialist opinion{urgent}", f"{s.opinion['name']} answered your request: {label}.", f"/report/{p.id}",
         "Open the case", staff_if_nobody=True, email_always=body.urgency == "urgent")
    return {"ok": True, "answered_at": s.answered_at}
