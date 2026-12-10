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
def recent(limit: int = Query(30, ge=1, le=100), db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> list[dict]:
    """Mine (patients and clinicians); the clinic's (admins); everyone's (super admins). Newest first."""
    q = db.query(SkinAnalysis, User).outerjoin(User, User.id == SkinAnalysis.user_id)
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
