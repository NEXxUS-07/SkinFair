"""GET /api/dashboard/stats — headline numbers for the dashboard."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import desc, func
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import Prediction, SyntheticImage, User
from services.auth_service import get_current_user, is_admin
from services.ml_service import CLASS_INFO
from services.results_service import CLASSES, artefacts, deployed_metrics

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


def clinic_service_global(user: User) -> bool:
    from services import clinic_service
    return clinic_service.is_global(user)


@router.get("/stats")
def stats(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    q = db.query(Prediction)
    if not is_admin(user):
        q = q.filter(Prediction.user_id == user.id)
    else:
        from services import clinic_service
        if not clinic_service.is_global(user):
            q = q.filter(Prediction.user_id.in_(clinic_service.clinic_user_ids(user)))
    now = datetime.now(timezone.utc)
    total = q.count()
    this_week = q.filter(Prediction.created_at >= now - timedelta(days=7)).count()
    last_week = q.filter(Prediction.created_at >= now - timedelta(days=14),
                         Prediction.created_at < now - timedelta(days=7)).count()
    by_class = dict(q.with_entities(Prediction.predicted_class, func.count()).group_by(Prediction.predicted_class).all())
    recent = q.order_by(desc(Prediction.created_at)).limit(10).all()
    # 9.13: everyday skin-photo analyses (most patient photos from phones) also show in Recent activity
    from models.db_models import SkinAnalysis, User as _U
    sq = db.query(SkinAnalysis, _U).outerjoin(_U, _U.id == SkinAnalysis.user_id)
    if not is_admin(user):
        sq = sq.filter(SkinAnalysis.user_id == user.id)
    elif not clinic_service_global(user):
        sq = sq.filter(_U.clinic_id == user.clinic_id)
    recent_skin = [{"id": str(sa.id), "kind": "skin", "image_url": sa.image_path, "top_condition": sa.top_condition,
                    "confidence": sa.probability, "created_at": sa.created_at.isoformat(),
                    "user_name": u.full_name if u else None}
                   for sa, u in sq.order_by(desc(SkinAnalysis.created_at)).limit(10).all()]
    since = now - timedelta(days=13)
    day0 = since.replace(hour=0, minute=0, second=0, microsecond=0)
    per_day: dict[str, dict] = {}
    for created, cls in q.filter(Prediction.created_at >= day0).with_entities(Prediction.created_at,
                                                                              Prediction.predicted_class):
        d = per_day.setdefault(created.date().isoformat(), {"total": 0, "high": 0})
        d["total"] += 1
        d["high"] += CLASS_INFO[cls][1] == "high"
    activity = []
    for i in range(14):
        day = (day0 + timedelta(days=i)).date().isoformat()
        activity.append({"date": day, **per_day.get(day, {"total": 0, "high": 0})})
    risk = {"high": 0, "medium": 0, "low": 0}
    for c, n in by_class.items():
        risk[CLASS_INFO[c][1]] += n
    avg_ms = q.with_entities(func.avg(Prediction.processing_time_ms)).scalar()
    avg_conf = q.with_entities(func.avg(Prediction.confidence)).scalar()
    synthetic_total = db.query(SyntheticImage).count()
    synthetic_api = db.query(SyntheticImage).filter(SyntheticImage.is_used_in_training.is_(False)).count()

    a = artefacts()
    m = deployed_metrics() or {}
    fr = a.get("fairness") or {}
    rvs = (fr.get("after_balancing") or {}).get("real_vs_synthetic") or {}
    base, bal = a.get("baseline"), a.get("balanced")

    def dpd(x):
        return x["fairness"]["demographic_parity_difference"]["sex"]["mean"] if x else None

    def eod(x):
        return x["fairness"]["equal_opportunity_difference"]["sex"]["mean"] if x else None

    return {
        "total_predictions": total,
        "predictions_this_week": this_week,
        "predictions_last_week": last_week,
        "trend_pct": ((this_week - last_week) / last_week * 100) if last_week else (100.0 if this_week else 0.0),
        "model_accuracy": _combined().get("test_acc", m.get("accuracy")),
        "balanced_accuracy": _combined().get("test_bal_acc", m.get("balanced_accuracy")),
        "accuracy_when_sure": _combined().get("test_acc_when_sure"),       # 9.11
        "answered_share": _combined().get("answered_share"),
        "melanoma_recall": _combined().get("test_melanoma_recall"),
        "macro_f1": m.get("macro_f1"),
        "macro_auc": m.get("macro_auc_roc"),
        "fairness_score": (m.get("fairness") or {}).get("fairness_score"),
        "classes_covered": len(CLASSES),
        "synthetic_images": synthetic_total,
        "synthetic_generated_in_app": synthetic_api,
        "class_distribution": [
            {"class": c, "name": CLASS_INFO[c][0], "real": rvs.get(c, {}).get("real", 0),
             "synthetic": rvs.get(c, {}).get("synthetic", 0), "predicted": by_class.get(c, 0)}
            for c in CLASSES
        ],
        "fairness_progress": {
            "dpd_before": dpd(base), "dpd_after": dpd(bal),
            "eod_before": eod(base), "eod_after": eod(bal),
            "recall_gap_before": base["fairness"]["recall_gap"] if base else None,
            "recall_gap_after": bal["fairness"]["recall_gap"] if bal else None,
            "dataset_dpd_before": (fr.get("before_balancing") or {}).get("demographic_parity_difference"),
            "dataset_dpd_after": (fr.get("after_balancing") or {}).get("demographic_parity_difference"),
        },
        "recent_predictions": [
            {"id": str(p.id), "image_url": p.image_path, "predicted_class": p.predicted_class,
             "class_name": CLASS_INFO[p.predicted_class][0], "confidence": p.confidence,
             "created_at": p.created_at.isoformat(), "gradcam_image_url": p.gradcam_path, "lesion_site": p.lesion_site,
             "shap_image_url": p.shap_path, "all_class_scores": p.all_class_scores, "notes": p.notes,
             "risk_level": CLASS_INFO[p.predicted_class][1], "processing_time_ms": p.processing_time_ms,
             "patient_ref": p.patient_ref, "patient_age": p.patient_age, "patient_sex": p.patient_sex,
             "lesion_site": p.lesion_site, "user_name": p.user.full_name if p.user else None}
            for p in recent
        ],
        "recent_skin": recent_skin,
        "deployed_run": a["deployed"]["run"],
        "activity": activity,
        "risk_breakdown": risk,
        "avg_processing_ms": float(avg_ms) if avg_ms else None,
        "avg_confidence": float(avg_conf) if avg_conf else None,
        "saved_count": q.filter(Prediction.saved.is_(True)).count(),
        "body_sites": _sites(q),
        "patients": q.filter(Prediction.patient_ref.isnot(None)).with_entities(Prediction.patient_ref).distinct().count(),
        "high_risk_open": risk["high"],
    }


RISK_RANK = {"low": 0, "medium": 1, "high": 2}


def _sites(q) -> list[dict]:
    """Analyses per body site with the highest risk seen there (drives the dashboard body map)."""
    out: dict[str, dict] = {}
    for site, cls, n in (q.filter(Prediction.lesion_site.isnot(None))
                         .with_entities(Prediction.lesion_site, Prediction.predicted_class, func.count())
                         .group_by(Prediction.lesion_site, Prediction.predicted_class).all()):
        d = out.setdefault(site, {"site": site, "count": 0, "max_risk": "low"})
        d["count"] += n
        r = CLASS_INFO[cls][1]
        if RISK_RANK[r] > RISK_RANK[d["max_risk"]]:
            d["max_risk"] = r
    return sorted(out.values(), key=lambda d: -d["count"])


@router.get("/today")
def today(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict:
    """Today's work at a glance: new analyses, reviews waiting, check-ups today, check-up requests, unread messages."""
    from models.db_models import Appointment
    from routers.casechat import inbox
    from routers.history import _scope
    from services import clinic_service
    start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    scope = _scope(db, user)
    staff = user.role in ("clinician", "admin", "super_admin")
    appts = db.query(Appointment).filter(Appointment.status == "scheduled", Appointment.scheduled_at >= start,
                                         Appointment.scheduled_at < start + timedelta(days=1))
    appts = appts.filter(Appointment.doctor_id == user.id) if staff and not is_admin(user) else \
        appts if clinic_service.is_global(user) else appts.filter(Appointment.patient_id.in_(clinic_service.clinic_user_ids(user))) if staff else \
        appts.filter(Appointment.patient_id == user.id)
    requests = 0
    if staff:
        rq = db.query(Appointment).filter(Appointment.status == "requested")
        rq = rq if clinic_service.is_global(user) else rq.filter(Appointment.patient_id.in_(clinic_service.clinic_user_ids(user)))
        requests = rq.filter((Appointment.doctor_id == user.id) | (Appointment.doctor_id.is_(None))).count()
    return {
        "analyses_today": scope.filter(Prediction.created_at >= start).count(),
        "reviews_waiting": scope.filter(Prediction.review_status == "pending").count() if staff else 0,
        "high_risk_waiting": scope.filter(Prediction.review_status == "pending",
                                          Prediction.predicted_class.in_(["mel", "bcc", "akiec"])).count() if staff else 0,
        "checkups_today": appts.count(),
        "checkup_requests": requests,
        "unread_messages": sum(r["unread"] for r in inbox(db, user)) + _dm_unread(db, user),
    }


def _dm_unread(db, user) -> int:
    from routers.messages import threads
    try:
        return sum(t["unread"] for t in threads(None, db, user))
    except Exception:  # noqa: BLE001 - the dashboard must load even if messages fail
        return 0


def _combined() -> dict:
    """The combined model's test numbers (every model tuned together), when available."""
    import json

    from config import settings
    try:
        return json.loads((settings.MODELS_DIR / "ensemble.json").read_text()).get("combined") or {}
    except Exception:  # noqa: BLE001
        return {}
