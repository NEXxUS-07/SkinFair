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


def _zone():
    from zoneinfo import ZoneInfo
    from config import settings
    try:
        return ZoneInfo(settings.CLINIC_TZ)
    except Exception:  # noqa: BLE001
        return timezone.utc


def _slots(db: Session, doctor: User, days: int = 7) -> list[datetime]:
    """Free slots for a doctor in the next `days` days, inside clinic hours, not overlapping a booked check-up."""
    from config import settings
    tz, step = _zone(), max(10, settings.BOOKING_SLOT_MIN)
    start_s, end_s = (settings.BOOKING_HOURS.split("-") + ["17:00"])[:2]
    h0, m0 = (int(x) for x in start_s.split(":"))
    h1, m1 = (int(x) for x in end_s.split(":"))
    open_days = {int(d) for d in settings.BOOKING_DAYS.split(",") if d.strip().isdigit()}
    t0 = now()
    booked = [(a.scheduled_at if a.scheduled_at.tzinfo else a.scheduled_at.replace(tzinfo=timezone.utc), a.duration_min or step)
              for a in db.query(Appointment).filter(Appointment.doctor_id == doctor.id, Appointment.status == "scheduled",
                                                    Appointment.scheduled_at.isnot(None),
                                                    Appointment.scheduled_at > t0 - timedelta(hours=2)).all()]
    out = []
    local_today = t0.astimezone(tz).date()
    for d in range(days + 1):
        day = local_today + timedelta(days=d)
        if day.weekday() not in open_days:
            continue
        cur = datetime(day.year, day.month, day.day, h0, m0, tzinfo=tz)
        end = datetime(day.year, day.month, day.day, h1, m1, tzinfo=tz)
        while cur + timedelta(minutes=step) <= end:
            u = cur.astimezone(timezone.utc)
            if u > t0 + timedelta(minutes=30) and not any(b <= u < b + timedelta(minutes=dur) or u <= b < u + timedelta(minutes=step)
                                                           for b, dur in booked):
                out.append(u)
            cur += timedelta(minutes=step)
    return out


@router.get("/slots")
def slots(doctor_id: uuid.UUID, days: int = 7, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    """9.11: free time slots of one doctor, for booking a check-up directly."""
    doctor = db.get(User, doctor_id)
    if doctor is None or not doctor.is_active or doctor.role not in DOCTOR_ROLES:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Doctor not found")
    from config import settings
    return {"doctor": {"id": str(doctor.id), "name": doctor.full_name}, "timezone": settings.CLINIC_TZ,
            "slot_min": settings.BOOKING_SLOT_MIN, "slots": [s.isoformat() for s in _slots(db, doctor, max(1, min(days, 30)))]}


class SlotIn(BaseModel):
    doctor_id: uuid.UUID
    at: datetime
    mode: Literal["in_person", "video", "phone"] = "in_person"
    prediction_id: uuid.UUID | None = None
    reason: str | None = Field(None, max_length=1000)


@router.post("/book-slot", status_code=201)
def book_slot(body: SlotIn, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    """9.11: a patient books a free slot of a doctor; it is booked at once (no request step). The doctor is told."""
    from config import settings
    doctor = db.get(User, body.doctor_id)
    if doctor is None or not doctor.is_active or doctor.role not in DOCTOR_ROLES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a doctor from the list")
    p = _get(db, me, body.prediction_id) if body.prediction_id else None
    if p is not None and p.user_id != me.id and not is_admin(me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the patient can book a check-up on this result")
    at = body.at if body.at.tzinfo else body.at.replace(tzinfo=timezone.utc)
    if not any(abs((s - at).total_seconds()) < 60 for s in _slots(db, doctor, 30)):
        raise HTTPException(status.HTTP_409_CONFLICT, "That time is no longer free. Choose another slot.")
    if db.query(Appointment).filter(Appointment.patient_id == me.id, Appointment.status == "scheduled",
                                    Appointment.scheduled_at > now()).count() >= 5:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "You already have 5 upcoming check-ups")
    a = Appointment(prediction_id=p.id if p else None, patient_id=me.id, doctor_id=doctor.id, status="scheduled",
                    reason=clean_text(body.reason, 1000, multiline=True) or None, mode=body.mode, scheduled_at=at,
                    duration_min=settings.BOOKING_SLOT_MIN, reminded=False,
                    location=f"https://meet.jit.si/SkinFair-{secrets.token_urlsafe(12)}" if body.mode == "video" else None)
    db.add(a)
    db.commit()
    audit(db, request, "appointment.book_slot", me, target_type="appointment", target_id=a.id,
          details={"doctor": doctor.email, "at": at.isoformat()})
    local = at.astimezone(_zone()).strftime("%a %d %b %Y, %H:%M")
    tell(db, [doctor.id], {"type": "appointment.scheduled", "id": str(a.id), "by_id": str(me.id)},
         "New check-up booked", f"{me.full_name} booked {local} ({MODES[body.mode]}).", "/appointments",
         "See the appointment", email_always=True, sender=me.id)
    return _out(db, a, me)


@router.get("/{aid}")
def one(aid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    """One check-up, for the in-app video consult (9.10): its room link, the case and the people in it."""
    a = _visible(db, me).filter(Appointment.id == aid).first()
    if a is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Appointment not found")
    out = _out(db, a, me)
    p = db.get(Prediction, a.prediction_id) if a.prediction_id else None
    if p is not None and out["case"]:
        out["case"].update({"confidence": p.confidence, "lesion_site": p.lesion_site, "created_at": p.created_at,
                            "risk": CLASS_INFO[p.predicted_class][1], "notes": p.notes})
    return out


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
    if patient is None or not patient.is_active or (not is_global(me) and patient.clinic_id != me.clinic_id):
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


class CallIn(BaseModel):
    user_id: uuid.UUID | None = None          # staff: the patient to call. Patients: leave empty (their care team)
    prediction_id: uuid.UUID | None = None


@router.post("/call", status_code=201)
def call(body: CallIn, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    """9.11 instant video call: a private video room right now, between a patient and a doctor/admin of their clinic.
    It is saved as a video appointment (so it opens in the in-app consult screen next to the case); the other person
    is told on the bell, live, on the phone and by e-mail with a "Join" link."""
    from routers.messages import _staff_ids, assigned_doctor
    from services.clinic_service import is_global
    if _is_doctor(me) or is_admin(me):
        patient = db.get(User, body.user_id) if body.user_id else None
        if patient is None or not patient.is_active or patient.id == me.id or \
                (not is_global(me) and patient.clinic_id != me.clinic_id):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a patient from your clinic")
        doctor, other = me, patient
    else:
        patient = me
        doctor = assigned_doctor(db, me.id)
        if doctor is None or not doctor.is_active:
            staff = [db.get(User, i) for i in _staff_ids(db, me)]
            staff = sorted([u for u in staff if u and u.is_active and _is_doctor(u)], key=lambda u: (u.role != "clinician", u.full_name or ""))
            doctor = staff[0] if staff else None
        if doctor is None:
            raise HTTPException(status.HTTP_409_CONFLICT, "No doctor is available for a video call yet")
        other = doctor
    p = _get(db, me, body.prediction_id) if body.prediction_id else None
    a = Appointment(prediction_id=p.id if p else None, patient_id=patient.id, doctor_id=doctor.id, status="scheduled",
                    reason="Video call", mode="video", scheduled_at=now(), duration_min=20,
                    location=f"https://meet.jit.si/SkinFair-{secrets.token_urlsafe(12)}", reminded=True)
    db.add(a)
    db.commit()
    audit(db, request, "appointment.call", me, target_type="appointment", target_id=a.id, details={"with": other.email})
    tell(db, [other.id], {"type": "appointment.call", "id": str(a.id), "by_id": str(me.id)},
         f"Video call from {me.full_name}", f"{me.full_name} is waiting for you in a video call now.",
         f"/consult/{a.id}", "Join the video call", email_always=True, sender=me.id)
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
