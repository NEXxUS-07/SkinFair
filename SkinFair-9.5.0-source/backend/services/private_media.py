"""Record-scoped image reads. Tickets work in image tags without exposing login tokens."""
import hashlib
import hmac
import re
import time
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from models.db_models import Prediction, ShareLink, SkinAnalysis, User, UserSession
from services.auth_service import _aware, bearer, get_current_user, now

router = APIRouter()
PRIVATE = re.compile(r'/static/(uploads|explanations)/[a-zA-Z0-9_-]+\.(?:jpg|png|jpeg)')


def allowed(db, user, url):
    from routers.history import _scope
    from routers.skin_analyses import _may_see
    if not PRIVATE.fullmatch(url):
        return False
    q = _scope(db, user).filter(or_(Prediction.image_path == url, Prediction.gradcam_path == url,
                                     Prediction.shap_path == url))
    if q.with_entities(Prediction.id).first():
        return True
    record = db.query(SkinAnalysis).filter_by(image_path=url).first()
    return bool(record and _may_see(user, record, db.get(User, record.user_id)))


def signature(url, claim):
    return hmac.new(settings.SECRET_KEY.encode(), f'media-v1|{url}|{claim}'.encode(), hashlib.sha256).hexdigest()


def ticket(url, kind, record_id):
    if not url or not PRIVATE.fullmatch(url):
        return url
    claim = f'{kind}.{record_id}.{int(time.time())+600}'
    return f'{url}?ticket={claim}.{signature(url, claim)}'


def valid(db, url, token):
    try:
        claim, mac = token.rsplit('.', 1)
        if not mac.isascii() or not hmac.compare_digest(signature(url, claim), mac):
            return False
        kind, ident, expiry = claim.split('.')
        if int(expiry) <= time.time() or kind not in ('share','session'):
            return False
        record = db.get(ShareLink if kind == 'share' else UserSession, uuid.UUID(ident))
    except (ValueError, TypeError):
        return False
    if not record or record.revoked_at or _aware(record.expires_at) <= now():
        return False
    if kind == 'share':
        return db.get(Prediction, record.prediction_id) is not None
    user = db.get(User, record.user_id)
    return bool(user and user.is_active and not record.approval and allowed(db, user, url))


class Images(BaseModel):
    paths: list[str] = Field(max_length=128)


@router.post(settings.API_PREFIX + '/media/tickets', include_in_schema=False)
def issue(body: Images, request: Request, user: User = Depends(get_current_user)):
    # The session and record scope are rechecked at read time, including after reassignment.
    return {p: ticket(p, 'session', request.state.session_id) for p in body.paths
            if len(p) <= 256 and PRIVATE.fullmatch(p)}


@router.get('/static/{folder}/{name}', include_in_schema=False)
def photo(folder: str, name: str, request: Request, ticket: str = '', db: Session = Depends(get_db),
          cred=Depends(bearer)):
    url = f'/static/{folder}/{name}'
    missing = HTTPException(404, 'Photo unavailable')
    if not PRIVATE.fullmatch(url):
        raise missing
    if ticket:
        if not valid(db, url, ticket):
            raise missing
    elif not allowed(db, get_current_user(request, cred, db), url):
        raise missing
    path = settings.STATIC_DIR / folder / name
    if not path.is_file() or path.is_symlink() or path.parent.is_symlink():
        raise missing
    return FileResponse(path, headers={'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer'})
