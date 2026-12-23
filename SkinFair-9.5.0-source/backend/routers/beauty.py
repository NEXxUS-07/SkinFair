"""10.0 face skin analysis (selfie) and product ingredient checker."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import FaceScan, ProductCheck, User
from services.audit_service import audit
from services.auth_service import feature_required

router = APIRouter(tags=["face & products"])
ALLOWED = {"image/jpeg", "image/png", "image/webp"}
STAFF = ("admin", "super_admin")


def _image(file: UploadFile):
    from services.ml_service import MLService
    if file.content_type not in ALLOWED:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Only JPG, PNG and WebP images are accepted")
    data = file.file.read(settings.MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if len(data) > settings.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Max file size is {settings.MAX_UPLOAD_MB} MB")
    try:
        return MLService.open_image(data)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This file is not a readable image") from e


def _scope(db: Session, model, user: User, everyone: bool):
    """Own records; with everyone=true admins see their clinic's (the super admin sees all clinics)."""
    from services import clinic_service
    q = db.query(model)
    if everyone and user.role in STAFF:
        return q if clinic_service.is_global(user) else q.filter(model.user_id.in_(clinic_service.clinic_user_ids(user)))
    return q.filter(model.user_id == user.id)


def can_see(db: Session, user: User, owner_id) -> bool:
    """The owner, an admin of the owner's clinic, or the super admin."""
    if owner_id == user.id:
        return True
    if user.role not in STAFF:
        return False
    from services import clinic_service
    if clinic_service.is_global(user):
        return True
    owner = db.get(User, owner_id)
    return owner is not None and owner.clinic_id == user.clinic_id


# ---------------------------------------------------------------- face
def _face_out(f: FaceScan) -> dict:
    return {"id": str(f.id), "image_url": f.image_path, "overall": f.overall, "created_at": f.created_at,
            "user_id": str(f.user_id), **(f.result or {})}


@router.post("/face/analyse")
@limiter.limit(settings.RATE_LIMIT_PREDICT)
def face_analyse(request: Request, file: UploadFile = File(...), sensitive: bool = Form(False), pregnant: bool = Form(False),
                 save: bool = Form(True), db: Session = Depends(get_db), user: User = Depends(feature_required("face_check"))) -> dict:
    from services import face_service as fs
    img = _image(file)
    try:
        res = fs.analyse(img, sensitive=sensitive, pregnant=pregnant)
    except fs.FaceError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    prev = db.query(FaceScan).filter(FaceScan.user_id == user.id).order_by(FaceScan.created_at.desc()).first()
    if prev:   # change since the last selfie
        res["change"] = {k: res["scores"][k] - (prev.result or {}).get("scores", {}).get(k, res["scores"][k]) for k in res["scores"]}
        res["previous_at"] = prev.created_at.isoformat()
    if not save:
        return res
    stem = uuid.uuid4().hex
    (settings.STATIC_DIR / "uploads").mkdir(parents=True, exist_ok=True)
    im = img.convert("RGB")
    im.thumbnail((900, 900))
    im.save(settings.STATIC_DIR / "uploads" / f"{stem}.jpg", quality=88)
    f = FaceScan(user_id=user.id, image_path=f"/static/uploads/{stem}.jpg", overall=res["overall"], result=res)
    db.add(f)
    db.commit()
    audit(db, request, "face.analyse", user, target_type="face_scan", target_id=f.id, details={"overall": f.overall})
    return _face_out(f)


@router.get("/face/scans")
def face_scans(everyone: bool = False, limit: int = 30, db: Session = Depends(get_db),
               user: User = Depends(feature_required("face_check"))) -> list[dict]:
    rows = _scope(db, FaceScan, user, everyone).order_by(FaceScan.created_at.desc()).limit(max(1, min(limit, 200))).all()
    return [_face_out(f) for f in rows]


@router.delete("/face/scans/{sid}", status_code=204)
def face_delete(sid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(feature_required("face_check"))) -> None:
    f = db.get(FaceScan, sid)
    if f is None or not can_see(db, user, f.user_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    _remove_file(f.image_path)
    db.delete(f)
    db.commit()
    audit(db, request, "face.delete", user, target_type="face_scan", target_id=sid)


def _remove_file(url: str | None) -> None:
    if url and url.startswith("/static/uploads/"):
        try:
            (settings.STATIC_DIR / "uploads" / url.rsplit("/", 1)[1]).unlink(missing_ok=True)
        except OSError:
            pass


# ---------------------------------------------------------------- products
class CheckIn(BaseModel):
    text: str = Field(min_length=2, max_length=6000)
    product_name: str | None = Field(None, max_length=120)
    skin_type: str = Field("normal", pattern="^(normal|dry|oily|combination|sensitive)$")
    conditions: list[str] = Field(default_factory=list, max_length=6)
    save: bool = True


@router.post("/ingredients/read")
@limiter.limit(settings.RATE_LIMIT_PREDICT)
def ingredients_read(request: Request, file: UploadFile = File(...), user: User = Depends(feature_required("ingredient_check"))) -> dict:
    """Photo of a label -> its text (the person checks and corrects it before the check)."""
    from services import ingredient_service as ing
    if not ing.ocr_available():
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Label reading is not installed on this server: type the ingredients instead")
    text = ing.read_label(_image(file))
    if not text.strip():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "No text found. Take a sharp, close photo of the ingredient list in good light.")
    return {"text": text, "ingredients": ing.split_ingredients(text)}


@router.post("/ingredients/check")
def ingredients_check(body: CheckIn, request: Request, db: Session = Depends(get_db),
                      user: User = Depends(feature_required("ingredient_check"))) -> dict:
    from services import ingredient_service as ing
    allergies = [a for a in (user.allergies or "").replace(";", ",").split(",") if a.strip()]
    res = ing.check(body.text, body.skin_type, body.conditions, allergies)
    res["your_allergies"] = allergies
    if body.save and res["count"]:
        pc = ProductCheck(user_id=user.id, product_name=(body.product_name or "").strip()[:120] or None, verdict=res["verdict"], result=res)
        db.add(pc)
        db.commit()
        res["id"] = str(pc.id)
        audit(db, request, "ingredients.check", user, target_type="product_check", target_id=pc.id, details={"verdict": pc.verdict})
    return res


@router.get("/ingredients/checks")
def ingredient_checks(everyone: bool = False, db: Session = Depends(get_db), user: User = Depends(feature_required("ingredient_check"))) -> list[dict]:
    rows = _scope(db, ProductCheck, user, everyone).order_by(ProductCheck.created_at.desc()).limit(50).all()
    return [{"id": str(r.id), "product_name": r.product_name, "verdict": r.verdict, "created_at": r.created_at,
             "title": (r.result or {}).get("title"), "count": (r.result or {}).get("count")} for r in rows]


@router.get("/ingredients/checks/{cid}")
def ingredient_check_get(cid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(feature_required("ingredient_check"))) -> dict:
    r = db.get(ProductCheck, cid)
    if r is None or not can_see(db, user, r.user_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return {"id": str(r.id), "product_name": r.product_name, "created_at": r.created_at, **(r.result or {})}


@router.delete("/ingredients/checks/{cid}", status_code=204)
def ingredient_check_delete(cid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(feature_required("ingredient_check"))) -> None:
    r = db.get(ProductCheck, cid)
    if r is None or not can_see(db, user, r.user_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    db.delete(r)
    db.commit()


class AllergiesIn(BaseModel):
    allergies: str = Field("", max_length=300)


@router.put("/ingredients/allergies")
def set_allergies(body: AllergiesIn, db: Session = Depends(get_db), user: User = Depends(feature_required("ingredient_check"))) -> dict:
    user.allergies = ", ".join(a.strip() for a in body.allergies.replace(";", ",").split(",") if a.strip())[:300] or None
    db.commit()
    return {"allergies": user.allergies or ""}
