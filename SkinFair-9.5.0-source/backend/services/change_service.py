"""Automatic lesion change check: when a new analysis is saved for a patient and body site that already has one,
compare it with the previous photo (services/lesion_change.py), store the result on the new analysis and notify the
owner and clinicians if the spot changed."""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone

from config import settings
from database import SessionLocal
from models.db_models import Prediction, User

log = logging.getLogger("skinfair.change")


def photo_path(p: Prediction):
    return settings.STATIC_DIR / p.image_path.removeprefix("/static/")


def previous_of(db, p: Prediction) -> Prediction | None:
    if not p.patient_ref or not p.lesion_site:
        return None
    q = (db.query(Prediction).filter(Prediction.patient_ref == p.patient_ref, Prediction.lesion_site == p.lesion_site,
                                     Prediction.id != p.id, Prediction.created_at <= p.created_at,
                                     Prediction.image_path.like("/static/%")))   # skip photos removed by retention
    if p.user_id:
        q = q.filter(Prediction.user_id == p.user_id)
    return q.order_by(Prediction.created_at.desc()).first()


def check_new(pid, notify: bool = True) -> dict | None:
    """Background job after a new analysis. Never raises."""
    from services import lesion_change
    try:
        with SessionLocal() as db:
            p = db.get(Prediction, uuid.UUID(str(pid)))
            if p is None:
                return None
            prev = previous_of(db, p)
            if prev is None:
                return None
            try:
                r = lesion_change.compare(photo_path(prev), photo_path(p))
                out = {"previous_id": str(prev.id), "previous_at": prev.created_at.isoformat(), "verdict": r["verdict"],
                       "findings": r["findings"], "change": r["change"],
                       "days": (p.created_at - prev.created_at).days, "checked_at": datetime.now(timezone.utc).isoformat()}
            except lesion_change.LesionNotFound as e:
                out = {"previous_id": str(prev.id), "verdict": "unknown", "findings": [], "error": str(e)}
            p.change_check = out
            db.commit()
            if out["verdict"] == "changed" and notify:
                _notify(db, p, out)
            return out
    except Exception:  # noqa: BLE001 - a background check must never break anything
        log.exception("change check failed for %s", pid)
        return None


def _notify(db, p: Prediction, out: dict) -> None:
    from services import email_service, live_service
    where = f"{p.lesion_site} ({p.patient_ref})"
    text = f"The spot on the {where} changed since {out['days']} days ago: " + "; ".join(out["findings"]) + \
        ". Please have it checked by a dermatologist."
    live_service.publish({"type": "lesion.changed", "title": "Lesion changed", "id": str(p.id), "text": text},
                         user_ids=[p.user_id], staff=True)
    owner = db.get(User, p.user_id) if p.user_id else None
    if owner and owner.is_active:
        email_service.send(email_service.security_notice_email(owner.email, owner.full_name, "A tracked spot has changed", text))
    try:
        from services import push_service
        push_service.notify_users(db, [p.user_id], "A tracked spot has changed", text, {"type": "lesion.changed", "id": str(p.id)})
    except Exception:  # noqa: BLE001
        log.exception("push for lesion change failed")
