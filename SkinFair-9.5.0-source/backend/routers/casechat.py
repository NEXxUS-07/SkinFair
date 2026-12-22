"""Secure chat on a case (one analysis) between the patient and the doctors on it, with photos.

Only the patient, the assigned/reviewing doctor, the doctor of a check-up for this case and admins can read or
write. Photos are re-encoded (which removes location and camera data), kept outside the public folder and served only
to people on the case. E-mails and push notifications never contain the message itself.
"""
from __future__ import annotations

import io
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import Appointment, CaseMessage, CaseRead, Prediction, User
from routers.history import _scope
from sanitize import clean_text
from services.audit_service import audit
from services.auth_service import get_current_user, now
from services.care_service import case_people, tell
from services.ml_service import CLASS_INFO

router = APIRouter(prefix="/cases", tags=["case chat"])
CHAT_DIR = settings.DATA_DIR / "chat"
MAX_PHOTO = 10 * 1024 * 1024


def _case(db: Session, me: User, pid: uuid.UUID) -> Prediction:
    p = _scope(db, me).filter(Prediction.id == pid).first()
    if p is None:   # the doctor of a check-up on this case may chat too
        if db.query(Appointment).filter(Appointment.prediction_id == pid, Appointment.doctor_id == me.id).first():
            p = db.get(Prediction, pid)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Case not found")
    return p


def _msg(m: CaseMessage, names: dict, me: User) -> dict:
    return {"id": str(m.id), "body": m.body, "has_photo": bool(m.photo), "created_at": m.created_at,
            "sender": {"id": str(m.sender_id) if m.sender_id else None, "name": names.get(m.sender_id, "Former user")},
            "mine": m.sender_id == me.id}


def _names(db: Session, ids) -> dict:
    ids = {i for i in ids if i}
    return {u.id: u.full_name for u in db.query(User).filter(User.id.in_(ids)).all()} if ids else {}


def _mark_read(db: Session, pid: uuid.UUID, me: User) -> None:
    r = db.get(CaseRead, (pid, me.id))
    if r is None:
        db.add(CaseRead(prediction_id=pid, user_id=me.id, read_at=now()))
    else:
        r.read_at = now()
    db.commit()


@router.get("/inbox")
def inbox(db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> list[dict]:
    """Cases with messages that I can see, newest first, with unread counts."""
    last = (db.query(CaseMessage.prediction_id, func.max(CaseMessage.created_at).label("last"), func.count().label("n"))
            .group_by(CaseMessage.prediction_id).subquery())
    visible = {p.id: p for p in _scope(db, me).filter(Prediction.id.in_(db.query(last.c.prediction_id))).all()}
    for a in db.query(Appointment).filter(Appointment.doctor_id == me.id, Appointment.prediction_id.isnot(None)).all():
        if a.prediction_id not in visible:
            p = db.get(Prediction, a.prediction_id)
            if p:
                visible[p.id] = p
    if not visible:
        return []
    rows = db.query(last).filter(last.c.prediction_id.in_(list(visible))).all()
    reads = {r.prediction_id: r.read_at for r in db.query(CaseRead).filter(CaseRead.user_id == me.id).all()}
    out = []
    for pid, last_at, n in rows:
        p = visible[pid]
        since = reads.get(pid)
        q = db.query(func.count()).select_from(CaseMessage).filter(CaseMessage.prediction_id == pid,
                                                                    CaseMessage.sender_id != me.id)
        if since:
            q = q.filter(CaseMessage.created_at > since)
        latest = (db.query(CaseMessage).filter(CaseMessage.prediction_id == pid)
                  .order_by(CaseMessage.created_at.desc()).first())
        owner = db.get(User, p.user_id) if p.user_id else None
        out.append({"case": str(pid), "class": p.predicted_class, "class_name": CLASS_INFO[p.predicted_class][0],
                    "image_url": p.image_path, "patient": owner.full_name if owner else None, "patient_ref": p.patient_ref,
                    "last_at": last_at, "messages": n, "unread": q.scalar() or 0,
                    "preview": ("📷 Photo" if latest and latest.photo and not latest.body else (latest.body or "")[:120]) if latest else ""})
    out.sort(key=lambda r: r["last_at"], reverse=True)
    return out


@router.get("/unread")
def unread(db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    return {"unread": sum(r["unread"] for r in inbox(db, me))}


@router.get("/{pid}/messages")
def messages(pid: uuid.UUID, before: datetime | None = None, db: Session = Depends(get_db),
             me: User = Depends(get_current_user)) -> dict:
    p = _case(db, me, pid)
    q = db.query(CaseMessage).filter(CaseMessage.prediction_id == p.id)
    if before:
        q = q.filter(CaseMessage.created_at < before)
    rows = list(reversed(q.order_by(CaseMessage.created_at.desc()).limit(200).all()))
    people = case_people(db, p)
    names = _names(db, {m.sender_id for m in rows} | people)
    _mark_read(db, p.id, me)
    return {"case": str(p.id), "messages": [_msg(m, names, me) for m in rows],
            "people": [{"id": str(i), "name": names.get(i), "patient": i == p.user_id} for i in people]}


def _clean_photo(data: bytes) -> bytes:
    from PIL import Image, ImageOps
    try:
        img = Image.open(io.BytesIO(data))
        img.verify()
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That file is not a photo") from e
    img.thumbnail((1600, 1600))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=88)   # re-encoding drops EXIF (GPS, camera) and anything hidden in the file
    return out.getvalue()


@router.post("/{pid}/messages", status_code=201)
@limiter.limit("60/minute")
async def post(pid: uuid.UUID, request: Request, body: str | None = Form(None), photo: UploadFile | None = File(None),
               db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    p = _case(db, me, pid)
    text = clean_text(body, 4000, multiline=True) if body else None
    name = None
    if photo is not None and photo.filename:
        data = await photo.read(MAX_PHOTO + 1)
        if len(data) > MAX_PHOTO:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Photos must be under 10 MB")
        CHAT_DIR.mkdir(parents=True, exist_ok=True)
        name = f"{uuid.uuid4().hex}.jpg"
        (CHAT_DIR / name).write_bytes(_clean_photo(data))
    if not text and not name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Write a message or add a photo")
    m = CaseMessage(prediction_id=p.id, sender_id=me.id, body=text, photo=name)
    db.add(m)
    db.commit()
    _mark_read(db, p.id, me)
    audit(db, request, "case.message", me, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"photo": bool(name)})
    others = case_people(db, p) - {me.id}
    tell(db, others, {"type": "case.message", "case": str(p.id), "id": str(m.id), "by_id": str(me.id)},
         f"New message from {me.full_name}", "You have a new message about a skin analysis.", f"/report/{p.id}?chat=1",
         "Reply in SkinFair", staff_if_nobody=True, clinic=me.clinic_id,
         quote=text or ("Sent a photo." if name else None))
    return _msg(m, _names(db, [me.id]), me)


@router.get("/{pid}/messages/{mid}/photo")
def photo(pid: uuid.UUID, mid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(get_current_user)):
    p = _case(db, me, pid)
    m = db.query(CaseMessage).filter(CaseMessage.id == mid, CaseMessage.prediction_id == p.id).first()
    if not m or not m.photo or "/" in m.photo or not (CHAT_DIR / m.photo).is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    return FileResponse(CHAT_DIR / m.photo, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@router.delete("/{pid}/messages/{mid}")
def delete(pid: uuid.UUID, mid: uuid.UUID, request: Request, db: Session = Depends(get_db),
           me: User = Depends(get_current_user)) -> dict:
    """Withdraw my own message within 15 minutes of sending it."""
    p = _case(db, me, pid)
    m = db.query(CaseMessage).filter(CaseMessage.id == mid, CaseMessage.prediction_id == p.id).first()
    if not m or m.sender_id != me.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
    made = m.created_at if m.created_at.tzinfo else m.created_at.replace(tzinfo=now().tzinfo)
    if (now() - made).total_seconds() > 15 * 60:
        raise HTTPException(status.HTTP_409_CONFLICT, "Messages can only be withdrawn within 15 minutes")
    if m.photo and "/" not in m.photo:
        (CHAT_DIR / m.photo).unlink(missing_ok=True)
    db.delete(m)
    db.commit()
    audit(db, request, "case.message_delete", me, target_type="prediction", target_id=p.id)
    from services import live_service
    live_service.publish({"type": "case.message_deleted", "case": str(p.id), "id": str(mid)},
                         user_ids=list(case_people(db, p)))
    return {"deleted": True}
