"""Doctor review of analyses and the model-performance dashboard built from those reviews.

A clinician or admin records whether the model was right: confirmed, corrected (with the diagnosis) or
inconclusive, and how the diagnosis was established (clinical, dermoscopy, histopathology). Reviewed cases
give real-world accuracy figures for this clinic's own patients.
"""
from __future__ import annotations

import uuid
from collections import Counter, defaultdict
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import desc
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import Prediction, User
from routers.history import RISK_CLASSES, _get, _item, _scope
from sanitize import clean_text
from services.audit_service import audit
from services.auth_service import feature_required, get_current_user, now
from services.ml_service import CLASS_INFO

import logging as _logging
log = _logging.getLogger("skinfair.review")

router = APIRouter(tags=["review"])
REVIEWER_ROLES = {"clinician", "admin", "super_admin"}


def require_reviewer(user: User = Depends(get_current_user)) -> User:
    if user.role not in REVIEWER_ROLES:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only clinicians and admins can review analyses")
    return user


class ReviewIn(BaseModel):
    status: Literal["confirmed", "corrected", "inconclusive", "pending"]
    reviewed_class: str | None = None
    source: Literal["clinical", "dermoscopy", "histopathology", "follow_up"] | None = None
    note: str | None = Field(None, max_length=2000)

    @model_validator(mode="after")
    def check(self):
        if self.status == "corrected" and self.reviewed_class not in CLASS_INFO:
            raise ValueError("choose the correct diagnosis")
        return self


@router.post("/history/{pid}/review")
def review(pid: uuid.UUID, body: ReviewIn, request: Request, db: Session = Depends(get_db),
           user: User = Depends(require_reviewer)) -> dict:
    p = _get(db, user, pid)
    before = p.review_status
    p.review_status = body.status
    p.reviewed_class = (p.predicted_class if body.status == "confirmed" else
                        body.reviewed_class if body.status == "corrected" else None)
    p.review_source = body.source if body.status != "pending" else None
    p.review_note = clean_text(body.note, 2000, multiline=True) or None
    p.reviewed_by, p.reviewed_at = (None, None) if body.status == "pending" else (user.id, now())
    db.commit()
    audit(db, request, "prediction.review", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"from": before, "to": body.status, "model": p.predicted_class, "reviewed_class": p.reviewed_class})
    if p.user_id and p.user_id != user.id and body.status != "pending":
        from services import care_service, push_service
        msg = f"{user.full_name} reviewed your analysis: {body.status}."
        # kept on the server too: the bell on every device and the phone's check while the app is closed
        care_service.save_notifications(db, [p.user_id], {"type": "prediction.review", "id": p.id}, "Your doctor review is ready",
                                        msg, f"/report/{p.id}")
        push_service.notify_users(db, [p.user_id], "Your doctor review is ready", msg, {"type": "review", "id": str(p.id)})
    if body.status in ("confirmed", "corrected"):
        _auto_send(p.id, user.id)
    return review_out(db, p)


def _auto_send(pid, user_id) -> None:
    """Hospital link with "send when a doctor reviews": the reviewed result goes to the hospital system (background)."""
    from services import hospital_link
    c = hospital_link.config()
    if c["mode"] == "off" or not c.get("auto_on_review"):
        return
    import threading

    from database import SessionLocal

    def work():
        with SessionLocal() as db:
            p = db.get(Prediction, pid)
            if p is None:
                return
            r = hospital_link.send(p, c)
            audit(db, None, "prediction.hospital_send", db.get(User, user_id), outcome="success" if r["ok"] else "failure",
                  target_type="prediction", target_id=p.id, patient_ref=p.patient_ref, details={**r, "automatic": True})
    threading.Thread(target=work, daemon=True).start()


def review_out(db: Session, p: Prediction) -> dict:
    reviewer = db.get(User, p.reviewed_by) if p.reviewed_by else None
    return {"status": p.review_status, "reviewed_class": p.reviewed_class, "source": p.review_source, "note": p.review_note,
            "reviewed_at": p.reviewed_at, "reviewer": reviewer.full_name if reviewer else None}


@router.get("/history/{pid}/review")
def get_review(pid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    return review_out(db, _get(db, user, pid))


# ------------------------------------------------------------------ assignment
class AssignIn(BaseModel):
    user_id: uuid.UUID | None = None


@router.get("/reviewers")
def reviewers(db: Session = Depends(get_db), _: User = Depends(require_reviewer)) -> list[dict]:
    from services.clinic_service import same_clinic
    rows = same_clinic(db.query(User).filter(User.role.in_(REVIEWER_ROLES), User.is_active.is_(True)), _).order_by(User.full_name).all()
    return [{"id": str(u.id), "name": u.full_name, "role": u.role} for u in rows]


@router.post("/history/{pid}/assign")
def assign(pid: uuid.UUID, body: AssignIn, request: Request, db: Session = Depends(get_db),
           user: User = Depends(require_reviewer)) -> dict:
    p = _get(db, user, pid)
    doctor = None
    if body.user_id:
        doctor = db.get(User, body.user_id)
        if doctor is None or not doctor.is_active or doctor.role not in REVIEWER_ROLES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a clinician or admin")
    p.assigned_to, p.assigned_at = (doctor.id, now()) if doctor else (None, None)
    db.commit()
    audit(db, request, "prediction.assign", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"to": doctor.email if doctor else None})
    if doctor and doctor.id != user.id:
        from services import care_service, email_service, live_service, push_service
        text = f"{user.full_name} assigned you a case to review ({CLASS_INFO[p.predicted_class][0]}" \
               f"{', patient ' + p.patient_ref if p.patient_ref else ''})."
        care_service.save_notifications(db, [doctor.id], {"type": "case.assigned", "id": p.id}, "Case assigned to you", text,
                                        f"/report/{p.id}")
        live_service.publish({"type": "case.assigned", "title": "Case assigned to you", "id": str(p.id), "text": text},
                             user_ids=[doctor.id])
        email_service.send(email_service.security_notice_email(doctor.email, doctor.full_name, "A case was assigned to you", text,
                                                               sender_id=user.id, prediction_id=p.id))
        push_service.notify_users(db, [doctor.id], "Case assigned to you", text, {"type": "case.assigned", "id": str(p.id)})
    return {"assigned_to": str(p.assigned_to) if p.assigned_to else None, "assignee": doctor.full_name if doctor else None}


# ------------------------------------------------------------------ annotations on the photo
class Mark(BaseModel):
    tool: Literal["pen", "circle", "arrow", "text"]
    color: str = Field("#ef4444", pattern=r"^#[0-9a-fA-F]{6}$")
    points: list[tuple[float, float]] = Field(default_factory=list, max_length=600)
    text: str | None = Field(None, max_length=200)

    @model_validator(mode="after")
    def bounds(self):
        if any(not (0 <= x <= 1 and 0 <= y <= 1) for x, y in self.points):
            raise ValueError("points must be inside the photo (0..1)")
        if self.tool != "text" and len(self.points) < 2:
            raise ValueError("a drawing needs at least two points")
        return self


class AnnotationsIn(BaseModel):
    items: list[Mark] = Field(default_factory=list, max_length=60)


@router.get("/history/{pid}/annotations")
def get_annotations(pid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    p = _get(db, user, pid)
    return {"items": p.annotations or []}


@router.put("/history/{pid}/annotations")
def put_annotations(pid: uuid.UUID, body: AnnotationsIn, request: Request, db: Session = Depends(get_db),
                    user: User = Depends(require_reviewer)) -> dict:
    p = _get(db, user, pid)
    p.annotations = [{**m.model_dump(), "text": clean_text(m.text, 200) if m.text else None} for m in body.items]
    db.commit()
    audit(db, request, "prediction.annotate", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"marks": len(p.annotations)})
    return {"items": p.annotations}


# ------------------------------------------------------------------ verified report
def report_code(p: Prediction) -> str:
    """Tamper-evident code for a report: HMAC of the result and the doctor's review (changes if either changes)."""
    import base64
    import hashlib
    import hmac
    from config import settings
    msg = "|".join([str(p.id), p.predicted_class, f"{p.confidence:.4f}", p.review_status or "", p.reviewed_class or "",
                    p.created_at.isoformat() if p.created_at else ""])
    mac = hmac.new(settings.SECRET_KEY.encode(), msg.encode(), hashlib.sha256).digest()
    code = base64.b32encode(mac[:10]).decode()
    return "-".join(code[i:i + 4] for i in range(0, 16, 4))


@router.get("/history/{pid}/verification")
def verification(pid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    p = _get(db, user, pid)
    return {"code": report_code(p), "path": f"/verify/{p.id}?c={report_code(p)}"}


@router.get("/history/{pid}/second-opinions")
def second_opinions(pid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(feature_required("second_opinion"))) -> list[dict]:
    """Second opinions from the extra image-and-text models switched on in Admin → AI models (zero-shot; cached)."""
    import json as _json

    from PIL import Image

    from config import settings
    from services import model_registry
    p = _get(db, user, pid)
    out = []
    real = model_registry.shares()   # the share each model really gets (caps for untrained models applied)
    for m in model_registry.active_extra():
        cache = settings.STATIC_DIR / "explanations" / f"{p.id}_{m['key']}.json"
        try:
            if cache.exists():
                r = _json.loads(cache.read_text())
            else:
                with Image.open(settings.STATIC_DIR / p.image_path.removeprefix("/static/")) as im:
                    r = model_registry.classify(m["key"], im)
                cache.parent.mkdir(parents=True, exist_ok=True)
                cache.write_text(_json.dumps(r))
        except Exception:  # noqa: BLE001 - one model failing must not hide the others
            log.exception("second opinion %s failed", m["key"])
            continue
        out.append({"key": m["key"], "name": m.get("name") or m["repo"], "repo": m["repo"], **r,
                    "weight": round(float(real.get(m["key"], 0) or 0), 4), "credit": m.get("credit") or f"{m['repo']} (huggingface.co/{m['repo']})"})
    return out


@router.get("/history/{pid}/spots")
def spots(pid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(feature_required("spot_finder"))) -> dict:
    """Spot finder: boxes around each lesion in the photo (RF-DETR). Computed once per analysis, then cached."""
    import json

    from config import settings
    from services import lesion_detector
    p = _get(db, user, pid)
    from services import model_registry
    if not lesion_detector.available() or not model_registry.switch_on("spot_finder"):
        return {"available": False, "spots": [], "credit": lesion_detector.CREDIT}
    cache = settings.STATIC_DIR / "explanations" / f"{p.id}_spots.json"
    if cache.exists():
        return json.loads(cache.read_text())
    src = settings.STATIC_DIR / (p.image_path or "").removeprefix("/static/")
    if not src.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    from PIL import Image
    with Image.open(src) as im:
        found = lesion_detector.detect(im)
    out = {"available": True, "spots": found, "credit": lesion_detector.CREDIT}
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(out))
    return out


@router.get("/history/{pid}/report.pdf")
def report_pdf(pid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(feature_required("pdf_report"))):
    """The report as an A4 PDF, saved directly (no print dialog): the analysis, plus a history page when there are earlier photos."""
    from fastapi.responses import Response

    from config import settings
    from services.report_pdf import build_report_pdf
    p = _get(db, user, pid)
    reviewer = db.get(User, p.reviewed_by) if p.reviewed_by else None
    code = report_code(p)
    url = f"{settings.PUBLIC_URL.rstrip('/')}/verify/{p.id}?c={code}"
    # 9.13: page 2, the history of this spot: same patient reference, else the same person's photos of this body site
    from routers.history import _scope
    hq = _scope(db, user).filter(Prediction.id != p.id, Prediction.created_at < p.created_at)
    if p.patient_ref:
        hq = hq.filter(Prediction.patient_ref == p.patient_ref)
    else:
        hq = hq.filter(Prediction.user_id == p.user_id, Prediction.patient_ref.is_(None),
                       Prediction.lesion_site == p.lesion_site if p.lesion_site else Prediction.lesion_site.is_(None))
    history = list(reversed(hq.order_by(Prediction.created_at.desc()).limit(9).all()))
    pdf = build_report_pdf(p, reviewer.full_name if reviewer else None, code, url, p.user.full_name if p.user else None,
                           history=history)
    audit(db, request, "prediction.pdf_export", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref)
    name = f"SkinFair-report-{p.created_at:%Y%m%d}-{str(p.id)[:6].upper()}.pdf"
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}"',
                                                                "Cache-Control": "no-store"})


public_router = APIRouter(tags=["public"])


@public_router.get("/public/verify/{pid}")
def verify_report(pid: uuid.UUID, c: str = Query(..., max_length=40), db: Session = Depends(get_db)) -> dict:
    """Anyone with a report can check it is genuine and unchanged. No patient details are revealed."""
    import hmac
    p = db.get(Prediction, pid)
    if p is None or not hmac.compare_digest(report_code(p), c.strip().upper()):
        return {"valid": False}
    reviewer = db.get(User, p.reviewed_by) if p.reviewed_by else None
    return {"valid": True, "result": CLASS_INFO[p.predicted_class][0], "risk": CLASS_INFO[p.predicted_class][1],
            "confidence": round(p.confidence, 3), "created_at": p.created_at, "review_status": p.review_status,
            "reviewed_class": CLASS_INFO[p.reviewed_class][0] if p.reviewed_class in CLASS_INFO else None,
            "reviewer": reviewer.full_name if reviewer else None, "reviewed_at": p.reviewed_at}


def priority(p: Prediction) -> float:
    """How urgently a case needs a doctor: the chance of melanoma, BCC or (less) actinic keratosis, plus a bump when
    the AI was not sure. 0..~1.3; ties keep the oldest first."""
    sc = p.all_class_scores or {}
    risk = max(float(sc.get("mel", 0)), float(sc.get("bcc", 0)), 0.6 * float(sc.get("akiec", 0)))
    if CLASS_INFO[p.predicted_class][1] == "high":
        risk = max(risk, 0.5)
    return risk + (0.25 if (p.uncertainty or {}).get("status") == "uncertain" else 0.0)


@router.get("/reviews/queue")
def queue(status_: Literal["pending", "confirmed", "corrected", "inconclusive"] = Query("pending", alias="status"),
          risk: Literal["high", "medium", "low"] | None = None, mine: bool = False, page: int = Query(1, ge=1),
          page_size: int = Query(25, ge=1, le=100), db: Session = Depends(get_db),
          user: User = Depends(require_reviewer)) -> dict:
    q = _scope(db, user).filter(Prediction.review_status == status_)
    if mine:
        q = q.filter(Prediction.assigned_to == user.id)
    if risk:
        q = q.filter(Prediction.predicted_class.in_(RISK_CLASSES[risk]))
    total = q.count()
    # high-risk first, then oldest first: the cases that most need a doctor's eyes
    rows = q.order_by(Prediction.created_at).all() if status_ == "pending" else q.order_by(desc(Prediction.reviewed_at)).all()
    if status_ == "pending":
        rows.sort(key=lambda p: -priority(p))       # 9.11: riskiest first, by the real cancer probabilities
    rows = rows[(page - 1) * page_size: page * page_size]
    counts = Counter(s for (s,) in _scope(db, user).with_entities(Prediction.review_status).all())
    return {"total": total, "page": page, "counts": dict(counts),
            "items": [{**_item(p).model_dump(mode="json"), "review": review_out(db, p), "priority": round(priority(p), 3),
                       "not_sure": (p.uncertainty or {}).get("status") == "uncertain",
                       "assignee": (db.get(User, p.assigned_to).full_name if p.assigned_to and db.get(User, p.assigned_to) else None)}
                      for p in rows]}


SOURCES = ("clinical", "dermoscopy", "histopathology", "follow_up")


@router.get("/reviews/performance")
def performance(source: Literal["clinical", "dermoscopy", "histopathology", "follow_up"] | None = Query(None),
                db: Session = Depends(get_db), user: User = Depends(require_reviewer)) -> dict:
    """Real-world accuracy from reviewed cases. source=histopathology: only cases whose diagnosis a biopsy (lab
    result) established, the most reliable reference."""
    q = _scope(db, user).filter(Prediction.review_status.in_(["confirmed", "corrected"]))
    if source:
        q = q.filter(Prediction.review_source == source)
    rows = q.all()
    classes = list(CLASS_INFO)
    confusion = {t: {p: 0 for p in classes} for t in classes}
    by_month: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    buckets = defaultdict(lambda: [0, 0])  # confidence decile -> [n, correct]
    by_source = Counter()
    for p in rows:
        truth, ok = p.reviewed_class, p.reviewed_class == p.predicted_class
        if truth in confusion:
            confusion[truth][p.predicted_class] += 1
        m = (p.reviewed_at or p.created_at).strftime("%Y-%m")
        by_month[m][0] += 1
        by_month[m][1] += ok
        b = min(9, int(p.confidence * 10))
        buckets[b][0] += 1
        buckets[b][1] += ok
        by_source[p.review_source or "unspecified"] += 1
    per_class = []
    for c in classes:
        tp = confusion[c][c]
        actual = sum(confusion[c].values())
        predicted = sum(confusion[t][c] for t in classes)
        per_class.append({"class": c, "name": CLASS_INFO[c][0], "support": actual,
                          "recall": tp / actual if actual else None, "precision": tp / predicted if predicted else None})
    recalls = [x["recall"] for x in per_class if x["recall"] is not None]
    high = [c for c in classes if CLASS_INFO[c][1] == "high"]
    missed_high = sum(confusion[t][p] for t in high for p in classes if CLASS_INFO[p][1] != "high")
    total_high = sum(sum(confusion[t].values()) for t in high)
    all_counts = Counter(s for (s,) in _scope(db, user).with_entities(Prediction.review_status).all())
    return {
        "reviewed": len(rows), "counts": dict(all_counts),
        "agreement": (sum(p.reviewed_class == p.predicted_class for p in rows) / len(rows)) if rows else None,
        "balanced_accuracy": sum(recalls) / len(recalls) if recalls else None,
        "high_risk_sensitivity": 1 - missed_high / total_high if total_high else None,
        "missed_high_risk": missed_high,
        "per_class": per_class, "confusion": confusion, "classes": classes,
        "by_month": [{"month": k, "n": v[0], "agreement": v[1] / v[0]} for k, v in sorted(by_month.items())],
        "calibration": [{"confidence": (b + 0.5) / 10, "n": v[0], "accuracy": v[1] / v[0]} for b, v in sorted(buckets.items())],
        "by_source": dict(by_source), "source": source,
        "biopsy_confirmed": _scope(db, user).filter(Prediction.review_status.in_(["confirmed", "corrected"]),
                                                     Prediction.review_source == "histopathology").count(),
        "note": "Computed only from analyses a clinician has reviewed; small numbers are noisy.",
    }


@router.get("/reviews/training-export.csv")
def training_export(request: Request, source: Literal["clinical", "dermoscopy", "histopathology", "follow_up", "all"] = Query("histopathology"),
                    db: Session = Depends(get_db), user: User = Depends(require_reviewer)):
    """Reviewed cases as a labelled list for retraining the model: the photo, the diagnosis a doctor recorded
    (biopsy-confirmed only by default), and what the model said. No names or patient details."""
    import csv
    import io

    from fastapi.responses import Response

    q = _scope(db, user).filter(Prediction.review_status.in_(["confirmed", "corrected"]))
    if source != "all":
        q = q.filter(Prediction.review_source == source)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["analysis_id", "image_file", "label", "model_prediction", "model_confidence", "review_source", "lesion_site", "reviewed_at"])
    n = 0
    for p in q.order_by(Prediction.reviewed_at).all():
        w.writerow([p.id, (p.image_path or "").replace("\\", "/").split("/")[-1], p.reviewed_class, p.predicted_class,
                    round(float(p.confidence), 4), p.review_source, p.lesion_site or "", p.reviewed_at.isoformat() if p.reviewed_at else ""])
        n += 1
    audit(db, request, "review.training_export", user, details={"rows": n, "source": source})
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="skinfair-training-{source}.csv"'})


# ------------------------------------------------------------------ skin type and the fairness check
class SkinTypeIn(BaseModel):
    skin_type: int | None = Field(None, ge=1, le=6)


@router.put("/history/{pid}/skin-type")
def set_skin_type(pid: uuid.UUID, body: SkinTypeIn, request: Request, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)) -> dict:
    """Correct the skin type of an analysis (Fitzpatrick I–VI); a value entered by a person replaces the estimate."""
    p = _get(db, user, pid)
    p.skin_type, p.skin_type_source = (body.skin_type, "entered") if body.skin_type else (None, None)
    db.commit()
    audit(db, request, "prediction.skin_type", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"skin_type": body.skin_type})
    return {"skin_type": p.skin_type, "skin_type_source": p.skin_type_source}


@router.get("/reviews/fairness")
def fairness(db: Session = Depends(get_db), user: User = Depends(require_reviewer)) -> dict:
    """How often doctors agreed with the AI, per skin type, on this clinic's reviewed cases.

    A skin type is flagged when it has at least MIN_CASES reviewed cases and its agreement is more than 10 points
    below the rest, or when its high-risk cases are missed more often (the AI said low/medium, the doctor said high).
    """
    from services.skin_tone import NAMES
    MIN_CASES = 10
    rows = (_scope(db, user).filter(Prediction.review_status.in_(["confirmed", "corrected"]), Prediction.skin_type.isnot(None))
            .with_entities(Prediction.skin_type, Prediction.review_status, Prediction.predicted_class, Prediction.reviewed_class,
                           Prediction.skin_type_source).all())
    high = set(RISK_CLASSES["high"])
    by = defaultdict(lambda: {"n": 0, "agree": 0, "high_risk": 0, "missed_high_risk": 0, "entered": 0})
    for st, status_, pred, truth, src in rows:
        g = by[st]
        g["n"] += 1
        g["agree"] += status_ == "confirmed"
        g["entered"] += src == "entered"
        if truth in high:
            g["high_risk"] += 1
            g["missed_high_risk"] += pred not in high
    total_n = sum(g["n"] for g in by.values())
    total_agree = sum(g["agree"] for g in by.values())
    groups, warnings = [], []
    for st in range(1, 7):
        g = by.get(st, {"n": 0, "agree": 0, "high_risk": 0, "missed_high_risk": 0, "entered": 0})
        rate = g["agree"] / g["n"] if g["n"] else None
        rest_n, rest_agree = total_n - g["n"], total_agree - g["agree"]
        rest = rest_agree / rest_n if rest_n else None
        miss = g["missed_high_risk"] / g["high_risk"] if g["high_risk"] else None
        flag = None
        if g["n"] >= MIN_CASES and rate is not None and rest is not None and rate < rest - 0.10:
            flag = f"Doctors agreed with the AI on {rate:.0%} of type {NAMES[st]} cases, against {rest:.0%} for other skin types."
        elif g["high_risk"] >= 5 and miss is not None and miss > 0.3:
            flag = f"The AI missed {miss:.0%} of high-risk spots on type {NAMES[st]} skin ({g['missed_high_risk']} of {g['high_risk']})."
        if flag:
            warnings.append(flag)
        groups.append({"skin_type": st, "name": NAMES[st], "reviewed": g["n"], "agreement": rate, "high_risk": g["high_risk"],
                       "missed_high_risk": g["missed_high_risk"], "entered_by_people": g["entered"], "flag": flag,
                       "enough_cases": g["n"] >= MIN_CASES})
    return {"reviewed": total_n, "agreement": (total_agree / total_n) if total_n else None, "groups": groups,
            "warnings": warnings, "min_cases": MIN_CASES,
            "note": "Skin type is estimated from the photo unless entered by a person; correct it on the report for "
                    "a more reliable check."}


# ------------------------------------------------------------------ ABCDE check measured from the photo
@router.get("/history/{pid}/abcde")
def abcde(pid: uuid.UUID, field_mm: float | None = Query(None, gt=0, le=200), db: Session = Depends(get_db),
          user: User = Depends(get_current_user)) -> dict:
    """The dermatologist's ABCDE rule, measured on the photo: Asymmetry, Border irregularity, Colours, Diameter and
    Evolution (from the change check against the previous photo of the same spot). Guidance, not a diagnosis.

    9.8: with the lesion-outline AI installed (ml/lesion_outline.py, trained on 10,015 dermatologist-drawn HAM10000
    outlines) A, B, C and D come from the AI outline, and the result says how much of the heat map lies inside it.
    field_mm = the width the photo covers in mm (a dermatoscope's field of view, or a ruler) gives D in mm.
    Without the model it falls back to classic image analysis (services/lesion_change.measure)."""
    from services import lesion_change
    from services.change_service import photo_path
    p = _get(db, user, pid)
    cc = p.change_check or {}
    evo = {"key": "E", "name": "Evolution", "value": cc.get("verdict"),
           "flag": cc.get("verdict") == "changed" if cc.get("verdict") in ("changed", "stable") else None,
           "text": ("Changed since the last photo: " + "; ".join(cc.get("findings", []))) if cc.get("verdict") == "changed"
           else "No measurable change since the last photo" if cc.get("verdict") == "stable" else "Take another photo of this spot later to track change"}
    ai = _abcde_ai(p, photo_path(p), field_mm)
    if ai:
        ai["items"].append(evo)
        ai["warning_signs"] = sum(1 for i in ai["items"] if i["flag"])
        return ai
    try:
        m = lesion_change.measure(photo_path(p))
    except lesion_change.LesionNotFound as e:
        return {"available": False, "reason": str(e)}
    except Exception:  # noqa: BLE001
        return {"available": False, "reason": "The photo could not be measured."}
    items = [
        {"key": "A", "name": "Asymmetry", "value": m["asymmetry"], "flag": m["asymmetry"] > 0.25,
         "text": "The two halves differ in shape" if m["asymmetry"] > 0.25 else "Fairly symmetrical"},
        {"key": "B", "name": "Border", "value": m["border_irregularity"], "flag": m["border_irregularity"] > 3.0,
         "text": "Ragged, notched or blurred edge" if m["border_irregularity"] > 3.0 else "Smooth, even edge"},
        {"key": "C", "name": "Colour", "value": m["colours"], "flag": m["colours"] >= 3,
         "text": f"{m['colours']} distinct shades" + (" (several colours)" if m["colours"] >= 3 else "")},
        {"key": "D", "name": "Diameter", "value": m["area_pct"], "flag": None,
         "text": f"Covers {m['area_pct']:.0f}% of the photo. For millimetres, photograph it next to a ruler; over 6 mm is a warning sign."},
        evo,
    ]
    return {"available": True, "method": "image analysis", "items": items,
            "warning_signs": sum(1 for i in items if i["flag"]), "outline": m.get("outline")}


def _abcde_ai(p: Prediction, path, field_mm: float | None) -> dict | None:
    import json

    from PIL import Image

    from config import settings
    from services.ml_service import MLService, ModelNotReadyError
    try:
        import lesion_outline as lo
        if not lo.available(settings.MODELS_DIR, "lesion") or not path or not path.exists():
            return None
        img = Image.open(path).convert("RGB")
        mmpp = field_mm / img.width if field_mm else None
        key = f"_{field_mm:.2f}" if field_mm else ""
        cache = settings.STATIC_DIR / "explanations" / f"{path.stem}_abcde{key}.json"
        if cache.exists():
            o = json.loads(cache.read_text())
        else:
            found = None
            if not mmpp:    # 9.9: a scale sticker, ruler or coin in the photo gives the size in mm by itself
                import auto_scale
                found = auto_scale.detect(img)
                if found.get("found") and found.get("confidence", 0) >= 0.5:
                    mmpp = found["mm_per_px"]
                else:
                    found = None
            o = MLService.instance().outline(img, "lesion", mmpp, predicted_class=p.reviewed_class or p.predicted_class)
            o["scale"] = found
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps(o))
    except (ModelNotReadyError, OSError, ValueError):
        return None
    except Exception:  # noqa: BLE001
        import logging
        logging.getLogger("skinfair.abcde").exception("AI outline failed")
        return None
    if not o.get("found"):
        return {"available": False, "reason": "The AI could not find a clear spot outline on this photo."}
    a, b, c, d, f = o["asymmetry"], o["border"], o["colour"], o["diameter"], o["flags"]
    cols = ", ".join(c["present"]) or "one shade"
    items = [
        {"key": "A", "name": "Asymmetry", "value": a["score"], "flag": f["A"],
         "text": (f"The two halves differ by {a['score'] * 100:.0f}% when folded along both axes (above 9%)" if f["A"]
                  else f"Fairly symmetrical ({a['score'] * 100:.0f}% mismatch when folded)")},
        {"key": "B", "name": "Border", "value": b["irregularity"], "flag": f["B"],
         "text": (f"Uneven edge (irregularity {b['irregularity']:.2f}, {b['notches']} notch{'es' if b['notches'] != 1 else ''})"
                  if f["B"] else f"Fairly smooth, even edge (irregularity {b['irregularity']:.2f})")},
        {"key": "C", "name": "Colour", "value": c["count"], "flag": f["C"],
         "text": f"{c['count']} dermoscopy colour{'s' if c['count'] != 1 else ''}: {cols}"
                 + (f" · {', '.join(c['suspicious'])} areas (a warning sign in dermoscopy)" if c.get("suspicious") else "")},
        {"key": "D", "name": "Diameter", "value": d.get("mm", d["fraction"]), "flag": f["D"],
         "text": (f"{d['mm']:.1f} mm across" + (" (over 6 mm)" if f["D"] else "")) if "mm" in d
         else f"Spans {d['fraction'] * 100:.0f}% of the photo. Enter the photo's width in mm for a size; over 6 mm is a warning sign."},
    ]
    return {"available": True, "method": "AI outline", "items": items, "outline": (o["outline"] or [None])[0],
            "outlines": o["outline"], "heat_trust": o.get("heat_trust"), "touches_edge": o.get("touches_edge"),
            "outline_confidence": o.get("confidence"), "field_mm": field_mm, "scale": o.get("scale"),
            "asymmetry_axes": a.get("axes"), "colour_shares": c.get("shares"), "heat_method": _heat_label()}


def _heat_label() -> str | None:
    from services.ml_service import MLService
    ex = MLService.instance().explainer
    return getattr(getattr(ex, "cam", None), "label", None)
