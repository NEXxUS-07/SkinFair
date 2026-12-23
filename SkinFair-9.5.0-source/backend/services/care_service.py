"""Shared helpers for appointments and the secure case chat: who is on a case, and how they are told.

People who have the app open get a live pop-up. Everyone else gets a push notification on their phone and an e-mail
that only says something is waiting (never the message or medical details).
"""
from __future__ import annotations

import logging
import uuid
from datetime import timedelta

from sqlalchemy.orm import Session

from models.db_models import Appointment, Prediction, User

log = logging.getLogger("skinfair.care")
DOCTOR_ROLES = {"clinician", "admin"}


def case_people(db: Session, p: Prediction) -> set:
    """The patient (owner) and the doctors on a case: assigned, reviewer, and doctors of its appointments."""
    ids = {p.user_id, p.assigned_to, p.reviewed_by}
    ids |= {a.doctor_id for a in db.query(Appointment).filter(Appointment.prediction_id == p.id).all()}
    return {i for i in ids if i}


def save_notifications(db: Session, user_ids, event: dict, title: str, text: str, path: str) -> None:
    """Keep the alert on the server for each person (the bell on every device, the phone's background check)."""
    from models.db_models import Notification
    for u in user_ids:
        db.add(Notification(user_id=u, kind=str(event.get("type", "info"))[:40], title=title[:200], text=(text or "")[:500],
                            link=(path or "")[:300], ref=str(event.get("id", ""))[:64]))
    db.commit()
    from services import live_service
    live_service.wake(user_ids)   # phones with the app closed get it at once


def staff_of(db: Session, clinic_id, exclude=None) -> list:
    """Administrators and clinicians of a clinic, and every super administrator (the people told about analyses)."""
    from sqlalchemy import or_
    q = db.query(User.id).filter(User.is_active.is_(True), or_(
        User.role == "super_admin",
        User.role.in_(("admin", "clinician")) & ((User.clinic_id == clinic_id) if clinic_id else User.clinic_id.is_(None))))
    return [i for (i,) in q.all() if i != exclude]


def _about(db: Session, event: dict) -> tuple:
    """(patient id, prediction id) an alert is about, for the e-mail's medical identity card."""
    t = str(event.get("type", ""))
    try:
        if t == "case.message" or t.startswith(("analysis", "prediction", "consult")):
            return event.get("by_id") if t.startswith("analysis") else None, event.get("case") or event.get("id")
        if t.startswith("dm."):
            return event.get("thread"), None
        if t.startswith("appointment."):
            a = db.get(Appointment, uuid.UUID(str(event.get("id"))))
            return (a.patient_id, a.prediction_id) if a else (None, None)
    except (ValueError, TypeError):
        pass
    return None, None


def tell(db: Session, user_ids, event: dict, title: str, text: str, path: str, button: str,
         staff_if_nobody: bool = False, email_always: bool = False, clinic=None, sender=None, quote: str | None = None) -> None:
    """Live event to all; push + e-mail to those who are not looking at the app right now. Never raises."""
    from services import email_service, live_service, push_service
    ids = [u for u in {*user_ids} if u]
    try:
        save_notifications(db, ids, event, title, text, path)
        live_service.publish({**event, "title": title, "text": text}, user_ids=ids, staff=staff_if_nobody and not ids, clinic=clinic)
        away = [u for u in ids if email_always or not live_service.connected(u)]
        if away:
            push_service.notify_users(db, away, title, text, {k: str(v) for k, v in event.items() if k in ("type", "id", "case")})
        sender_id = sender or event.get("by_id")
        patient_id, prediction_id = _about(db, event) if away else (None, None)
        for u in away:
            user = db.get(User, u)
            if user and user.is_active and user.email:
                pid = patient_id or (user.id if user.role == "patient" and not prediction_id else None)
                email_service.send(email_service.care_email(user.email, user.full_name, title, text, path, button,
                                                            sender_id=sender_id, patient_id=pid, prediction_id=prediction_id, quote=quote))
    except Exception as e:  # noqa: BLE001 - a failed notification must never break the action
        db.rollback()
        log.warning("care notification failed: %s", e)


def send_reminders(db: Session) -> tuple[str, dict]:
    """Automation job: remind patient and doctor about appointments in the next 24 hours (once)."""
    from services.auth_service import now
    t = now()
    due = db.query(Appointment).filter(Appointment.status == "scheduled", Appointment.reminded.is_(False),
                                       Appointment.scheduled_at.isnot(None),
                                       Appointment.scheduled_at <= t + timedelta(hours=24),
                                       Appointment.scheduled_at > t).all()
    for a in due:
        # 9.13: the clinic computer's own time zone (the app shows each person their own local time)
        loc = a.scheduled_at.astimezone()
        when = loc.strftime("%A %d %B at %H:%M ") + (loc.tzname() or "")
        tell(db, [a.patient_id, a.doctor_id], {"type": "appointment.reminder", "id": str(a.id)},
             "Appointment tomorrow", f"Reminder: your skin check-up is on {when}.", "/appointments",
             "See the appointment", email_always=True)
        a.reminded = True
    db.commit()
    return f"sent {len(due)} reminder(s)", {"reminders": len(due)}
