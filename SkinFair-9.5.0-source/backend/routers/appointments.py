"""Appointments: a patient asks for a check-up from a result; a doctor accepts and schedules it, or declines.

requested -> scheduled -> done, or declined / cancelled. A request may name a doctor; without one every clinician
sees it and the first to accept takes it (and is assigned the case, so they can open the analysis and chat).
"""
from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import Appointment, Prediction, User
from routers.history import _get
from sanitize import clean_text
from services.audit_service import audit
from services.auth_service import feature_required, get_current_user, is_admin, now
from services.care_service import DOCTOR_ROLES, tell
from services.ml_service import CLASS_INFO

router = APIRouter(prefix="/appointments", tags=["appointments"], dependencies=[Depends(feature_required("appointments"))])
MODES = {"in_person": "in person", "video": "video call", "phone": "phone call"}


def _is_doctor(u: User) -> bool:
    return u.role in DOCTOR_ROLES or u.role == "super_admin"


def _out(db: Session, a: Appointment, me: User) -> dict:
    patient, doctor = db.get(User, a.patient_id), db.get(User, a.doctor_id) if a.doctor_id else None
    p = db.get(Prediction, a.prediction_id) if a.prediction_id else None
    return {"id": str(a.id), "status": a.status, "reason": a.reason, "preferred": a.preferred, "mode": a.mode,
            "scheduled_at": a.scheduled_at, "duration_min": a.duration_min, "location": a.location,
            "doctor_note": a.doctor_note, "created_at": a.created_at, "updated_at": a.updated_at,
            "patient": {"id": str(a.patient_id), "name": patient.full_name if patient else None},
            "doctor": {"id": str(doctor.id), "name": doctor.full_name} if doctor else None,
            "case": {"id": str(p.id), "class": p.predicted_class, "class_name": CLASS_INFO[p.predicted_class][0],
                     "image_url": p.image_path, "patient_ref": p.patient_ref} if p else None,
            "mine": a.patient_id == me.id, "for_me": bool(a.doctor_id == me.id)}


def _visible(db: Session, me: User):
    from services import clinic_service
    q = db.query(Appointment)
    if clinic_service.is_global(me):
        return q
    mine = Appointment.patient_id.in_(clinic_service.clinic_user_ids(me))
    if is_admin(me):
        return q.filter(or_(mine, Appointment.doctor_id == me.id))
    cond = [Appointment.patient_id == me.id]
    if _is_doctor(me):
        cond += [Appointment.doctor_id == me.id, and_(Appointment.doctor_id.is_(None), Appointment.status == "requested", mine)]
    return q.filter(or_(*cond))


def _one(db: Session, me: User, aid: uuid.UUID) -> Appointment:
    a = _visible(db, me).filter(Appointment.id == aid).first()
    if not a:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    return a


@router.get("/doctors")
def doctors(db: Session = Depends(get_db), _: User = Depends(get_current_user)) -> list[dict]:
    from services.clinic_service import same_clinic
    rows = same_clinic(db.query(User).filter(User.role.in_(DOCTOR_ROLES), User.is_active.is_(True)), _).order_by(User.full_name).all()
    return [{"id": str(u.id), "name": u.full_name, "role": u.role} for u in rows]


@router.get("")
def list_(scope: Literal["all", "upcoming", "requests", "past"] = "all", db: Session = Depends(get_db),
          me: User = Depends(get_current_user)) -> list[dict]:
    q = _visible(db, me)
    t = now()
    if scope == "upcoming":
        q = q.filter(Appointment.status == "scheduled", Appointment.scheduled_at >= t - timedelta(hours=2))
    elif scope == "requests":
        q = q.filter(Appointment.status == "requested")
    elif scope == "past":
        q = q.filter(or_(Appointment.status.in_(["done", "declined", "cancelled"]),
                         and_(Appointment.status == "scheduled", Appointment.scheduled_at < t - timedelta(hours=2))))
    rows = q.order_by(Appointment.scheduled_at.is_(None), Appointment.scheduled_at, Appointment.created_at.desc()).limit(300).all()
    return [_out(db, a, me) for a in rows]


class RequestIn(BaseModel):
    prediction_id: uuid.UUID | None = None
    doctor_id: uuid.UUID | None = None
    reason: str | None = Field(None, max_length=1000)
    preferred: str | None = Field(None, max_length=200)
    mode: Literal["in_person", "video", "phone"] = "in_person"


@router.post("", status_code=201)
def request_(body: RequestIn, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    p = _get(db, me, body.prediction_id) if body.prediction_id else None
    if p is not None and p.user_id != me.id and not is_admin(me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the patient can ask for a check-up on this result")
    open_ = db.query(Appointment).filter(Appointment.patient_id == me.id, Appointment.status == "requested").count()
    if open_ >= 10:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "You already have 10 open requests. Wait for a reply first.")
    doctor = None
    if body.doctor_id:
        doctor = db.get(User, body.doctor_id)
        if doctor is None or not doctor.is_active or doctor.role not in DOCTOR_ROLES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a doctor from the list")
    a = Appointment(prediction_id=p.id if p else None, patient_id=me.id, doctor_id=doctor.id if doctor else None,
                    reason=clean_text(body.reason, 1000, multiline=True) or None,
                    preferred=clean_text(body.preferred, 200) or None, mode=body.mode)
    db.add(a)
    db.commit()
    audit(db, request, "appointment.request", me, target_type="appointment", target_id=a.id,
          patient_ref=p.patient_ref if p else None, details={"doctor": doctor.email if doctor else None})
    what = f" about {CLASS_INFO[p.predicted_class][0]}" if p else ""
    tell(db, [doctor.id] if doctor else [], {"type": "appointment.requested", "id": str(a.id), "by_id": str(me.id)},
         "New check-up request", f"{me.full_name} asked for a check-up{what}.", "/appointments", "Open the request",
         staff_if_nobody=True, clinic=me.clinic_id)
    return _out(db, a, me)


class ScheduleIn(BaseModel):
    scheduled_at: datetime
    duration_min: int = Field(20, ge=5, le=240)
    mode: Literal["in_person", "video", "phone"] | None = None
    location: str | None = Field(None, max_length=300)
    note: str | None = Field(None, max_length=1000)


def _require_doctor(me: User) -> None:
    if not _is_doctor(me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only doctors can do this")


@router.post("/{aid}/schedule")
def schedule(aid: uuid.UUID, body: ScheduleIn, request: Request, db: Session = Depends(get_db),
             me: User = Depends(get_current_user)) -> dict:
    """Accept a request (or move an appointment) to a date and time."""
    _require_doctor(me)
    a = _one(db, me, aid)
    if a.status not in ("requested", "scheduled"):
        raise HTTPException(status.HTTP_409_CONFLICT, f"This appointment is {a.status}")
    if a.doctor_id and a.doctor_id != me.id and not is_admin(me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This request is for another doctor")
    when = body.scheduled_at if body.scheduled_at.tzinfo else body.scheduled_at.replace(tzinfo=timezone.utc)
    if when < now() - timedelta(minutes=5):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a time in the future")
    moved = a.status == "scheduled"
    a.doctor_id = a.doctor_id or me.id
    a.status, a.scheduled_at, a.duration_min, a.reminded = "scheduled", when, body.duration_min, False
    a.mode = body.mode or a.mode
    a.location = clean_text(body.location, 300) or a.location
    if a.mode == "video" and not a.location:
        # a private video room (Jitsi Meet: free, works in any browser and phone, no account): long random name
        a.location = f"https://meet.jit.si/SkinFair-{secrets.token_urlsafe(12)}"
    a.doctor_note = clean_text(body.note, 1000, multiline=True) or a.doctor_note
    a.updated_at = now()
    if a.prediction_id:   # the doctor who takes the check-up is assigned the case (to open it and chat)
        p = db.get(Prediction, a.prediction_id)
        if p and not p.assigned_to:
            p.assigned_to, p.assigned_at = a.doctor_id, now()
    db.commit()
    audit(db, request, "appointment.schedule", me, target_type="appointment", target_id=a.id,
          details={"at": when.isoformat(), "moved": moved})
    doc = db.get(User, a.doctor_id)
    text = (f"{doc.full_name} {'moved' if moved else 'booked'} your check-up to {when.strftime('%a %d %b %Y, %H:%M')} UTC "
            f"({MODES[a.mode]}).")
    tell(db, [a.patient_id], {"type": "appointment.scheduled", "id": str(a.id), "by_id": str(me.id)},
         "Check-up moved" if moved else "Check-up booked", text, "/appointments", "See the appointment")
    return _out(db, a, me)


class BookIn(ScheduleIn):
    patient_id: uuid.UUID
    doctor_id: uuid.UUID | None = None
    prediction_id: uuid.UUID | None = None
    reason: str | None = Field(None, max_length=1000)


@router.post("/book", status_code=201)
def book(body: BookIn, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    """An admin or doctor books a check-up for a patient directly (no request first). The patient is told on the bell,
    live and on the phone; the doctor too when an admin booked it for them."""
    if not (is_admin(me) or _is_doctor(me)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only admins and doctors can book check-ups")
    from services.clinic_service import clinic_user_ids, is_global
    patient = db.get(User, body.patient_id)
    if patient is None or not patient.is_active or (not is_global(me) and patient.id not in set(clinic_user_ids(me))):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a patient from your clinic")
    doctor = db.get(User, body.doctor_id) if body.doctor_id else (me if _is_doctor(me) else None)
    if doctor is None or not doctor.is_active or not _is_doctor(doctor):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a doctor from the list")
    p = _get(db, me, body.prediction_id) if body.prediction_id else None
    when = body.scheduled_at if body.scheduled_at.tzinfo else body.scheduled_at.replace(tzinfo=timezone.utc)
    if when < now() - timedelta(minutes=5):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a time in the future")
    mode = body.mode or "in_person"
    location = clean_text(body.location, 300) or None
    if mode == "video" and not location:
        location = f"https://meet.jit.si/SkinFair-{secrets.token_urlsafe(12)}"
    a = Appointment(prediction_id=p.id if p else None, patient_id=patient.id, doctor_id=doctor.id, status="scheduled",
                    reason=clean_text(body.reason, 1000, multiline=True) or None, mode=mode, scheduled_at=when,
                    duration_min=body.duration_min, location=location,
                    doctor_note=clean_text(body.note, 1000, multiline=True) or None, reminded=False)
    db.add(a)
    db.commit()
    audit(db, request, "appointment.book", me, target_type="appointment", target_id=a.id,
          details={"patient": patient.email, "doctor": doctor.email, "at": when.isoformat()})
    text = f"{doctor.full_name} will see you on {when.strftime('%a %d %b %Y, %H:%M')} UTC ({MODES[mode]})."
    tell(db, [patient.id], {"type": "appointment.scheduled", "id": str(a.id), "by_id": str(me.id)},
         "Check-up booked", text, "/appointments", "See the appointment")
    if doctor.id != me.id:
        tell(db, [doctor.id], {"type": "appointment.scheduled", "id": str(a.id), "by_id": str(me.id)},
             "Check-up booked for you", f"{patient.full_name}, {when.strftime('%a %d %b %Y, %H:%M')} UTC ({MODES[mode]}).",
             "/appointments", "See the appointment")
    return _out(db, a, me)


class NoteIn(BaseModel):
    note: str | None = Field(None, max_length=1000)


@router.post("/{aid}/decline")
def decline(aid: uuid.UUID, body: NoteIn, request: Request, db: Session = Depends(get_db),
            me: User = Depends(get_current_user)) -> dict:
    _require_doctor(me)
    a = _one(db, me, aid)
    if a.status not in ("requested", "scheduled"):
        raise HTTPException(status.HTTP_409_CONFLICT, f"This appointment is {a.status}")
    a.status, a.doctor_id = "declined", a.doctor_id or me.id
    a.doctor_note = clean_text(body.note, 1000, multiline=True) or a.doctor_note
    a.updated_at = now()
    db.commit()
    audit(db, request, "appointment.decline", me, target_type="appointment", target_id=a.id)
    tell(db, [a.patient_id], {"type": "appointment.declined", "id": str(a.id), "by_id": str(me.id)}, "Check-up request declined",
         f"{me.full_name} could not take your check-up request" + (": " + a.doctor_note if a.doctor_note else "."),
         "/appointments", "See the details")
    return _out(db, a, me)


@router.post("/{aid}/cancel")
def cancel(aid: uuid.UUID, body: NoteIn, request: Request, db: Session = Depends(get_db),
           me: User = Depends(get_current_user)) -> dict:
    a = _one(db, me, aid)
    if a.patient_id != me.id and a.doctor_id != me.id and not is_admin(me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the patient or the doctor can cancel")
    if a.status not in ("requested", "scheduled"):
        raise HTTPException(status.HTTP_409_CONFLICT, f"This appointment is {a.status}")
    a.status, a.updated_at = "cancelled", now()
    if body.note:
        a.doctor_note = clean_text(body.note, 1000, multiline=True)
    db.commit()
    audit(db, request, "appointment.cancel", me, target_type="appointment", target_id=a.id)
    other = a.doctor_id if me.id == a.patient_id else a.patient_id
    tell(db, [other], {"type": "appointment.cancelled", "id": str(a.id), "by_id": str(me.id)}, "Check-up cancelled",
         f"{me.full_name} cancelled the check-up.", "/appointments", "See the details")
    return _out(db, a, me)


@router.post("/{aid}/done")
def done(aid: uuid.UUID, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    _require_doctor(me)
    a = _one(db, me, aid)
    if a.status != "scheduled":
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a booked check-up can be marked as done")
    a.status, a.updated_at = "done", now()
    db.commit()
    audit(db, request, "appointment.done", me, target_type="appointment", target_id=a.id)
    return _out(db, a, me)


def _ics_text(s: str | None) -> str:
    return (s or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


@router.get("/{aid}/calendar.ics")
def calendar(aid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> Response:
    """Add the check-up to a calendar (Google, Outlook, Apple, phone)."""
    a = _one(db, me, aid)
    if a.status != "scheduled" or not a.scheduled_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "This check-up has no date yet")
    start = a.scheduled_at.astimezone(timezone.utc)
    fmt = "%Y%m%dT%H%M%SZ"
    doc = db.get(User, a.doctor_id) if a.doctor_id else None
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SkinFair//Appointments//EN", "BEGIN:VEVENT",
             f"UID:{a.id}@skinfair", f"DTSTAMP:{now().strftime(fmt)}", f"DTSTART:{start.strftime(fmt)}",
             f"DTEND:{(start + timedelta(minutes=a.duration_min)).strftime(fmt)}",
             f"SUMMARY:{_ics_text('Skin check-up' + (' with ' + doc.full_name if doc else ''))}",
             f"DESCRIPTION:{_ics_text(MODES[a.mode] + ('. ' + a.doctor_note if a.doctor_note else ''))}",
             f"LOCATION:{_ics_text(a.location)}", "BEGIN:VALARM", "TRIGGER:-PT1H", "ACTION:DISPLAY",
             "DESCRIPTION:Skin check-up", "END:VALARM", "END:VEVENT", "END:VCALENDAR"]
    return Response("\r\n".join(lines) + "\r\n", media_type="text/calendar",
                    headers={"Content-Disposition": 'attachment; filename="skin-check-up.ics"'})
