"""9.11 skin diary: each person notes how their skin felt (itching, pain 0-10, symptoms) and what they used (creams,
tablets) on a day. Shown on the timeline next to the photos. Staff of the clinic can read a patient's diary."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import DiaryEntry, MolePin, User
from sanitize import clean_text
from services import clinic_service
from services.audit_service import audit
from services.auth_service import get_current_user, now

router = APIRouter(prefix="/diary", tags=["skin diary"])
SYMPTOMS = ["itching", "pain", "bleeding", "redness", "swelling", "dryness", "flaking", "oozing", "burning", "growing", "colour change"]
STAFF = {"clinician", "admin", "super_admin"}
MAX_ENTRIES = 2000


class EntryIn(BaseModel):
    day: datetime | None = None
    itch: int = Field(0, ge=0, le=10)
    pain: int = Field(0, ge=0, le=10)
    symptoms: list[str] = Field(default_factory=list, max_length=11)
    treatments: str | None = Field(None, max_length=300)
    note: str | None = Field(None, max_length=1000)
    pin_id: uuid.UUID | None = None


def _out(e: DiaryEntry) -> dict:
    return {"id": str(e.id), "day": e.day, "itch": e.itch, "pain": e.pain, "symptoms": e.symptoms or [],
            "treatments": e.treatments, "note": e.note, "pin_id": str(e.pin_id) if e.pin_id else None, "created_at": e.created_at}


def _owner(db: Session, me: User, user_id: uuid.UUID | None) -> uuid.UUID:
    if user_id is None or user_id == me.id:
        return me.id
    if me.role not in STAFF:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can only read your own diary")
    u = db.get(User, user_id)
    if u is None or (not clinic_service.is_global(me) and u.clinic_id != me.clinic_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Patient not found")
    return user_id


@router.get("/symptoms")
def symptoms() -> list[str]:
    return SYMPTOMS


@router.get("")
def entries(user_id: uuid.UUID | None = None, limit: int = Query(200, ge=1, le=1000), db: Session = Depends(get_db),
            me: User = Depends(get_current_user)) -> list[dict]:
    owner = _owner(db, me, user_id)
    rows = db.query(DiaryEntry).filter(DiaryEntry.owner_id == owner).order_by(DiaryEntry.day.desc(), DiaryEntry.created_at.desc()).limit(limit).all()
    return [_out(e) for e in rows]


@router.post("", status_code=201)
def add(body: EntryIn, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    if db.query(DiaryEntry).filter(DiaryEntry.owner_id == me.id).count() >= MAX_ENTRIES:
        raise HTTPException(status.HTTP_409_CONFLICT, "The diary is full. Delete old entries first.")
    if body.pin_id is not None:
        pin = db.get(MolePin, body.pin_id)
        if pin is None or pin.owner_id != me.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Mole not found")
    day = body.day or now()
    day = day if day.tzinfo else day.replace(tzinfo=timezone.utc)
    if day > now().replace(hour=23, minute=59):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The day cannot be in the future")
    e = DiaryEntry(owner_id=me.id, day=day, itch=body.itch, pain=body.pain,
                   symptoms=[s for s in dict.fromkeys(body.symptoms) if s in SYMPTOMS],
                   treatments=clean_text(body.treatments, 300) or None, note=clean_text(body.note, 1000, multiline=True) or None,
                   pin_id=body.pin_id)
    db.add(e)
    db.commit()
    audit(db, request, "diary.add", me, target_type="diary", target_id=e.id)
    return _out(e)


@router.delete("/{eid}", status_code=204)
def remove(eid: uuid.UUID, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> None:
    e = db.get(DiaryEntry, eid)
    if e is None or e.owner_id != me.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entry not found")
    db.delete(e)
    db.commit()
    audit(db, request, "diary.delete", me, target_type="diary", target_id=eid)
