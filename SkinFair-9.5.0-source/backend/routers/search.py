"""10.0 search everything: analyses, skin photos, product checks, 3D scans and (for admins) people, with the same
role scoping as the rest of the app (routers/history._scope)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import Prediction, ProductCheck, Scan3D, SkinAnalysis, User
from services.auth_service import get_current_user, is_admin
from services.ml_service import CLASS_INFO

router = APIRouter(tags=["search"])


@router.get("/search")
def search(q: str = Query(..., min_length=2, max_length=60), db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    from routers.history import _scope
    s = q.strip().lower()
    like = f"%{s}%"
    classes = [k for k, v in CLASS_INFO.items() if s in v[0].lower() or s == k]
    conds = [Prediction.patient_ref.ilike(like), Prediction.lesion_site.ilike(like), Prediction.notes.ilike(like)]
    if classes:
        conds.append(Prediction.predicted_class.in_(classes))
    preds = _scope(db, user).filter(or_(*conds)).order_by(Prediction.created_at.desc()).limit(6).all()
    out = {"analyses": [{"id": str(p.id), "title": CLASS_INFO[p.predicted_class][0],
                         "sub": " · ".join(x for x in (p.patient_ref, p.lesion_site, p.user.full_name if p.user and p.user_id != user.id else None) if x),
                         "created_at": p.created_at, "link": f"/report/{p.id}"} for p in preds]}
    from services import clinic_service
    sq = db.query(SkinAnalysis).filter(SkinAnalysis.top_condition.ilike(like))
    if not is_admin(user):
        sq = sq.filter(SkinAnalysis.user_id == user.id)
    elif not clinic_service.is_global(user):
        sq = sq.filter(SkinAnalysis.user_id.in_(clinic_service.clinic_user_ids(user)))
    out["skin"] = [{"id": str(a.id), "title": a.top_condition, "created_at": a.created_at, "link": f"/skin-analysis/{a.id}"}
                   for a in sq.order_by(SkinAnalysis.created_at.desc()).limit(5).all()]
    out["products"] = [{"id": str(r.id), "title": r.product_name or "Product", "sub": r.verdict, "link": "/products"}
                       for r in db.query(ProductCheck).filter(ProductCheck.user_id == user.id, ProductCheck.product_name.ilike(like)).limit(4).all()]
    out["scans"] = [{"id": str(r.id), "title": r.label or "3D scan", "link": "/scan-3d"}
                    for r in db.query(Scan3D).filter(Scan3D.user_id == user.id, Scan3D.label.ilike(like)).limit(4).all()]
    if is_admin(user):
        uq = db.query(User).filter(or_(User.full_name.ilike(like), User.email.ilike(like)))
        if not clinic_service.is_global(user):
            uq = uq.filter(User.id.in_(clinic_service.clinic_user_ids(user)))
        out["people"] = [{"id": str(u.id), "title": u.full_name, "sub": f"{u.email} · {u.role}", "link": f"/users?q={u.email}"}
                         for u in uq.limit(5).all()]
    return out
