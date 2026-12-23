"""10.0 3D skin scan (see services/scan3d_service.py)."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import Scan3D, User
from routers.beauty import _image, _remove_file
from services.audit_service import audit
from services.auth_service import feature_required

router = APIRouter(prefix="/scan3d", tags=["3D scan"])
STAFF = ("admin", "super_admin")


def _out(s: Scan3D) -> dict:
    return {"id": str(s.id), "image_url": s.image_path, "label": s.label, "created_at": s.created_at,
            "user_id": str(s.user_id), **(s.result or {})}


def _hide_centre(img):
    """The spot sits in the middle of a 3D scan photo, and a round mole looks like a coin to the scale finder.
    Cover the middle with the photo's own average colour so only a real coin, ruler or sticker beside it is found."""
    from PIL import ImageDraw, ImageStat
    im = img.convert("RGB").copy()
    w, h = im.size
    r = int(min(w, h) * 0.2)
    fill = tuple(int(v) for v in ImageStat.Stat(im).median)
    ImageDraw.Draw(im).ellipse((w // 2 - r, h // 2 - r, w // 2 + r, h // 2 + r), fill=fill)
    return im


@router.post("")
@limiter.limit(settings.RATE_LIMIT_PREDICT)
def scan(request: Request, files: list[UploadFile] = File(...), coin_mm: float | None = Form(None, gt=5, le=60),
         label: str | None = Form(None, max_length=80), db: Session = Depends(get_db),
         user: User = Depends(feature_required("scan_3d"))) -> dict:
    from services import scan3d_service as s3
    if not 3 <= len(files) <= 8:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send 3 to 8 photos of the same spot")
    imgs = [_image(f) for f in files]
    mid = imgs[len(imgs) // 2]
    mmpp, scale = None, None
    try:   # a sticker, ruler or coin in the middle photo gives millimetres
        import auto_scale
        scale = auto_scale.detect(_hide_centre(mid), coin_mm)
        if scale.get("found"):
            mmpp = float(scale["mm_per_px"])
    except Exception:  # noqa: BLE001 - shape only then
        scale = None
    try:
        res = s3.analyse(imgs, mm_per_px=mmpp)
    except s3.ScanError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    if scale and scale.get("found"):
        res["scale"] = {"method": scale.get("method"), "label": scale.get("label")}
    stem = uuid.uuid4().hex
    (settings.STATIC_DIR / "uploads").mkdir(parents=True, exist_ok=True)
    im = mid.convert("RGB")
    im.thumbnail((1200, 1200))
    im.save(settings.STATIC_DIR / "uploads" / f"{stem}.jpg", quality=90)
    s = Scan3D(user_id=user.id, image_path=f"/static/uploads/{stem}.jpg", label=(label or "").strip()[:80] or None, result=res)
    db.add(s)
    db.commit()
    audit(db, request, "scan3d.create", user, target_type="scan3d", target_id=s.id,
          details={"height_mm": res.get("height_mm"), "photos": res.get("photos_used")})
    return _out(s)


@router.get("")
def scans(everyone: bool = False, db: Session = Depends(get_db), user: User = Depends(feature_required("scan_3d"))) -> list[dict]:
    q = db.query(Scan3D)
    if not (everyone and user.role in STAFF):
        q = q.filter(Scan3D.user_id == user.id)
    return [_out(s) for s in q.order_by(Scan3D.created_at.desc()).limit(50).all()]


@router.delete("/{sid}", status_code=204)
def delete(sid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(feature_required("scan_3d"))) -> None:
    s = db.get(Scan3D, sid)
    if s is None or (s.user_id != user.id and user.role not in STAFF):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    _remove_file(s.image_path)
    db.delete(s)
    db.commit()
    audit(db, request, "scan3d.delete", user, target_type="scan3d", target_id=sid)
