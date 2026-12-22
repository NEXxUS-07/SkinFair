"""Messages: each user's own conversation with the care team, and the staff inbox of all conversations.

- A user (patient, researcher) sees only their own conversation and can write to the care team.
- Clinicians and admins see the conversations of their clinic (super admins: all), can start one with any user,
  reply, attach one of the user's analyses and send a diagnosis card (condition, urgency, advice).
Photos are re-encoded (removes location and camera data) and served only to the people in the conversation.
Push notifications and e-mails never contain the message itself. Decision support only: a diagnosis card is the
clinician's note, not an AI result.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from database import get_db
from limiter import limiter
from models.db_models import DirectMessage, DirectRead, Prediction, User
from routers.casechat import CHAT_DIR, MAX_PHOTO, _clean_photo
from sanitize import clean_text
from services import clinic_service, live_service
from services.audit_service import audit
from services.auth_service import feature_required, get_current_user, now
from services.care_service import tell
from services.ml_service import CLASS_INFO

router = APIRouter(prefix="/messages", tags=["messages"], dependencies=[Depends(feature_required("messages"))])
STAFF = {"clinician", "admin", "super_admin"}
URGENCY = {"routine", "soon", "urgent"}


def is_staff(u: User) -> bool:
    return u.role in STAFF


def _thread_user(db: Session, me: User, uid: uuid.UUID) -> User:
    """The user whose conversation this is, if I may see it."""
    if not is_staff(me):
        if uid != me.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found")
        return me
    u = db.get(User, uid)
    if u is None or (not clinic_service.is_global(me) and u.clinic_id != me.clinic_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found")
    return u


ADMINS = {"admin", "super_admin"}
ASSIGN_KEY = "dm_assign"   # app setting: {thread (user id): doctor id} - which doctor an admin passed the conversation to


def assigned_doctor(db: Session, tid) -> User | None:
    from services.settings_service import get as _get_setting
    did = _get_setting(ASSIGN_KEY).get(str(tid))
    if not did:
        return None
    d = db.get(User, uuid.UUID(did))
    return d if d is not None and d.is_active and d.role in STAFF else None


def _staff_ids(db: Session, owner: User) -> set:
    """Who on the care team hears about this conversation: the clinic's admins (and super admins) first, plus the
    doctor an admin assigned it to and any clinician who already wrote in it."""
    q = db.query(User.id).filter(User.role.in_(ADMINS), User.is_active.is_(True))
    q = q.filter(or_(User.clinic_id == owner.clinic_id, User.role == "super_admin"))
    ids = {r[0] for r in q.all()}
    d = assigned_doctor(db, owner.id)
    if d is not None:
        ids.add(d.id)
    wrote = (db.query(DirectMessage.sender_id).join(User, User.id == DirectMessage.sender_id)
             .filter(DirectMessage.thread_id == owner.id, User.role == "clinician", User.is_active.is_(True)).distinct())
    return ids | {r[0] for r in wrote.all()} - {owner.id}


def _may_see(db: Session, me: User, owner: User) -> bool:
    """Clinicians see only the conversations an admin passed to them or that they joined; admins see all."""
    if me.role in ADMINS:
        return True
    return me.id in _staff_ids(db, owner)


def _read(db: Session, tid, me: User) -> None:
    r = db.get(DirectRead, (tid, me.id))
    if r is None:
        db.add(DirectRead(thread_id=tid, user_id=me.id, read_at=now()))
    else:
        r.read_at = now()
    db.commit()


def _unread(db: Session, tid, me: User) -> int:
    r = db.get(DirectRead, (tid, me.id))
    q = db.query(func.count()).select_from(DirectMessage).filter(DirectMessage.thread_id == tid,
                                                                  or_(DirectMessage.sender_id.is_(None), DirectMessage.sender_id != me.id))
    if r:
        q = q.filter(DirectMessage.created_at > r.read_at)
    return q.scalar() or 0


def _pred(p: Prediction | None) -> dict | None:
    if not p:
        return None
    return {"id": str(p.id), "class": p.predicted_class, "class_name": CLASS_INFO[p.predicted_class][0],
            "confidence": p.confidence, "image_url": p.image_path, "created_at": p.created_at}


def _out(db: Session, m: DirectMessage, me: User, names: dict) -> dict:
    sender = names.get(m.sender_id)
    return {"id": str(m.id), "body": m.body, "has_photo": bool(m.photo), "created_at": m.created_at,
            "mine": m.sender_id == me.id, "diagnosis": m.diagnosis, "alert": m.alert, "edited_at": m.edited_at,
            "can_edit": _may_change(m, me), "can_delete": _may_change(m, me),
            "prediction": _pred(db.get(Prediction, m.prediction_id)) if m.prediction_id else None,
            "sender": {"id": str(m.sender_id) if m.sender_id else None, "name": sender[0] if sender else "Former user",
                       "staff": bool(sender and sender[1] in STAFF), "avatar": sender[2] if sender else None}}


def _names(db: Session, ids) -> dict:
    ids = {i for i in ids if i}
    return {u.id: (u.full_name, u.role, u.avatar_path) for u in db.query(User).filter(User.id.in_(ids)).all()} if ids else {}


def _user_card(u: User) -> dict:
    return {"id": str(u.id), "name": u.full_name, "email": u.email, "role": u.role, "avatar": u.avatar_path,
            "online": live_service.connected(u.id) > 0}


@router.get("/threads")
def threads(q: str | None = None, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> list[dict]:
    """Staff: every conversation of the clinic, newest first. Others: their own conversation only."""
    last = (db.query(DirectMessage.thread_id, func.max(DirectMessage.created_at).label("last"), func.count().label("n"))
            .group_by(DirectMessage.thread_id))
    if not is_staff(me):
        last = last.filter(DirectMessage.thread_id == me.id)
    rows = last.all()
    users = {u.id: u for u in db.query(User).filter(User.id.in_([r[0] for r in rows])).all()} if rows else {}
    out = []
    for tid, last_at, n in rows:
        u = users.get(tid)
        if u is None or (is_staff(me) and not clinic_service.is_global(me) and u.clinic_id != me.clinic_id):
            continue
        if is_staff(me) and not _may_see(db, me, u):
            continue
        if q and q.lower() not in f"{u.full_name} {u.email}".lower():
            continue
        latest = (db.query(DirectMessage).filter(DirectMessage.thread_id == tid)
                  .order_by(DirectMessage.created_at.desc()).first())
        preview = ""
        if latest:
            preview = ("🚨 Alert: " + str(latest.alert.get("title", ""))) if latest.alert else \
                ("🩺 Diagnosis: " + str(latest.diagnosis.get("condition", ""))) if latest.diagnosis else \
                (latest.body or ("📷 Photo" if latest.photo else "🔬 Analysis"))[:120]
        doc = assigned_doctor(db, tid)
        out.append({"assigned": _user_card(doc) if doc else None, "user": _user_card(u), "last_at": last_at, "messages": n, "unread": _unread(db, tid, me),
                    "preview": preview, "from_me": bool(latest and latest.sender_id == me.id)})
    out.sort(key=lambda r: r["last_at"], reverse=True)
    return out


@router.get("/contacts")
def contacts(q: str = "", db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> list[dict]:
    """Staff: people to start a conversation with."""
    if not is_staff(me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the care team can start conversations")
    qq = clinic_service.same_clinic(db.query(User).filter(User.id != me.id, User.is_active.is_(True)), me)
    if q.strip():
        like = f"%{q.strip()[:60]}%"
        qq = qq.filter(or_(User.full_name.ilike(like), User.email.ilike(like)))
    return [_user_card(u) for u in qq.order_by(User.full_name).limit(30).all()]


@router.get("/unread")
def unread(db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    return {"unread": sum(t["unread"] for t in threads(None, db, me))}


class AlertIn(BaseModel):
    level: Literal["info", "important", "urgent"] = "important"
    title: str = Field(min_length=2, max_length=120)
    body: str | None = Field(None, max_length=2000)
    prediction_id: uuid.UUID | None = None


@router.get("/alerts/pending")
def pending_alerts(db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> list[dict]:
    """Alerts sent to me that I have not acknowledged yet (shown when the app opens), newest first."""
    rows = (db.query(DirectMessage).filter(DirectMessage.thread_id == me.id, DirectMessage.alert.isnot(None))
            .order_by(DirectMessage.created_at.desc()).limit(50).all())
    rows = [m for m in rows if not (m.alert or {}).get("ack_at") and m.sender_id != me.id]
    names = _names(db, {m.sender_id for m in rows})
    return [_out(db, m, me, names) for m in rows[:10]]


@router.post("/{uid}/alert", status_code=201)
@limiter.limit("20/minute")
def send_alert(uid: uuid.UUID, body: AlertIn, request: Request, db: Session = Depends(get_db),
               me: User = Depends(get_current_user)) -> dict:
    """Care team: alert a patient or a clinician (e.g. a rare or high-risk case). Their app shows it full screen
    with an alert tone until they acknowledge it; push notification when the app is closed."""
    if not is_staff(me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the care team can send alerts")
    from services.settings_service import get as _get_setting
    if me.role not in _get_setting("features").get("send_alerts", [me.role]):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Sending alerts is turned off for your role by an administrator.")
    u = _thread_user(db, me, uid)
    if u.id == me.id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "You cannot alert yourself")
    pred = None
    if body.prediction_id:
        pred = db.get(Prediction, body.prediction_id)
        if pred is None or pred.user_id != u.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")
    title = clean_text(body.title, 120)
    text = clean_text(body.body, 2000, multiline=True) if body.body else None
    m = DirectMessage(thread_id=u.id, sender_id=me.id, body=text, prediction_id=pred.id if pred else None,
                      alert={"level": body.level, "title": title, "ack_at": None, "by": me.full_name})
    db.add(m)
    db.commit()
    _read(db, u.id, me)
    audit(db, request, "message.alert", me, target_type="user", target_id=u.id, details={"level": body.level})
    label = {"info": "Notice", "important": "Important alert", "urgent": "URGENT alert"}[body.level]
    tell(db, [u.id], {"type": "dm.alert", "thread": str(u.id), "id": str(m.id), "by_id": str(me.id), "level": body.level},
         f"{label} from {me.full_name}", title, "/messages", "Open the alert", email_always=body.level == "urgent",
         clinic=u.clinic_id)
    live_service.publish({"type": "dm.message", "thread": str(u.id), "id": str(m.id), "by_id": str(me.id), "silent": True},
                         user_ids=list(_staff_ids(db, u) - {me.id}))
    return _out(db, m, me, _names(db, [me.id]))


@router.post("/{uid}/{mid}/ack")
def ack_alert(uid: uuid.UUID, mid: uuid.UUID, request: Request, db: Session = Depends(get_db),
              me: User = Depends(get_current_user)) -> dict:
    """The person alerted confirms they have seen it; the care team sees the time."""
    if uid != me.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Alert not found")
    m = db.query(DirectMessage).filter(DirectMessage.id == mid, DirectMessage.thread_id == me.id).first()
    if not m or not m.alert:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Alert not found")
    if not m.alert.get("ack_at"):
        m.alert = {**m.alert, "ack_at": now().isoformat()}
        db.commit()
        audit(db, request, "message.alert_ack", me, target_type="user", target_id=me.id)
        live_service.publish({"type": "dm.ack", "thread": str(me.id), "id": str(m.id), "by": me.full_name,
                              "title": f"{me.full_name} acknowledged your alert", "text": m.alert.get("title", "")},
                             user_ids=list(_staff_ids(db, me) - {me.id}))
    return {"ack_at": m.alert["ack_at"]}


@router.get("/{uid}")
def conversation(uid: uuid.UUID, before: datetime | None = None, db: Session = Depends(get_db),
                 me: User = Depends(get_current_user)) -> dict:
    u = _thread_user(db, me, uid)
    q = db.query(DirectMessage).filter(DirectMessage.thread_id == u.id)
    if before:
        q = q.filter(DirectMessage.created_at < before)
    rows = list(reversed(q.order_by(DirectMessage.created_at.desc()).limit(200).all()))
    names = _names(db, {m.sender_id for m in rows})
    _read(db, u.id, me)
    analyses = []
    if is_staff(me):   # the user's recent analyses, to attach or diagnose
        analyses = [_pred(p) for p in db.query(Prediction).filter(Prediction.user_id == u.id)
                    .order_by(Prediction.created_at.desc()).limit(12).all()]
    # patients: how many of their care team are online right now (the green dot on "Your care team")
    team_online = 0 if is_staff(me) else len({str(i) for i in _staff_ids(db, u)} & live_service.online_ids())
    doc = assigned_doctor(db, u.id)
    return {"user": _user_card(u), "messages": [_out(db, m, me, names) for m in rows], "analyses": analyses,
            "staff": is_staff(me), "team_online": team_online, "assigned": _user_card(doc) if doc else None,
            "can_assign": me.role in ADMINS}


class AssignIn(BaseModel):
    doctor_id: uuid.UUID | None = None


@router.post("/{uid}/assign")
def assign(uid: uuid.UUID, body: AssignIn, request: Request, db: Session = Depends(get_db),
           me: User = Depends(get_current_user)) -> dict:
    """Admin: pass a patient's conversation to a doctor (or take it back with doctor_id null). Messages reach the
    admins first; from now on the doctor sees the conversation and is told about each new message."""
    if me.role not in ADMINS:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an administrator can assign a conversation")
    u = _thread_user(db, me, uid)
    doc = None
    if body.doctor_id:
        doc = db.get(User, body.doctor_id)
        if doc is None or not doc.is_active or doc.role != "clinician" or \
                (not clinic_service.is_global(me) and doc.clinic_id != me.clinic_id):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Doctor not found")
    from services.settings_service import get as _get_setting, set_value
    cur = _get_setting(ASSIGN_KEY)
    if doc:
        cur[str(u.id)] = str(doc.id)
    else:
        cur.pop(str(u.id), None)
    set_value(db, ASSIGN_KEY, cur, me.email)
    audit(db, request, "message.assign", me, target_type="user", target_id=u.id,
          details={"doctor": str(doc.id) if doc else None})
    if doc:
        tell(db, [doc.id], {"type": "dm.assigned", "thread": str(u.id), "by_id": str(me.id)},
             "Conversation passed to you", f"{me.full_name} asked you to answer {u.full_name}.", "/messages",
             "Open the conversation", clinic=u.clinic_id)
        tell(db, [u.id], {"type": "dm.assigned", "thread": str(u.id), "by_id": str(me.id)},
             "A doctor joined your conversation", f"Dr {doc.full_name} will answer your messages.", "/messages",
             "Open messages", clinic=u.clinic_id)
    return {"assigned": _user_card(doc) if doc else None}


@router.get("/{uid}/doctors")
def doctors(uid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> list[dict]:
    """Admin: the clinic's doctors this conversation can be passed to."""
    if me.role not in ADMINS:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an administrator can assign a conversation")
    u = _thread_user(db, me, uid)
    q = db.query(User).filter(User.role == "clinician", User.is_active.is_(True))
    if not clinic_service.is_global(me) or u.clinic_id:
        q = q.filter(User.clinic_id == u.clinic_id)
    return [_user_card(d) for d in q.order_by(User.full_name).limit(100).all()]


@router.post("/{uid}", status_code=201)
@limiter.limit("60/minute")
async def send(uid: uuid.UUID, request: Request, body: str | None = Form(None), photo: UploadFile | None = File(None),
               prediction_id: uuid.UUID | None = Form(None), diagnosis: str | None = Form(None),
               db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    u = _thread_user(db, me, uid)
    text = clean_text(body, 4000, multiline=True) if body else None
    diag = None
    if diagnosis:
        if not is_staff(me):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the care team can send a diagnosis")
        try:
            d = json.loads(diagnosis)
        except ValueError as e:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Diagnosis is not valid") from e
        cond = clean_text(str(d.get("condition") or ""), 120)
        if not cond:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Write the condition")
        urg = d.get("urgency") if d.get("urgency") in URGENCY else "routine"
        diag = {"condition": cond, "urgency": urg, "advice": clean_text(str(d.get("advice") or ""), 2000, multiline=True) or None,
                "by": me.full_name}
    pred = None
    if prediction_id:
        pred = db.get(Prediction, prediction_id)
        if pred is None or pred.user_id != u.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")
    name = None
    if photo is not None and photo.filename:
        data = await photo.read(MAX_PHOTO + 1)
        if len(data) > MAX_PHOTO:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Photos must be under 10 MB")
        CHAT_DIR.mkdir(parents=True, exist_ok=True)
        name = f"dm_{uuid.uuid4().hex}.jpg"
        (CHAT_DIR / name).write_bytes(_clean_photo(data))
    if not (text or name or diag or pred):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Write a message or add a photo")
    m = DirectMessage(thread_id=u.id, sender_id=me.id, body=text, photo=name, diagnosis=diag,
                      prediction_id=pred.id if pred else None)
    db.add(m)
    db.commit()
    _read(db, u.id, me)
    audit(db, request, "message.send", me, target_type="user", target_id=u.id,
          details={"photo": bool(name), "diagnosis": bool(diag), "analysis": bool(pred)})
    people = ({u.id} | _staff_ids(db, u)) - {me.id}
    title = f"Diagnosis from {me.full_name}" if diag else f"New message from {me.full_name}"
    tell(db, people, {"type": "dm.message", "thread": str(u.id), "id": str(m.id), "by_id": str(me.id)},
         title, "You have a new message in SkinFair.", "/messages", "Reply in SkinFair", clinic=u.clinic_id,
         quote=text or (f"Diagnosis: {diag['condition']}" + (f" ({diag['urgency']})" if diag.get("urgency") else "")
                      + (f". {diag['advice']}" if diag.get("advice") else "") if diag else None)
         or ("Sent you a photo." if name else None))
    return _out(db, m, me, _names(db, [me.id]))


@router.post("/{uid}/typing", status_code=204)
@limiter.limit("30/minute")
def typing(uid: uuid.UUID, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> None:
    u = _thread_user(db, me, uid)
    people = ({u.id} | _staff_ids(db, u)) - {me.id}
    live_service.publish({"type": "dm.typing", "thread": str(u.id), "by_id": str(me.id), "by": me.full_name}, user_ids=people)


@router.get("/{uid}/{mid}/photo")
def photo(uid: uuid.UUID, mid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(get_current_user)):
    u = _thread_user(db, me, uid)
    m = db.query(DirectMessage).filter(DirectMessage.id == mid, DirectMessage.thread_id == u.id).first()
    if not m or not m.photo or "/" in m.photo or not (CHAT_DIR / m.photo).is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    return FileResponse(CHAT_DIR / m.photo, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


def _may_change(m: DirectMessage, me: User) -> bool:
    """A super admin may edit or delete any message; everyone may change their own within 15 minutes."""
    if me.role == "super_admin":
        return True
    if m.sender_id != me.id:
        return False
    made = m.created_at if m.created_at.tzinfo else m.created_at.replace(tzinfo=now().tzinfo)
    return (now() - made).total_seconds() <= 15 * 60


class EditIn(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


@router.patch("/{uid}/{mid}")
def edit(uid: uuid.UUID, mid: uuid.UUID, body: EditIn, request: Request, db: Session = Depends(get_db),
         me: User = Depends(get_current_user)) -> dict:
    """Edit a message's text (super admin: any message; others: their own within 15 minutes). Marked as edited."""
    u = _thread_user(db, me, uid)
    m = db.query(DirectMessage).filter(DirectMessage.id == mid, DirectMessage.thread_id == u.id).first()
    if not m:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
    if not _may_change(m, me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a super admin can edit this message")
    text = clean_text(body.body, 4000, multiline=True)
    if not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Write the new text")
    m.body, m.edited_at = text, now()
    db.commit()
    audit(db, request, "message.edit", me, target_type="user", target_id=u.id, details={"message": str(m.id),
                                                                                       "by_super_admin": m.sender_id != me.id})
    live_service.publish({"type": "dm.edited", "thread": str(u.id), "id": str(m.id)}, user_ids=list({u.id} | _staff_ids(db, u)))
    return _out(db, m, me, _names(db, [m.sender_id]))


@router.delete("/{uid}/{mid}")
def withdraw(uid: uuid.UUID, mid: uuid.UUID, request: Request, db: Session = Depends(get_db),
             me: User = Depends(get_current_user)) -> dict:
    """Delete a message: a super admin any message; others their own within 15 minutes of sending it."""
    u = _thread_user(db, me, uid)
    m = db.query(DirectMessage).filter(DirectMessage.id == mid, DirectMessage.thread_id == u.id).first()
    if not m or (m.sender_id != me.id and me.role != "super_admin"):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
    if not _may_change(m, me):
        raise HTTPException(status.HTTP_409_CONFLICT, "Messages can only be withdrawn within 15 minutes")
    if m.photo and "/" not in m.photo:
        (CHAT_DIR / m.photo).unlink(missing_ok=True)
    db.delete(m)
    db.commit()
    audit(db, request, "message.withdraw" if m.sender_id == me.id else "message.delete_by_super_admin", me,
          target_type="user", target_id=u.id)
    live_service.publish({"type": "dm.deleted", "thread": str(u.id), "id": str(mid)},
                         user_ids=list(({u.id} | _staff_ids(db, u))))
    return {"deleted": True}
