"""Mole map: re-photo reminders per spot (one patient's body site), set on the Lesion tracking page.

A reminder is due when the newest photo of that spot is older than its interval. The owner is told once per due
period (live notice, phone, e-mail when away), then again only after a new photo starts a new period.
"""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from models.db_models import Prediction, SpotReminder, User
from services.auth_service import _aware, now


def last_photo(db: Session, r: SpotReminder):
    q = db.query(func.max(Prediction.created_at)).filter(Prediction.patient_ref == r.patient_ref)
    q = q.filter(Prediction.lesion_site == r.site) if r.site != "unspecified" else q.filter(Prediction.lesion_site.is_(None))
    v = q.scalar()
    return _aware(v) if v else None


def state(db: Session, r: SpotReminder) -> dict:
    last = last_photo(db, r) or _aware(r.created_at)
    due_at = last + timedelta(days=r.every_days)
    return {"site": r.site, "patient_ref": r.patient_ref, "every_days": r.every_days, "last_photo_at": last,
            "due_at": due_at, "due": due_at <= now()}


def run(db: Session) -> tuple[str, dict]:
    """Automation job: tell owners about spots that are due for a new photo."""
    from services.care_service import tell
    told = 0
    rows = db.query(SpotReminder).all()
    for r in rows:
        s = state(db, r)
        if not s["due"] or (r.last_notified_at and _aware(r.last_notified_at) >= s["due_at"]):
            continue
        owner = db.get(User, r.owner_id)
        if not owner or not owner.is_active:
            continue
        r.last_notified_at = now()
        db.commit()
        weeks = max(1, (now() - s["last_photo_at"]).days // 7)
        tell(db, [owner.id], {"type": "spot.due", "id": r.patient_ref},
             "Time to re-photograph a spot",
             f"Patient {r.patient_ref}, {r.site}: the last photo was {weeks} week{'s' if weeks > 1 else ''} ago.",
             f"/timeline?patient={r.patient_ref}", "Open lesion tracking")
        told += 1
    return f"{told} spot reminder(s) sent ({len(rows)} set)", {"sent": told, "reminders": len(rows)}
