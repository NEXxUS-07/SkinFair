"""10.0 admin panel: the new features at a glance (face scans, product checks, 3D scans, payments, plans), with who
made each record. Admins see their clinic, global admins and the super admin see everyone."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import FaceScan, PaymentOrder, ProductCheck, Scan3D, Subscription, User
from services.auth_service import require_admin
from services.settings_service import FEATURES

router = APIRouter(prefix="/admin/new-features", tags=["admin"])
NEW = ["face_check", "ingredient_check", "scan_3d", "payments"]


def _who(db: Session, ids) -> dict:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return {u.id: {"name": u.full_name, "email": u.email} for u in db.query(User).filter(User.id.in_(ids)).all()}


@router.get("")
def overview(db: Session = Depends(get_db), user: User = Depends(require_admin)) -> dict:
    from services import clinic_service, payment_service, settings_service
    scope = None if clinic_service.is_global(user) else clinic_service.clinic_user_ids(user)
    week = datetime.now(timezone.utc) - timedelta(days=7)

    def q(model):
        x = db.query(model)
        return x if scope is None else x.filter(model.user_id.in_(scope))

    def stats(model):
        return {"total": q(model).count(), "week": q(model).filter(model.created_at >= week).count()}

    face = q(FaceScan).order_by(FaceScan.created_at.desc()).limit(8).all()
    prod = q(ProductCheck).order_by(ProductCheck.created_at.desc()).limit(8).all()
    s3d = q(Scan3D).order_by(Scan3D.created_at.desc()).limit(8).all()
    pays = q(PaymentOrder).order_by(PaymentOrder.created_at.desc()).limit(10).all()
    who = _who(db, [r.user_id for r in [*face, *prod, *s3d, *pays]])
    paid = q(PaymentOrder).filter(PaymentOrder.status == "paid")
    revenue = {cur: int(total or 0) for cur, total in paid.with_entities(PaymentOrder.currency, func.sum(PaymentOrder.amount_minor)).group_by(PaymentOrder.currency).all()}
    now = datetime.now(timezone.utc)
    subs = db.query(Subscription).filter(Subscription.ends_at > now)
    if scope is not None:
        subs = subs.filter(Subscription.user_id.in_(scope))
    allowed = settings_service.get("features") or {}
    cfg = payment_service.public_config()

    def row(r, **extra):
        return {"id": str(r.id), "created_at": r.created_at, "user": who.get(r.user_id, {"name": "Deleted account", "email": ""}), **extra}

    return {
        "features": [{"key": k, "label": FEATURES[k], "roles": allowed.get(k, [])} for k in NEW],
        "face": {**stats(FaceScan), "avg_score": round(q(FaceScan).with_entities(func.avg(FaceScan.overall)).scalar() or 0),
                 "recent": [row(r, overall=r.overall) for r in face]},
        "products": {**stats(ProductCheck), "avoid": q(ProductCheck).filter(ProductCheck.verdict == "avoid").count(),
                     "recent": [row(r, name=r.product_name or "Product", verdict=r.verdict) for r in prod]},
        "scans": {**stats(Scan3D), "recent": [row(r, label=r.label or "Spot", height_mm=(r.result or {}).get("height_mm"),
                                                    flat=(r.result or {}).get("too_flat", False)) for r in s3d]},
        "payments": {"total": q(PaymentOrder).count(), "paid": paid.count(), "revenue": revenue, "active_plans": subs.count(),
                     "enabled": bool(cfg.get("enabled")), "gateway": cfg.get("gateway"), "test_mode": cfg.get("test_mode"),
                     "recent": [row(r, description=r.description, amount_minor=r.amount_minor, currency=r.currency, status=r.status, gateway=r.gateway) for r in pays]},
    }
