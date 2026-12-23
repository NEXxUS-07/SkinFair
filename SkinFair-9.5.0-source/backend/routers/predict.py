"""POST /api/predict — classify an uploaded dermoscopy image + Grad-CAM/SHAP."""
from __future__ import annotations

import logging
import time
import uuid

from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from sqlalchemy.orm import Session

from config import settings
from sanitize import clean_ref, clean_text
from database import get_db
from limiter import limiter
from models.db_models import Prediction, User
from schemas.prediction import PredictionResponse, ScreeningResponse
from services.audit_service import audit
from services.auth_service import feature_required, get_current_user
from services.skin_tone import fitzpatrick
from services import similar_service
from services.ml_service import CLASS_INFO, InvalidImageError, MLService, ModelNotReadyError

router = APIRouter(tags=["predict"])
log = logging.getLogger("skinfair.predict")
ALLOWED = {"image/jpeg", "image/png", "image/jpg"}


def to_response(p: Prediction) -> PredictionResponse:
    name, risk, desc = CLASS_INFO[p.predicted_class]
    scores = p.all_class_scores
    top3 = sorted(scores.items(), key=lambda kv: -kv[1])[:3]
    ranges = p.confidence_ranges or {}
    return PredictionResponse(
        id=p.id, predicted_class=p.predicted_class, class_name=name, confidence=p.confidence,
        confidence_range=ranges.get(p.predicted_class),
        all_class_scores=scores, top_3_classes=[{"class": c, "probability": v, "range": ranges.get(c)} for c, v in top3],
        risk_level=risk, description=desc, low_confidence=p.confidence < 0.5,
        image_url=p.image_path, gradcam_image_url=p.gradcam_path, shap_image_url=p.shap_path,
        top_regions=p.top_regions, processing_time_ms=p.processing_time_ms, created_at=p.created_at, saved=p.saved,
        notes=p.notes, model_version=p.model_version, quality_score=p.quality_score, uncertainty=p.uncertainty,
        user_name=p.user.full_name if p.user else None, patient_ref=p.patient_ref, patient_age=p.patient_age,
        patient_sex=p.patient_sex, lesion_site=p.lesion_site, review_status=p.review_status, reviewed_class=p.reviewed_class,
        change_check=p.change_check, annotations=p.annotations, assigned_to=p.assigned_to, owner_id=p.user_id,
        skin_type=p.skin_type, skin_type_source=p.skin_type_source if p.skin_type else None,
    )


def _save_skin_analysis(db: Session, request: Request, user: User, out: ScreeningResponse):
    """Save an everyday skin-photo analysis and tell the care team of the user's clinic (live, in the app)."""
    from models.db_models import SkinAnalysis
    top = (out.skin_conditions or [None])[0]
    a = SkinAnalysis(user_id=user.id, image_path=out.image_url, top_condition=(top.name if top else "unknown")[:80],
                     probability=float(top.probability) if top else 0.0,
                     result=out.model_dump(mode="json", exclude={"id"}))
    db.add(a)
    db.commit()
    audit(db, request, "skin_analysis.create", user, target_type="skin_analysis", target_id=a.id,
          details={"condition": a.top_condition, "probability": round(a.probability, 3)})
    from services.skin_names import certainty, label
    conds = [c.model_dump() for c in (out.skin_conditions or [])]
    what = (f"Not sure; closest match {label(a.top_condition)} ({round(a.probability * 100)}%)" if certainty(conds) == "unsure"
            else f"{label(a.top_condition)} ({round(a.probability * 100)}%)")
    _tell_staff_analysis(db, user, "analysis.skin", a.id, f"Skin photo analysed by {user.full_name}", what, f"/skin-analysis/{a.id}",
                         admins_only=True)
    # the person's other devices and the care team's open history lists add it at once
    from services import live_service
    live_service.publish({"type": "skin.create", "id": str(a.id), "by_id": str(user.id)}, user_ids=[user.id], staff=True,
                         clinic=user.clinic_id)
    return a.id


def _tell_staff_analysis(db: Session, user: User, kind: str, aid, title: str, text: str, link: str,
                         admins_only: bool = False) -> None:
    """Every analysis reaches the administrators (and, for lesion analyses, the clinicians) of the clinic: live in the
    app, kept in their bell (also on devices that were closed), and on their phone (push / background check). Skin-photo
    analyses are private to their owner and the admins, so only admins are told. Never breaks the analysis."""
    from services.care_service import staff_of, tell
    try:
        ids = staff_of(db, user.clinic_id, exclude=user.id)
        if admins_only:
            from sqlalchemy import or_
            admins = {i for (i,) in db.query(User.id).filter(User.is_active.is_(True), or_(
                User.role == "super_admin", (User.role == "admin") & (User.clinic_id == user.clinic_id))).all()}
            ids = [i for i in ids if i in admins]
        tell(db, ids,
             {"type": kind, "id": str(aid), "by_id": str(user.id), "link": link}, title, text, link, "Open the report",
             clinic=user.clinic_id)
    except Exception:  # noqa: BLE001
        log.exception("analysis notification failed")


def _tell_admins_override(db: Session, request: Request, user: User, p: Prediction, check: dict) -> None:
    """A photo the image-type check did not see as dermoscopic was analysed as one anyway: tell the administrators."""
    from services.care_service import tell
    seen = check.get("image_type", "?").replace("_", " ")
    sc = check.get("image_type_scores") or {}
    audit(db, request, "prediction.override", user, target_type="prediction", target_id=p.id,
          details={"check_said": check.get("image_type"), "dermoscopic_score": round(float(sc.get("dermoscopic", 0)), 3)})
    from sqlalchemy import or_
    q = db.query(User.id).filter(User.is_active.is_(True), or_(User.role == "super_admin",
                                                               (User.role == "admin") & (User.clinic_id == user.clinic_id)))
    admins = [i for (i,) in q.all() if i != user.id]
    tell(db, admins, {"type": "analysis.override", "id": str(p.id), "by_id": str(user.id), "link": f"/report/{p.id}"},
         f"Analysed as dermoscopic by {user.full_name}",
         f"The photo check said \"{seen}\" ({round(float(sc.get('dermoscopic', 0)) * 100)}% dermoscopic); "
         f"the 7-type lesion model was run anyway: {CLASS_INFO[p.predicted_class][0]}.", f"/report/{p.id}", "Open the analysis",
         clinic=user.clinic_id)


RETRY_MSG = "The analysis engine had a problem and is repairing itself. Please try again in a moment."
NOT_SKIN_MSG = ("This image does not look like skin. Please upload a close-up photo of the skin area "
                "or a dermoscopic image of the lesion.")
CLINICAL_MSG = ("This looks like a regular (clinical) photo of skin rather than a dermoscopic image, so it was "
                "analysed with the general skin-condition model (24 categories).")


@router.post("/predict", response_model=PredictionResponse | ScreeningResponse)
@limiter.limit(settings.RATE_LIMIT_PREDICT)
def predict(request: Request, background: BackgroundTasks, file: UploadFile = File(...), explain: bool = Form(True),
            session_id: str | None = Form(None), patient_ref: str | None = Form(None, max_length=64),
            patient_age: int | None = Form(None, ge=0, le=120), patient_sex: str | None = Form(None, max_length=10),
            lesion_site: str | None = Form(None, max_length=40), quality_score: float | None = Form(None, ge=0, le=1),
            notes: str | None = Form(None, max_length=2000), force_dermoscopic: bool = Form(False),
            shap: bool = Form(False), remote_session: str | None = Form(None, max_length=40),
            skin_type: int | None = Form(None, ge=1, le=6),
            db: Session = Depends(get_db),
            user: User = Depends(get_current_user)) -> PredictionResponse | ScreeningResponse:
    if file.content_type not in ALLOWED:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Only JPG and PNG images are accepted")
    data = file.file.read(settings.MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if len(data) > settings.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Max file size is {settings.MAX_UPLOAD_MB} MB")

    svc = MLService.instance()
    t0 = time.perf_counter()
    try:
        img = svc.open_image(data)
        stem = uuid.uuid4().hex
        img_url = f"/static/uploads/{stem}.jpg"
        img.save(settings.STATIC_DIR / "uploads" / f"{stem}.jpg", quality=92)
        screen = None if force_dermoscopic else svc.screen(img, deep=True)
        # "Analyze as dermoscopic": note what the image-type check said, to tell the administrators
        override = svc.screen(img, locate=False, deep=True) if force_dermoscopic else None
        forced = override
        if override and override.get("image_type") == "dermoscopic":
            override = None
        if screen and screen["image_type"] != "dermoscopic":
            clinical = screen["image_type"] == "skin_photo"
            out = ScreeningResponse(
                analysis_type="clinical" if clinical else "rejected", image_type=screen["image_type"],
                image_type_scores=screen["image_type_scores"], message=CLINICAL_MSG if clinical else NOT_SKIN_MSG,
                skin_conditions=screen.get("skin_conditions"), malignancy_risk=screen.get("malignancy_risk"),
                location=screen.get("location"), image_url=img_url,
                similar=similar_service.find(screen.get("_embedding"), "clinical") if clinical else None,
                processing_time_ms=int((time.perf_counter() - t0) * 1000))
            if clinical:
                out.id = _save_skin_analysis(db, request, user, out)
            if remote_session:
                from routers.remotecam import announce_result
                announce_result(remote_session, user, None, None, screening=out.model_dump(mode="json"))
            return out
        res = svc.predict(img, embedding=screen.get("_embedding") if screen else None)
        xai = svc.explain(img, res["predicted_class"], stem, shap=shap) if explain else {}
    except InvalidImageError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e)) from e
    except ModelNotReadyError as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, f"Model not ready: {e}") from e
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001 - never leave the engine broken: it repairs itself (MLService.note_failure)
        svc.note_failure("predict")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, RETRY_MSG) from e
    svc.note_ok()

    p = Prediction(
        image_path=img_url, original_filename=clean_text(file.filename or "upload", 255) or "upload",
        predicted_class=res["predicted_class"], confidence=res["confidence"],
        all_class_scores=res["all_class_scores"], gradcam_path=xai.get("gradcam_url"),
        shap_path=xai.get("shap_url"), top_regions=xai.get("top_regions"),
        processing_time_ms=int((time.perf_counter() - t0) * 1000), user_session_id=session_id,
        user_id=user.id, model_version=settings.MODEL_VERSION, patient_ref=clean_ref(patient_ref),
        patient_age=patient_age, patient_sex=clean_text(patient_sex, 10) or None,
        lesion_site=clean_text(lesion_site, 40) or None, quality_score=quality_score,
        notes=clean_text(notes, 2000, multiline=True) or None, uncertainty=res.get("uncertainty"),
        confidence_ranges={t["class"]: t["range"] for t in res.get("top_3_classes", []) if t.get("range")} or None,
        skin_type=skin_type or fitzpatrick(img), skin_type_source="entered" if skin_type else "estimated",
    )
    db.add(p)
    db.commit()
    from services import monitor_service
    monitor_service.record_model(p.processing_time_ms)
    audit(db, request, "prediction.create", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"predicted_class": p.predicted_class})
    db.refresh(p, ["user"])
    log.info("prediction %s by %s: %s (%.2f) %d ms", p.id, user.email, p.predicted_class, p.confidence,
             p.processing_time_ms)
    from services import change_service
    background.add_task(change_service.check_new, p.id)   # compare with the previous photo of this spot
    if override:
        _tell_admins_override(db, request, user, p, override)
    else:
        risk = {"mel": "high risk", "bcc": "high risk", "akiec": "medium risk"}.get(p.predicted_class, "low risk")
        _tell_staff_analysis(db, user, "analysis.lesion", p.id, f"Lesion analysed by {user.full_name}",
                             f"{CLASS_INFO[p.predicted_class][0]} ({round(p.confidence * 100)}%, {risk})", f"/report/{p.id}")
    if remote_session:   # photo taken with the phone camera for the desktop: show the result there
        from routers.remotecam import announce_result
        announce_result(remote_session, user, p.id, p.predicted_class)
    out = to_response(p)
    out.image_type_scores = screen["image_type_scores"] if screen else None
    deep = (screen or forced or {}).get("skin_conditions")
    if deep:   # deep analysis: which everyday skin conditions this close-up also resembles
        out.skin_conditions = deep
    try:
        emb = screen.get("_embedding") if screen else (svc.screener.embed(img).numpy()[0] if svc.screener is not None else None)
        out.similar = similar_service.find(emb, "dermoscopy")
    except Exception:  # noqa: BLE001 - extra; never fail the analysis for it
        log.exception("similar cases failed")
    from services import ollama_service
    out.second_opinion = ollama_service.second_opinion_for(data, p.predicted_class)  # advisory, off by default
    return out


@router.get("/predict/similar")
def similar(image: str = Query(..., pattern=r"^/static/uploads/[0-9a-f]{32}\.jpg$"),
            kind: Literal["clinical", "dermoscopy"] = "clinical", user: User = Depends(get_current_user)) -> dict:
    """Similar cases for a photo analysed earlier (an analysis opened again from the history)."""
    path = settings.STATIC_DIR / "uploads" / image.rsplit("/", 1)[1]
    if not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    svc = MLService.instance()
    if not svc.wait_ready() or svc.screener is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Model not ready")
    from PIL import Image
    with Image.open(path) as im:
        emb = svc.screener.embed(im.convert("RGB")).numpy()[0]
    return {"similar": similar_service.find(emb, kind)}


@router.post("/predict/check")
@limiter.limit("60/minute")
def photo_check(request: Request, file: UploadFile = File(...), _: User = Depends(get_current_user)) -> dict:
    """Is this photo good enough for a reliable analysis? Fast (no AI model): light, sharpness, glare, spot position."""
    from services import photo_check as pc
    data = file.file.read(15 * 1024 * 1024 + 1)
    if len(data) > 15 * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "The photo is larger than 15 MB")
    out = pc.check(data)
    # 9.13: is it skin at all? The image-type gate (about 0.1 s) when the AI is loaded; never waits for it
    svc = MLService.instance()
    if out.get("issues") is not None and svc.is_ready() and svc.screener is not None:
        try:
            gate = svc.screen(svc.open_image(data), locate=False)
            pc.add_gate(out, (gate or {}).get("image_type"), (gate or {}).get("image_type_scores"))
        except Exception:  # noqa: BLE001 - the light/focus check still stands
            log.exception("photo check gate failed")
    return out


@router.post("/predict/live")
@limiter.limit("240/minute")
def predict_live(request: Request, file: UploadFile = File(...), _: User = Depends(feature_required("live_camera"))) -> dict:
    """Live-camera frame: image-type gate + single-view prediction. Nothing is stored."""
    data = file.file.read(3 * 1024 * 1024 + 1)
    if len(data) > 3 * 1024 * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Frame too large (max 3 MB)")
    svc = MLService.instance()
    try:
        out = svc.live(svc.open_image(data))
    except InvalidImageError as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(e)) from e
    except ModelNotReadyError as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, f"Model not ready: {e}") from e
    except Exception as e:  # noqa: BLE001
        svc.note_failure("live")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, RETRY_MSG) from e
    svc.note_ok()
    return out
