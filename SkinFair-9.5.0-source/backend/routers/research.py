"""Local administrator enables a pinned experiment. It cannot replace or modify a saved prediction."""
import logging
from threading import Lock
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session
from config import settings
from database import get_db
from limiter import limiter
from models.db_models import User
from routers.history import _get
from services.audit_service import audit
from services.auth_service import require_super_admin
from services.ml_service import MLService
from services.research_ensemble import ResearchEnsemble

router = APIRouter(tags=['research'])
_guard = Lock()
_engine = None


@router.get('/research/ensemble/{pid}')
@limiter.limit('6/minute')
def compare(pid: UUID, request: Request, db: Session = Depends(get_db),
            user: User = Depends(require_super_admin)) -> dict:
    global _engine
    if not settings.RESEARCH_ENSEMBLE_SHA256:
        raise HTTPException(404, 'Research ensemble disabled')
    p = _get(db, user, pid)
    from services.private_media import PRIVATE
    if not PRIVATE.fullmatch(p.image_path) or not p.image_path.startswith('/static/uploads/'):
        raise HTTPException(404, 'Photo unavailable')
    path = settings.STATIC_DIR/'uploads'/p.image_path.split('/')[-1]
    if path.is_symlink() or not path.is_file() or path.parent.is_symlink():
        raise HTTPException(404, 'Photo unavailable')
    if not _guard.acquire(blocking=False):
        raise HTTPException(429, 'Research comparison busy')
    try:
        svc = MLService.instance()
        image = svc.open_image(path.read_bytes())
        if svc.screen(image, locate=False)['image_type'] != 'dermoscopic':
            raise HTTPException(422, 'Only screened dermoscopic images are supported')
        if _engine is None:
            _engine = ResearchEnsemble(settings.DATA_DIR/'research-ensemble', settings.RESEARCH_ENSEMBLE_SHA256)
        result = _engine.predict(image)
        audit(db, request, 'research.compare', user, target_type='prediction', target_id=pid)
        return {**result, 'existing_class':p.predicted_class}
    except HTTPException:
        raise
    except Exception:
        logging.getLogger(__name__).exception('Research comparison unavailable')
        raise HTTPException(503, 'Check research model integrity and availability') from None
    finally:
        _guard.release()
