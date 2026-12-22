"""3D body map mole pins (9.10): pin a mole on the 3D body, link its analyses and follow it over time."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import MolePin, Prediction, User
from routers.history import RISK_RANK, _scope
from services.audit_service import audit
from services.auth_service import get_current_user
from services.ml_service import CLASS_INFO

router = APIRouter(prefix="/moles", tags=["lesion tracking"])


def _history(db: Session, user: User, pin: MolePin) -> list[dict]:
    ids = [uuid.UUID(i) for i in pin.prediction_ids or []]
    if not ids:
        return []
    rows = _scope(db, user).filter(Prediction.id.in_(ids)).order_by(Prediction.created_at).all()
    return [{"id": str(p.id), "predicted_class": p.predicted_class, "name": CLASS_INFO[p.predicted_class][0],
             "risk": CLASS_INFO[p.predicted_class][1], "confidence": p.confidence, "image_url": p.image_path,
             "created_at": p.created_at.isoformat()} for p in rows]


def _out(db: Session, user: User, pin: MolePin, full: bool = False) -> dict:
    hist = _history(db, user, pin)
    last = hist[-1] if hist else None
    trend = None
    if len(hist) >= 2:
        d = RISK_RANK[hist[-1]["risk"]] - RISK_RANK[hist[-2]["risk"]]
        trend = "worse" if d > 0 else "better" if d < 0 else "same"
    out = {"id": str(pin.id), "patient_ref": pin.patient_ref, "label": pin.label, "site": pin.site, "pos": [pin.x, pin.y, pin.z], "note": pin.note,
           "count": len(hist), "last": last, "risk": last["risk"] if last else None, "trend": trend,
           "created_at": pin.created_at.isoformat()}
    if full:
        out["history"] = hist
    return out


def _mine(db: Session, user: User, mid: uuid.UUID) -> MolePin:
    pin = db.get(MolePin, mid)
    if pin is None or pin.owner_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Mole not found")
    return pin


def _check_pred(db: Session, user: User, pid: uuid.UUID | None) -> None:
    if pid and not _scope(db, user).filter(Prediction.id == pid).first():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")


class PinIn(BaseModel):
    patient_ref: str | None = Field(default=None, max_length=64)   # staff pin moles per patient; empty = own body
    label: str = Field(min_length=1, max_length=80)
    site: str | None = Field(default=None, max_length=40)
    pos: list[float] = Field(min_length=3, max_length=3)
    note: str | None = Field(default=None, max_length=500)
    prediction_id: uuid.UUID | None = None


class PinPatch(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=80)
    note: str | None = Field(default=None, max_length=500)
    link: uuid.UUID | None = None      # add this analysis to the mole
    unlink: uuid.UUID | None = None


@router.get("")
def list_pins(patient_ref: str | None = Query(default=None, max_length=64), db: Session = Depends(get_db),
              user: User = Depends(get_current_user)) -> list[dict]:
    q = db.query(MolePin).filter(MolePin.owner_id == user.id)
    q = q.filter(MolePin.patient_ref == patient_ref) if patient_ref else q.filter(MolePin.patient_ref.is_(None))
    rows = q.order_by(MolePin.created_at).all()
    return [_out(db, user, p) for p in rows]


@router.get("/{mid}")
def get_pin(mid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    return _out(db, user, _mine(db, user, mid), full=True)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_pin(body: PinIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    if any(abs(v) > 3 for v in body.pos):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Point is off the body")
    if db.query(MolePin).filter(MolePin.owner_id == user.id).count() >= 200:
        raise HTTPException(status.HTTP_409_CONFLICT, "You can pin up to 200 moles")
    _check_pred(db, user, body.prediction_id)
    ref = (body.patient_ref or "").strip() or None
    if ref and not _scope(db, user).filter(Prediction.patient_ref == ref).first():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No analyses for this patient")
    pin = MolePin(owner_id=user.id, patient_ref=ref, label=body.label.strip(), site=body.site, x=body.pos[0], y=body.pos[1], z=body.pos[2],
                  note=body.note, prediction_ids=[str(body.prediction_id)] if body.prediction_id else [])
    db.add(pin)
    db.commit()
    audit(db, request, "mole.create", user, target_type="mole", target_id=str(pin.id))
    return _out(db, user, pin, full=True)


@router.patch("/{mid}")
def update_pin(mid: uuid.UUID, body: PinPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    pin = _mine(db, user, mid)
    if body.label is not None:
        pin.label = body.label.strip()
    if body.note is not None:
        pin.note = body.note or None
    ids = list(pin.prediction_ids or [])
    if body.link:
        _check_pred(db, user, body.link)
        if str(body.link) not in ids:
            ids.append(str(body.link))
    if body.unlink and str(body.unlink) in ids:
        ids.remove(str(body.unlink))
    pin.prediction_ids = ids
    db.commit()
    return _out(db, user, pin, full=True)


@router.delete("/{mid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_pin(mid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> None:
    pin = _mine(db, user, mid)
    db.delete(pin)
    db.commit()
    audit(db, request, "mole.delete", user, target_type="mole", target_id=str(mid))
