"""GET /api/history — paginated, filterable prediction history (+ CSV export)."""
from __future__ import annotations

import csv
import io
import math
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import asc, desc, func, or_
from sqlalchemy.orm import Session, joinedload

from database import get_db
from models.db_models import Prediction, User
from schemas.prediction import HistoryPage, PredictionItem, PredictionResponse, SaveRequest
from services.audit_service import audit
from services.auth_service import get_current_user, is_admin
from services.ml_service import CLASS_INFO
from routers.predict import to_response

router = APIRouter(prefix="/history", tags=["history"])


def _cell(v: str | None) -> str:
    """CSV/Excel formula-injection guard: text cells must not start with = + - @ or a tab/CR."""
    v = v or ""
    return "'" + v if v[:1] in ("=", "+", "-", "@", "\t", "\r") else v
SORTS = {"created_at": Prediction.created_at, "confidence": Prediction.confidence,
         "predicted_class": Prediction.predicted_class, "processing_time_ms": Prediction.processing_time_ms}


def _scope(db: Session, user: User):
    q = db.query(Prediction).options(joinedload(Prediction.user))
    if is_admin(user):
        from services import clinic_service
        if clinic_service.is_global(user):
            return q
        # admins: the analyses of their clinic (plus anything assigned to them)
        return q.filter(or_(Prediction.user_id.in_(clinic_service.clinic_user_ids(user)), Prediction.assigned_to == user.id))
    # own analyses, plus cases assigned to this doctor for review
    return q.filter(or_(Prediction.user_id == user.id, Prediction.assigned_to == user.id))


def _item(p: Prediction) -> PredictionItem:
    return PredictionItem(
        id=p.id, original_filename=p.original_filename, predicted_class=p.predicted_class,
        class_name=CLASS_INFO[p.predicted_class][0], confidence=p.confidence, all_class_scores=p.all_class_scores,
        image_url=p.image_path, gradcam_image_url=p.gradcam_path, shap_image_url=p.shap_path,
        processing_time_ms=p.processing_time_ms, created_at=p.created_at, saved=p.saved, notes=p.notes,
        user_name=p.user.full_name if p.user else None, risk_level=CLASS_INFO[p.predicted_class][1],
        patient_ref=p.patient_ref, patient_age=p.patient_age, patient_sex=p.patient_sex, lesion_site=p.lesion_site,
        review_status=p.review_status, change_check=p.change_check, assigned_to=p.assigned_to, owner_id=p.user_id,
        skin_type=p.skin_type, skin_type_source=p.skin_type_source if p.skin_type else None,
    )


RISK_CLASSES = {r: [c for c, v in CLASS_INFO.items() if v[1] == r] for r in ("high", "medium", "low")}


def _filtered(db, user, search, predicted_class, min_confidence, saved_only, date_from, date_to, risk=None, owner=None):
    q = _scope(db, user)
    if owner is not None and is_admin(user):  # admin console: one clinician's analyses
        q = q.filter(Prediction.user_id == owner)
    if predicted_class:
        q = q.filter(Prediction.predicted_class == predicted_class)
    if risk in RISK_CLASSES:
        q = q.filter(Prediction.predicted_class.in_(RISK_CLASSES[risk]))
    if min_confidence is not None:
        q = q.filter(Prediction.confidence >= min_confidence)
    if saved_only:
        q = q.filter(Prediction.saved.is_(True))
    if date_from:
        q = q.filter(Prediction.created_at >= date_from)
    if date_to:
        q = q.filter(Prediction.created_at <= date_to)
    if search:
        s = f"%{search.lower()}%"
        q = q.filter(or_(func.lower(Prediction.original_filename).like(s), func.lower(Prediction.notes).like(s),
                         func.lower(Prediction.patient_ref).like(s), Prediction.predicted_class.like(s)))
    return q


@router.get("", response_model=HistoryPage)
def history(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
            search: str | None = None, predicted_class: str | None = None,
            min_confidence: float | None = Query(None, ge=0, le=1), saved_only: bool = False,
            date_from: datetime | None = None, date_to: datetime | None = None,
            risk: Literal["high", "medium", "low"] | None = None,
            sort_by: Literal["created_at", "confidence", "predicted_class", "processing_time_ms"] = "created_at",
            order: Literal["asc", "desc"] = "desc", user_id: uuid.UUID | None = None, mine: bool = False,
            db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> HistoryPage:
    """mine=true (the Results page): only this person's analyses and the cases assigned to them, for admins too;
    everyone's analyses are in the admin panel."""
    q = _filtered(db, user, search, predicted_class, min_confidence, saved_only, date_from, date_to, risk, user_id)
    if mine:
        q = q.filter(or_(Prediction.user_id == user.id, Prediction.assigned_to == user.id))
    total = q.count()
    col = SORTS[sort_by]
    rows = q.order_by(desc(col) if order == "desc" else asc(col)).offset((page - 1) * page_size).limit(page_size).all()
    return HistoryPage(items=[_item(p) for p in rows], total=total, page=page, page_size=page_size,
                       pages=max(1, math.ceil(total / page_size)))


@router.get("/export")
def export_csv(request: Request, search: str | None = None, predicted_class: str | None = None, saved_only: bool = False,
               user_id: uuid.UUID | None = None, mine: bool = False,
               db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> StreamingResponse:
    q = _filtered(db, user, search, predicted_class, None, saved_only, None, None, None, user_id)
    if mine:
        q = q.filter(or_(Prediction.user_id == user.id, Prediction.assigned_to == user.id))
    rows = q.order_by(desc(Prediction.created_at)).all()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "created_at", "clinician", "patient_ref", "patient_age", "patient_sex", "lesion_site", "filename",
                "predicted_class", "class_name", "confidence",
                *[f"p_{c}" for c in CLASS_INFO], "processing_time_ms", "saved", "notes"])
    for p in rows:
        w.writerow([p.id, p.created_at.isoformat(), _cell(p.user.email if p.user else ""), _cell(p.patient_ref), p.patient_age or "", _cell(p.patient_sex),
                    _cell(p.lesion_site), _cell(p.original_filename), p.predicted_class,
                    CLASS_INFO[p.predicted_class][0], f"{p.confidence:.4f}",
                    *[f"{p.all_class_scores.get(c, 0):.4f}" for c in CLASS_INFO], p.processing_time_ms, p.saved,
                    _cell(p.notes)])
    buf.seek(0)
    audit(db, request, "data.export", user, target_type="predictions", details={"rows": len(rows), "format": "csv",
                                                                              "filters": {"search": search, "class": predicted_class}})
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=predictions.csv"})


RISK_RANK = {"low": 0, "medium": 1, "high": 2}


@router.get("/patients")
def patients(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[dict]:
    """Patients (by reference) with analysis counts, last visit and highest risk seen."""
    rows = _scope(db, user).filter(Prediction.patient_ref.isnot(None)).order_by(Prediction.created_at).all()
    out: dict[str, dict] = {}
    for p in rows:
        risk = CLASS_INFO[p.predicted_class][1]
        d = out.setdefault(p.patient_ref, {"patient_ref": p.patient_ref, "analyses": 0, "sites": set(),
                                           "first": p.created_at, "last": p.created_at, "max_risk": "low",
                                           "age": p.patient_age, "sex": p.patient_sex})
        d["analyses"] += 1
        d["sites"].add(p.lesion_site or "unspecified")
        d["last"] = p.created_at
        if RISK_RANK[risk] > RISK_RANK[d["max_risk"]]:
            d["max_risk"] = risk
    res = [{**d, "sites": sorted(d["sites"])} for d in out.values()]
    return sorted(res, key=lambda d: d["last"], reverse=True)


class CompareIn(BaseModel):
    a: uuid.UUID
    b: uuid.UUID


@router.post("/compare")
def compare(body: CompareIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    """Measure how a spot changed between two analyses (ABCDE "E", evolving).

    9.9: with the AI outline model, the later photo is first aligned to the earlier one on the surrounding skin
    (ml/lesion_evolve.py), which corrects a different camera distance and angle; a scale sticker or ruler in the
    photos gives sizes in mm. Without the model: the classic measurement (services/lesion_change.py)."""
    from services import change_service, lesion_change
    a, b = (_scope(db, user).filter(Prediction.id == i).first() for i in (body.a, body.b))
    if a is None or b is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Analysis not found")
    if a.created_at > b.created_at:
        a, b = b, a
    r = _evolve_ai(a, b, change_service.photo_path(a), change_service.photo_path(b))
    if r is None:
        try:
            r = lesion_change.compare(change_service.photo_path(a), change_service.photo_path(b))
        except lesion_change.LesionNotFound as e:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
        r["method"] = "image analysis"
    r["days"] = (b.created_at - a.created_at).days
    r["a_id"], r["b_id"] = str(a.id), str(b.id)
    audit(db, request, "prediction.compare", user, target_type="prediction", target_id=b.id, patient_ref=b.patient_ref,
          details={"verdict": r["verdict"], "other": str(a.id), "method": r.get("method")})
    return r


def _evolve_ai(a: Prediction, b: Prediction, pa, pb) -> dict | None:
    import json
    import logging

    from PIL import Image

    from config import settings
    log = logging.getLogger("skinfair.evolve")
    try:
        import auto_scale
        import lesion_evolve
        import lesion_outline as lo
        if not lo.available(settings.MODELS_DIR, "lesion") or not pa or not pb or not pa.exists() or not pb.exists():
            return None
        cache = settings.STATIC_DIR / "explanations" / f"{pa.stem}_{pb.stem}_evolve.json"
        if cache.exists():
            return json.loads(cache.read_text())
        ia, ib = Image.open(pa).convert("RGB"), Image.open(pb).convert("RGB")
        sa, sb = auto_scale.detect(ia), auto_scale.detect(ib)
        mm_a = sa["mm_per_px"] if sa.get("found") and sa.get("confidence", 0) >= 0.5 else None
        mm_b = sb["mm_per_px"] if sb.get("found") and sb.get("confidence", 0) >= 0.5 else None
        r = lesion_evolve.evolve(ia, ib, settings.MODELS_DIR, mm_a, mm_b)
    except ValueError as e:     # no outline on one photo
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    except Exception:  # noqa: BLE001 - fall back to the classic measurement
        log.exception("AI change check failed")
        return None
    aligned = r.pop("_aligned", None)
    if aligned is not None:
        out = settings.STATIC_DIR / "explanations" / f"{pa.stem}_{pb.stem}_aligned.jpg"
        out.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(aligned).save(out, quality=90)
        r["aligned_url"] = f"/static/explanations/{out.name}"
    c = r["change"]
    # the fields the older screen reads
    r["a"], r["b"] = {"outline": r["outline_a"]}, {"outline": r["outline_b"]}
    r["change"] = {**c, "size_pct": c["area_pct"], "border_pct": round(100 * (c["border"][1] - c["border"][0]) / max(c["border"][0], 1e-6), 1),
                   "asymmetry_pts": round(100 * (c["asymmetry"][1] - c["asymmetry"][0]), 1)}
    r["note"] = ("The later photo was " + r["alignment"] + ". This flags changes for a doctor to look at; it is not a "
                 "diagnosis.")
    r["scale"] = {"earlier": mm_a and sa.get("label"), "later": mm_b and sb.get("label")}
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(r, default=str))
    return r


@router.get("/timeline")
def timeline(request: Request, patient_ref: str = Query(..., min_length=1, max_length=64), db: Session = Depends(get_db),
             user: User = Depends(get_current_user)) -> dict:
    """All analyses of one patient grouped by body site, oldest first, with change flags."""
    rows = _scope(db, user).filter(Prediction.patient_ref == patient_ref).order_by(asc(Prediction.created_at)).all()
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No analyses for this patient")
    sites: dict[str, list] = {}
    for p in rows:
        sites.setdefault(p.lesion_site or "unspecified", []).append(p)
    groups = []
    for site, ps in sites.items():
        items, alerts = [], []
        for i, p in enumerate(ps):
            item = _item(p).model_dump(mode="json")
            if i:
                prev = ps[i - 1]
                r0, r1 = CLASS_INFO[prev.predicted_class][1], CLASS_INFO[p.predicted_class][1]
                item["change"] = {
                    "class_changed": prev.predicted_class != p.predicted_class,
                    "risk_change": RISK_RANK[r1] - RISK_RANK[r0],
                    "confidence_delta": p.confidence - prev.confidence,
                    "days_since_previous": (p.created_at - prev.created_at).days,
                }
                if RISK_RANK[r1] > RISK_RANK[r0]:
                    alerts.append(f"Risk increased from {r0} to {r1} ({prev.predicted_class} → {p.predicted_class}) "
                                  f"on {p.created_at.date()}")
                elif prev.predicted_class != p.predicted_class:
                    alerts.append(f"Prediction changed {prev.predicted_class} → {p.predicted_class} on {p.created_at.date()}")
            items.append(item)
        latest = CLASS_INFO[ps[-1].predicted_class][1]
        groups.append({"site": site, "count": len(ps), "latest_risk": latest, "alerts": alerts, "items": items})
    groups.sort(key=lambda g: (-RISK_RANK[g["latest_risk"]], g["site"]))
    audit(db, request, "patient.view", user, target_type="patient", patient_ref=patient_ref, details={"analyses": len(rows)})
    first = rows[0]
    return {"patient_ref": patient_ref, "age": first.patient_age, "sex": first.patient_sex,
            "analyses": len(rows), "groups": groups}


def _get(db: Session, user: User, pid: uuid.UUID) -> Prediction:
    p = _scope(db, user).filter(Prediction.id == pid).first()
    if not p:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Prediction not found")
    return p


@router.get("/{pid}", response_model=PredictionResponse)
def get_one(pid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = _get(db, user, pid)
    audit(db, request, "prediction.view", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref)
    return to_response(p)


@router.post("/{pid}/shap", response_model=PredictionResponse)
def compute_shap(pid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Compute the (slow) SHAP explanation on demand for an existing analysis."""
    from PIL import Image

    from config import settings
    from services.ml_service import MLService

    p = _get(db, user, pid)
    if not p.shap_path:
        img_file = settings.STATIC_DIR / p.image_path.removeprefix("/static/")
        if not img_file.exists():
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Original image no longer available")
        stem = img_file.stem
        xai = MLService.instance().explain(Image.open(img_file).convert("RGB"), p.predicted_class, stem, shap=True)
        p.shap_path, p.top_regions = xai["shap_url"], xai["top_regions"]
        p.gradcam_path = p.gradcam_path or xai["gradcam_url"]
        db.commit()
    return to_response(p)


@router.post("/{pid}/outline")
def lesion_outline(pid: uuid.UUID, mm_per_px: float | None = Query(None, gt=0, le=5), db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)) -> dict:
    """9.8: the lesion's outline and the automatic ABCD numbers (and how much of the heat map lies inside it).
    Cached per analysis and scale; a mm-per-pixel scale (ruler or dermatoscope field of view) gives D in mm."""
    import json

    from PIL import Image

    from config import settings
    from services.ml_service import MLService, ModelNotReadyError

    p = _get(db, user, pid)
    img_file = settings.STATIC_DIR / p.image_path.removeprefix("/static/")
    if not img_file.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Original image no longer available")
    key = f"_{mm_per_px:.5f}" if mm_per_px else ""
    cache = settings.STATIC_DIR / "explanations" / f"{img_file.stem}_outline{key}.json"
    if cache.exists():
        try:
            return json.loads(cache.read_text())
        except ValueError:
            pass
    try:
        res = MLService.instance().outline(Image.open(img_file).convert("RGB"), "lesion", mm_per_px,
                                           predicted_class=p.reviewed_class or p.predicted_class)
    except ModelNotReadyError as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(e)) from e
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(res))
    return res


@router.patch("/{pid}", response_model=PredictionResponse)
def save(pid: uuid.UUID, body: SaveRequest, request: Request, db: Session = Depends(get_db),
         user: User = Depends(get_current_user)):
    p = _get(db, user, pid)
    p.saved = body.saved
    if body.notes is not None:
        p.notes = body.notes
    db.commit()
    audit(db, request, "prediction.update", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"saved": body.saved, "notes_changed": body.notes is not None})
    return to_response(p)


@router.delete("/{pid}", status_code=status.HTTP_204_NO_CONTENT)
def delete(pid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> None:
    p = _get(db, user, pid)
    ref, cls = p.patient_ref, p.predicted_class
    from models.db_models import Appointment, CaseMessage, CaseRead
    from routers.casechat import CHAT_DIR
    for m in db.query(CaseMessage).filter(CaseMessage.prediction_id == p.id).all():   # the chat goes with the case
        if m.photo and "/" not in m.photo:
            (CHAT_DIR / m.photo).unlink(missing_ok=True)
        db.delete(m)
    db.query(CaseRead).filter(CaseRead.prediction_id == p.id).delete(synchronize_session=False)
    db.query(Appointment).filter(Appointment.prediction_id == p.id).update({Appointment.prediction_id: None},
                                                                            synchronize_session=False)
    db.delete(p)
    db.commit()
    audit(db, request, "prediction.delete", user, target_type="prediction", target_id=pid, patient_ref=ref,
          details={"predicted_class": cls})
