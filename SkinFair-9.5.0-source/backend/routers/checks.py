"""9.8 extra checks: hair and scalp, and wounds and burns (type, severity, outline area and the healing chart).

Decision support only. A wound's size is in cm2 when the photo has a scale (two points tapped on a ruler or coin,
with the real distance); without one the area is a share of the photo, which is only comparable between photos taken
from the same distance.
"""
from __future__ import annotations

import json
import math
import uuid
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import Response
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from models.db_models import User, WoundCheck
from services import clinic_service
from services.auth_service import feature_required, get_current_user
from services.ml_service import MLService, ModelNotReadyError

router = APIRouter(prefix="/checks", tags=["scalp and wound checks"])
ALLOWED = {"image/jpeg", "image/png", "image/jpg"}

SCALP_ADVICE = {   # keys = the scalp model's classes (models/screening/scalp_head.pt)
    "Alopecia areata (patchy hair loss)": "Round, smooth patches of hair loss. It often regrows; a dermatologist can "
                                          "offer steroid injections or creams.",
    "Pattern, traction or pulling hair loss": "Gradual thinning, or loss from tight styles or pulling. Loosen styles; "
                                              "minoxidil and a dermatologist visit help pattern loss.",
    "Scalp psoriasis": "Thick silvery scales. Coal-tar or salicylic-acid shampoo; a doctor can prescribe a steroid lotion.",
    "Seborrhoeic dermatitis (dandruff)": "Greasy yellow flakes. Ketoconazole or selenium shampoo two to three times a week.",
    "Tinea capitis (scalp ringworm)": "Fungal infection, common in children. It needs antifungal tablets from a doctor.",
    "Folliculitis and scarring scalp conditions": "Inflamed hair follicles. See a doctor: scarring hair loss should be "
                                                  "treated early.",
}
WOUND_ADVICE = {   # keys = the wound model's classes (models/screening/wound_head.pt)
    "Burn": "Cool under running water for 20 minutes and cover loosely. Large, deep or facial burns need urgent care.",
    "Cut": "Press to stop the bleeding, clean with water and cover. Deep or gaping cuts need stitches.",
    "Abrasion (graze)": "Rinse out dirt, cover with a non-stick dressing and keep it moist while it heals.",
    "Laceration (torn wound)": "Press to stop the bleeding and get it checked: torn wounds often need closing.",
    "Bruise": "Cold pack for 15 minutes a few times on the first day. See a doctor if it is very large or keeps coming.",
    "Pressure ulcer (bed sore)": "Change position often and relieve pressure; a nurse should check the wound.",
    "Diabetic foot ulcer": "Keep weight off the foot and see your diabetes or foot team soon.",
    "Venous leg ulcer": "Raise the leg; compression (after a doctor's check) helps healing.",
    "Surgical wound": "Keep it clean and dry; watch for redness, warmth, pus or fever.",
    "Normal skin (no wound)": "No wound was recognised. Photograph the wound straight on, filling most of the frame.",
}
URGENT = ("Get medical help now if the wound has spreading redness, pus, a bad smell, fever, is very painful, deep, "
          "or a burn is larger than your palm or on the face, hands, feet or genitals.")


@lru_cache(maxsize=1)
def care_guide() -> dict:
    """9.9 treatment options per condition (services/care_guide.json; the phone app has the same file)."""
    return json.loads((Path(__file__).resolve().parents[1] / "services" / "care_guide.json").read_text())


def _care(kind: str, name: str | None) -> dict | None:
    g = care_guide()[kind].get(name or "")
    return {**g, "note": care_guide()["note"]} if g else None


def _image(svc: MLService, file: UploadFile):
    if file.content_type not in ALLOWED:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Only JPG and PNG images are accepted")
    data = file.file.read(settings.MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if len(data) > settings.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Max file size is {settings.MAX_UPLOAD_MB} MB")
    try:
        return svc.open_image(data)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Could not read the image") from e


def _not_ready(e: Exception):
    return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(e))


@router.get("/available")
def available(_: User = Depends(get_current_user)) -> dict:
    import lesion_outline as lo
    svc = MLService.instance()
    return {"scalp": svc.extra_available("scalp"), "wound": svc.extra_available("wound"),
            "wound_outline": lo.available(settings.MODELS_DIR, "wound"),
            "lesion_outline": lo.available(settings.MODELS_DIR, "lesion")}


@router.post("/scalp")
def scalp(file: UploadFile = File(...), _: User = Depends(feature_required("scalp_check"))) -> dict:
    svc = MLService.instance()
    img = _image(svc, file)
    try:
        r = svc.extra_check(img, "scalp")
    except ModelNotReadyError as e:
        raise _not_ready(e) from e
    for c in r["conditions"]:
        c["advice"] = SCALP_ADVICE.get(c["name"], "")
    top = r["conditions"][0]
    r["low_confidence"] = top["probability"] < 0.45
    if r.get("image_type") == "not_skin":
        r["warning"] = "The photo does not look like skin or scalp; the result may be wrong."
    elif r.get("image_type") == "dermoscopic":
        r["warning"] = "This looks like a close-up of a single spot, not the scalp. Use New analysis for moles and spots."
    elif r["low_confidence"]:
        r["warning"] = "The AI is not sure: none of the scalp conditions clearly fits. Retake the photo or ask a doctor."
    r["note"] = "Hair and scalp check: decision support only. A dermatologist confirms the cause of hair loss."
    r["summary"] = f"{top['name']} ({round(top['probability'] * 100)} %)"
    r["care"] = _care("scalp", top["name"])
    try:
        import scalp_areas
        r["areas"] = scalp_areas.analyse(img)
    except Exception:  # noqa: BLE001 - the condition result stands without the outlines
        r["areas"] = None
    return r


@router.post("/scale")
def scale(file: UploadFile = File(...), coin_mm: float | None = Form(None, gt=5, le=60),
          _: User = Depends(get_current_user)) -> dict:
    """9.9 automatic size scale: the SkinFair scale sticker, a ruler, or a coin of the given width."""
    import auto_scale
    return auto_scale.detect(_image(MLService.instance(), file), coin_mm)


@router.get("/scale-sticker.svg", response_class=Response)
def sticker() -> Response:
    """A printable A4 sheet of scale stickers (print at 100 %)."""
    import auto_scale
    return Response(auto_scale.sticker_svg(), media_type="image/svg+xml",
                    headers={"Content-Disposition": 'inline; filename="skinfair-scale-stickers.svg"'})


def _mm_per_px(scale_mm: float | None, scale_px: float | None) -> float | None:
    if scale_mm and scale_px and scale_px > 5:
        return scale_mm / scale_px
    return None


def _visible(db: Session, me: User):
    q = db.query(WoundCheck)
    return q if clinic_service.is_global(me) else q.filter(WoundCheck.user_id == me.id)


def _row(w: WoundCheck) -> dict:
    return {"id": str(w.id), "wound_name": w.wound_name, "image_url": w.image_path, "wound_type": w.wound_type,
            "area_cm2": w.area_cm2, "area_fraction": w.area_fraction, "created_at": w.created_at, **w.result}


@router.post("/wound")
def wound(request: Request, file: UploadFile = File(...), wound_name: str = Form("My wound", min_length=1, max_length=80),
          scale_mm: float | None = Form(None, gt=0, le=500), scale_px: float | None = Form(None, gt=0, le=20000),
          save: bool = Form(True), auto_scale: bool = Form(True), coin_mm: float | None = Form(None, gt=5, le=60),
          db: Session = Depends(get_db), user: User = Depends(feature_required("wound_check"))) -> dict:
    import lesion_outline as lo
    svc = MLService.instance()
    img = _image(svc, file)
    mmpp = _mm_per_px(scale_mm, scale_px)
    sc = {"mm_per_px": round(mmpp, 5), "method": "tapped"} if mmpp else None
    if not mmpp and auto_scale:
        import auto_scale as asc
        found = asc.detect(img, coin_mm)
        if found.get("found") and found.get("confidence", 0) >= 0.5:
            mmpp, sc = found["mm_per_px"], found
    out: dict = {"scale": sc, "urgent": URGENT}
    try:
        if svc.extra_available("wound"):
            r = svc.extra_check(img, "wound")
            out.update(types=r["conditions"], severity=r.get("severity"), image_type=r.get("image_type"))
        if lo.available(settings.MODELS_DIR, "wound"):
            o = svc.outline(img, "wound", mmpp)
            out["outline"] = {k: o[k] for k in ("found", "outline", "confidence", "area", "diameter", "tissue") if k in o}
    except ModelNotReadyError as e:
        raise _not_ready(e) from e
    if "types" not in out and "outline" not in out:
        raise _not_ready("wound models not installed")
    top = (out.get("types") or [{}])[0].get("name")
    if out.get("types") and out["types"][0]["probability"] < 0.45:
        out["warning"] = ("The AI is not sure what kind of wound this is (best guess "
                          f"{round(out['types'][0]['probability'] * 100)} %). Use the size and healing chart, and ask a nurse "
                          "or doctor about the type.")
    elif out.get("image_type") == "dermoscopic":
        out["warning"] = "This looks like a close-up of a single spot, not a wound. Use New analysis for moles and spots."
    out["advice"] = WOUND_ADVICE.get(top or "", "Keep the wound clean and covered; see a nurse or doctor if it is not "
                                                 "getting smaller within two weeks.")
    out["care"] = _care("wound", top)
    sev = ((out.get("severity") or [{}])[0]).get("name")
    notes = []
    if sev:
        notes.append(care_guide()["severity"].get(sev, ""))
    tissue = (out.get("outline") or {}).get("tissue") or {}
    if tissue.get("black", 0) >= 0.1:
        notes.append(care_guide()["tissue"]["black"])
    elif tissue.get("yellow", 0) >= 0.3:
        notes.append(care_guide()["tissue"]["yellow"])
    elif tissue.get("red", 0) >= 0.6:
        notes.append(care_guide()["tissue"]["red"])
    out["care_notes"] = [n for n in notes if n]
    area = (out.get("outline") or {}).get("area") or {}
    if save:
        stem = uuid.uuid4().hex
        img.save(settings.STATIC_DIR / "uploads" / f"{stem}.jpg", quality=92)
        prev = (_visible(db, user).filter(WoundCheck.user_id == user.id, WoundCheck.wound_name == wound_name)
                .order_by(WoundCheck.created_at.desc()).first())
        w = WoundCheck(user_id=user.id, wound_name=wound_name, image_path=f"/static/uploads/{stem}.jpg",
                       wound_type=top, area_cm2=area.get("cm2"), area_fraction=area.get("fraction"), result=out)
        db.add(w)
        db.commit()
        out = _row(w)
        if prev:
            out["change"] = _change(prev, w)
    return out


def _change(a: WoundCheck, b: WoundCheck) -> dict | None:
    """Area change from a to b: cm2 when both had a scale, else the share of the photo (same distance assumed)."""
    if a.area_cm2 and b.area_cm2:
        unit, x, y = "cm2", a.area_cm2, b.area_cm2
    elif a.area_fraction and b.area_fraction:
        unit, x, y = "photo share", a.area_fraction, b.area_fraction
    else:
        return None
    days = max((b.created_at - a.created_at).total_seconds() / 86400, 0)
    pct = (y - x) / x * 100 if x else 0
    trend = "smaller" if pct <= -10 else "larger" if pct >= 10 else "about the same"
    return {"unit": unit, "from": x, "to": y, "percent": round(pct, 1), "days": round(days, 1), "trend": trend}


@router.get("/wounds")
def wounds(db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> list[dict]:
    """Each named wound with its checks oldest first (for the healing chart) and the change since the first."""
    rows = _visible(db, me).order_by(WoundCheck.created_at.asc()).all()
    groups: dict[tuple, list] = {}
    for w in rows:
        groups.setdefault((str(w.user_id), w.wound_name), []).append(w)
    out = []
    for (_uid, name), ws in groups.items():
        series = [{"id": str(w.id), "created_at": w.created_at, "area_cm2": w.area_cm2, "area_fraction": w.area_fraction,
                   "wound_type": w.wound_type, "image_url": w.image_path,
                   "severity": ((w.result.get("severity") or [{}])[0]).get("name")} for w in ws]
        ch = _change(ws[0], ws[-1]) if len(ws) > 1 else None
        if ch and ch["days"] > 0 and ch["unit"] == "cm2":
            ch["cm2_per_week"] = round((ch["to"] - ch["from"]) / ch["days"] * 7, 2)
        out.append({"wound_name": name, "count": len(ws), "last": series[-1], "series": series, "change": ch})
    out.sort(key=lambda g: g["last"]["created_at"], reverse=True)
    return out


@router.get("/wounds/{wid}")
def wound_one(wid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    w = _visible(db, me).filter(WoundCheck.id == wid).first()
    if not w:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Wound check not found")
    return _row(w)


@router.delete("/wounds/{wid}", status_code=status.HTTP_204_NO_CONTENT)
def wound_delete(wid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> None:
    w = _visible(db, me).filter(WoundCheck.id == wid).first()
    if not w:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Wound check not found")
    (settings.STATIC_DIR / w.image_path.removeprefix("/static/")).unlink(missing_ok=True)
    db.delete(w)
    db.commit()
