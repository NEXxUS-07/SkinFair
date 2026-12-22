"""Saved everyday skin-photo analyses. Each person sees only their own; admins see their clinic's, super admins all."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import SkinAnalysis, User
from services import clinic_service
from services.auth_service import get_current_user

router = APIRouter(prefix="/skin-analyses", tags=["skin analyses"])
ADMINS = {"admin", "super_admin"}


def _may_see(me: User, a: SkinAnalysis, owner: User | None) -> bool:
    if a.user_id == me.id or clinic_service.is_global(me):
        return True
    return me.role in ADMINS and owner is not None and owner.clinic_id == me.clinic_id


def _out(a: SkinAnalysis, owner: User | None) -> dict:
    return {**a.result, "id": str(a.id), "created_at": a.created_at, "image_url": a.image_path,
            "owner": {"id": str(owner.id), "name": owner.full_name} if owner else None}


@router.get("")
def recent(limit: int = Query(30, ge=1, le=100), mine: bool = False, user_id: uuid.UUID | None = None,
           db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> list[dict]:
    """Mine (patients and clinicians); the clinic's (admins); everyone's (super admins). Newest first.
    mine=true: only this person's own (the Results page, for admins too); user_id: one person's (admin panel)."""
    q = db.query(SkinAnalysis, User).outerjoin(User, User.id == SkinAnalysis.user_id)
    if mine:
        q = q.filter(SkinAnalysis.user_id == me.id)
    elif user_id is not None and me.role in ADMINS:
        q = q.filter(SkinAnalysis.user_id == user_id)
    if me.role not in ADMINS:
        q = q.filter(SkinAnalysis.user_id == me.id)
    elif not clinic_service.is_global(me):
        q = q.filter(User.clinic_id == me.clinic_id)
    rows = q.order_by(SkinAnalysis.created_at.desc()).limit(limit).all()
    return [{"id": str(a.id), "top_condition": a.top_condition, "probability": a.probability, "image_url": a.image_path,
             "created_at": a.created_at, "owner": {"id": str(u.id), "name": u.full_name} if u else None} for a, u in rows]


@router.get("/{aid}")
def one(aid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    a = db.get(SkinAnalysis, aid)
    owner = db.get(User, a.user_id) if a and a.user_id else None
    if a is None or not _may_see(me, a, owner):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")
    return _out(a, owner)


@router.delete("/{aid}", status_code=status.HTTP_204_NO_CONTENT)
def delete(aid: uuid.UUID, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> None:
    """Delete a skin-photo analysis and its photo: its owner, or an admin who may see it."""
    from config import settings
    from services.audit_service import audit
    a = db.get(SkinAnalysis, aid)
    owner = db.get(User, a.user_id) if a and a.user_id else None
    if a is None or not _may_see(me, a, owner):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")
    if a.user_id != me.id and me.role not in ADMINS:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner or an admin can delete it")
    paths = [a.image_path] + [v for k, v in (a.result or {}).items() if isinstance(v, str) and k.endswith(("_url", "_path"))]
    for p in paths:
        if p and p.startswith("/static/") and ".." not in p:
            (settings.STATIC_DIR / p.removeprefix("/static/")).unlink(missing_ok=True)
    top = a.top_condition
    db.delete(a)
    db.commit()
    audit(db, request, "skin_analysis.delete", me, target_type="skin_analysis", target_id=aid,
          details={"top_condition": top, "owner": str(owner.id) if owner else None})


@router.get("/{aid}/pdf")
def pdf(aid: uuid.UUID, request: Request, db: Session = Depends(get_db), me: User = Depends(get_current_user)):
    """The analysis as a one-page A4 PDF report (photo with the pointer, likely conditions, what helps, notice)."""
    from fastapi.responses import Response

    from services.audit_service import audit
    from services.skin_report_pdf import build_skin_report_pdf
    a = db.get(SkinAnalysis, aid)
    owner = db.get(User, a.user_id) if a and a.user_id else None
    if a is None or not _may_see(me, a, owner):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")
    data = build_skin_report_pdf(a, owner.full_name if owner else None, me.full_name)
    audit(db, request, "skin_analysis.pdf_export", me, target_type="skin_analysis", target_id=a.id)
    name = f"SkinFair-skin-report-{a.created_at:%Y%m%d}-{str(a.id)[:6].upper()}.pdf"
    return Response(data, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}"',
                                                                 "Cache-Control": "no-store"})
