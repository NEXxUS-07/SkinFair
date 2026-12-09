"""Mole map re-photo reminders (Lesion tracking page): list and set one per patient spot."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import Prediction, SpotReminder, User
from routers.history import _scope
from services import spot_reminders
from services.audit_service import audit
from services.auth_service import get_current_user

router = APIRouter(prefix="/spot-reminders", tags=["lesion tracking"])


@router.get("")
def list_reminders(patient_ref: str = Query(..., min_length=1, max_length=64), db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)) -> list[dict]:
    rows = db.query(SpotReminder).filter(SpotReminder.owner_id == user.id, SpotReminder.patient_ref == patient_ref).all()
    return [spot_reminders.state(db, r) for r in rows]


class ReminderIn(BaseModel):
    patient_ref: str = Field(min_length=1, max_length=64)
    site: str = Field(min_length=1, max_length=40)
    every_days: int = Field(ge=0, le=730)     # 0 = off


@router.put("")
def set_reminder(body: ReminderIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    if not _scope(db, user).filter(Prediction.patient_ref == body.patient_ref).first():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No analyses for this patient")
    r = db.query(SpotReminder).filter(SpotReminder.owner_id == user.id, SpotReminder.patient_ref == body.patient_ref,
                                      SpotReminder.site == body.site).first()
    if body.every_days == 0:
        if r:
            db.delete(r)
            db.commit()
        out = {"site": body.site, "patient_ref": body.patient_ref, "every_days": 0, "due": False}
    else:
        if r is None:
            r = SpotReminder(owner_id=user.id, patient_ref=body.patient_ref, site=body.site, every_days=body.every_days)
            db.add(r)
        else:
            r.every_days, r.last_notified_at = body.every_days, None
        db.commit()
        out = spot_reminders.state(db, r)
    audit(db, request, "spot.reminder", user, target_type="patient", patient_ref=body.patient_ref,
          details={"site": body.site, "every_days": body.every_days})
    return out
