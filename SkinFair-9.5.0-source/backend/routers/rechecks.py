"""9.13 re-check reminders: "re-check this spot in N weeks" on a result (lesion or skin-photo analysis)."""
from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import Prediction, Recheck, SkinAnalysis, User
from services.audit_service import audit
from services.auth_service import get_current_user, now

router = APIRouter(prefix="/rechecks", tags=["reminders"])


def _out(r: Recheck) -> dict:
    return {"id": str(r.id), "kind": r.kind, "analysis_id": str(r.analysis_id), "label": r.label, "due_at": r.due_at,
            "done": r.done_at is not None, "due": r.done_at is None and r.due_at <= now()}


class RecheckIn(BaseModel):
    kind: str = Field(pattern="^(lesion|skin)$")
    analysis_id: uuid.UUID
    weeks: int = Field(ge=1, le=52)


@router.get("")
def mine(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[dict]:
    rows = (db.query(Recheck).filter(Recheck.owner_id == user.id, Recheck.done_at.is_(None))
            .order_by(Recheck.due_at).limit(100).all())
    return [_out(r) for r in rows]


@router.post("", status_code=201)
def create(body: RecheckIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    from routers.history import _scope
    if body.kind == "lesion":
        p = _scope(db, user).filter(Prediction.id == body.analysis_id).first()
        if p is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")
        from services.ml_service import CLASS_INFO
        label = " · ".join(x for x in (CLASS_INFO[p.predicted_class][0], p.lesion_site, p.patient_ref) if x)
    else:
        a = db.get(SkinAnalysis, body.analysis_id)
        if a is None or (a.user_id != user.id and user.role not in ("admin", "super_admin")):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")
        from services.skin_names import label as skin_label
        label = f"Skin photo · {skin_label(a.top_condition)}"
    # one open reminder per analysis and person: setting it again moves the date
    r = db.query(Recheck).filter(Recheck.owner_id == user.id, Recheck.analysis_id == body.analysis_id,
                                 Recheck.done_at.is_(None)).first()
    if r is None:
        r = Recheck(owner_id=user.id, kind=body.kind, analysis_id=body.analysis_id, label=label[:120], due_at=now())
        db.add(r)
    r.due_at, r.notified_at = now() + timedelta(weeks=body.weeks), None
    db.commit()
    audit(db, request, "recheck.create", user, target_type=body.kind, target_id=body.analysis_id, details={"weeks": body.weeks})
    return _out(r)


@router.delete("/{rid}", status_code=204)
def done(rid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> None:
    r = db.get(Recheck, rid)
    if r is None or r.owner_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Reminder not found")
    r.done_at = now()
    db.commit()


def run(db: Session) -> tuple[str, dict]:
    """Automation job: tell each owner when a re-check is due (once)."""
    from services.care_service import tell
    due = db.query(Recheck).filter(Recheck.done_at.is_(None), Recheck.notified_at.is_(None), Recheck.due_at <= now()).all()
    for r in due:
        tell(db, [r.owner_id], {"type": "recheck.due", "id": str(r.id)}, "Time to re-check your spot",
             f"Take a new photo of {r.label} to see if it has changed.", "/predict", "Take a new photo", email_always=True)
        r.notified_at = now()
    db.commit()
    return f"sent {len(due)} re-check reminder(s)", {"rechecks": len(due)}
