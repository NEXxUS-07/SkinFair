"""Data retention: delete patient photos and/or chat messages older than the months an admin sets.

Off by default (0 = keep for ever). Before deleting anything, an encrypted safety backup of the database is made;
if it fails, nothing is deleted. Photo files (photo, heat maps) of old analyses are removed but the analysis records
(result, review, history) are kept, so statistics and the change history stay intact. Chat messages (and their
photos) older than the limit are deleted.
"""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy.orm import Session

from config import settings
from models.db_models import CaseMessage, Prediction

REMOVED = "/photo-removed.svg"   # shown instead of a photo deleted by the retention policy


def run(db: Session, actor: str = "automation") -> dict:
    from services import backup_service
    from services.auth_service import now
    from services.settings_service import get, set_value
    cfg = get("retention")
    pm, cm = int(cfg.get("photos_months") or 0), int(cfg.get("chats_months") or 0)
    if not pm and not cm:
        return {"skipped": True, "reason": "retention is off"}
    t = now()
    old_preds = (db.query(Prediction).filter(Prediction.created_at < t - timedelta(days=30 * pm),
                                             Prediction.image_path.isnot(None)).all() if pm else [])
    old_preds = [p for p in old_preds if p.image_path != REMOVED]
    # 10.0: selfies and 3D scan photos follow the same photo limit
    from models.db_models import FaceScan, Scan3D
    old_new = []
    if pm:
        for model in (FaceScan, Scan3D):
            old_new += db.query(model).filter(model.created_at < t - timedelta(days=30 * pm), model.image_path.isnot(None)).all()
    old_msgs = db.query(CaseMessage).filter(CaseMessage.created_at < t - timedelta(days=30 * cm)).all() if cm else []
    if not old_preds and not old_msgs and not old_new:
        out = {"photos": 0, "messages": 0, "safety_backup": None}
    else:
        safety = None
        if backup_service.supported():
            safety = backup_service.create("safety")["name"]   # raises -> nothing deleted
        files = 0
        for p in old_preds:
            for rel in (p.image_path, p.gradcam_path, p.shap_path):
                if rel and rel.startswith("/static/"):
                    f = settings.STATIC_DIR / rel.removeprefix("/static/")
                    if f.is_file() and f.resolve().is_relative_to(settings.STATIC_DIR.resolve()):
                        f.unlink()
                        files += 1
            p.image_path, p.gradcam_path, p.shap_path = REMOVED, None, None
        from routers.beauty import _remove_file
        for r in old_new:
            _remove_file(r.image_path)
            r.image_path = None
            files += 1
        chat_dir = settings.DATA_DIR / "chat"
        for m in old_msgs:
            if m.photo and "/" not in m.photo:
                (chat_dir / m.photo).unlink(missing_ok=True)
            db.delete(m)
        db.commit()
        out = {"photos": len(old_preds) + len(old_new), "files": files, "messages": len(old_msgs), "safety_backup": safety}
    set_value(db, "retention", {**cfg, "last_run": t.isoformat(), "last_result": out}, actor)
    return out
