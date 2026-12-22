"""Clinic analytics (staff), FHIR export of an analysis (hospital systems) and the AI self-test result.

Analytics: analyses per day, risk and diagnosis mix, doctor-review turnaround, busiest hours and weekdays, and
check-ups; for the cases the user may see (admins: their clinic). CSV export of the daily table.
FHIR: an analysis as a FHIR R4 Bundle (Patient, Media, Observation, DiagnosticReport) with SNOMED CT codes, so it
can be imported by hospital software that speaks FHIR.
"""
from __future__ import annotations

import csv
import io
import statistics
import uuid
from collections import Counter, defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, Response
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from models.db_models import Appointment, Prediction, User
from routers.history import _get, _scope
from routers.review import require_reviewer
from services.audit_service import audit
from services.auth_service import get_current_user, now
from services.ml_service import CLASS_INFO

router = APIRouter(tags=["analytics"])
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _rows(db: Session, user: User, days: int):
    since = now() - timedelta(days=days)
    return _scope(db, user).filter(Prediction.created_at >= since).all(), since


@router.get("/analytics")
def analytics(days: int = Query(30, ge=7, le=365), db: Session = Depends(get_db), user: User = Depends(require_reviewer)) -> dict:
    rows, since = _rows(db, user, days)
    by_day = defaultdict(lambda: {"analyses": 0, "high": 0, "medium": 0, "low": 0, "reviewed": 0, "not_sure": 0})
    by_week = defaultdict(lambda: {"confirmed": 0, "corrected": 0, "analyses": 0, "not_sure": 0})   # 9.11
    hours, weekdays, classes, risks = Counter(), Counter(), Counter(), Counter()
    turnaround = []
    for p in rows:
        t = p.created_at
        d = by_day[t.date().isoformat()]
        risk = CLASS_INFO[p.predicted_class][1]
        d["analyses"] += 1
        d[risk] += 1
        wk = by_week[(t.date() - timedelta(days=t.weekday())).isoformat()]
        wk["analyses"] += 1
        if (p.uncertainty or {}).get("status") == "uncertain":
            d["not_sure"] += 1
            wk["not_sure"] += 1
        if p.review_status in ("confirmed", "corrected"):
            wk[p.review_status] += 1
        risks[risk] += 1
        classes[p.predicted_class] += 1
        hours[t.hour] += 1
        weekdays[t.weekday()] += 1
        if p.reviewed_at and p.review_status in ("confirmed", "corrected", "inconclusive"):
            d["reviewed"] += 1
            ra = p.reviewed_at if p.reviewed_at.tzinfo else p.reviewed_at.replace(tzinfo=t.tzinfo)
            turnaround.append(max(0.0, (ra - t).total_seconds() / 3600))
    start = since.date()
    series = [{"date": (start + timedelta(days=i)).isoformat(), **by_day[(start + timedelta(days=i)).isoformat()]}
              for i in range(days + 1)]
    reviewed = [p for p in rows if p.review_status in ("confirmed", "corrected")]
    appts = db.query(Appointment).filter(Appointment.created_at >= since).all()
    visible_cases = {p.id for p in rows}
    appts = [a for a in appts if a.prediction_id in visible_cases or a.doctor_id == user.id or user.role in ("admin", "super_admin")]
    return {
        "days": days, "total": len(rows), "series": series,
        "risk_mix": {r: risks.get(r, 0) for r in ("high", "medium", "low")},
        # 9.11 AI accuracy over time: share of doctor-reviewed analyses where the doctor agreed, per week (Monday)
        "accuracy_weeks": [{"week": k, "reviewed": v["confirmed"] + v["corrected"],
                            "agreement": round(v["confirmed"] / (v["confirmed"] + v["corrected"]), 3) if v["confirmed"] + v["corrected"] else None,
                            "not_sure_share": round(v["not_sure"] / v["analyses"], 3) if v["analyses"] else None, "analyses": v["analyses"]}
                           for k, v in sorted(by_week.items())],
        "not_sure": sum(1 for p in rows if (p.uncertainty or {}).get("status") == "uncertain"),
        "diagnoses": [{"class": c, "name": CLASS_INFO[c][0], "count": n} for c, n in classes.most_common()],
        "busiest_hours": [{"hour": h, "count": hours.get(h, 0)} for h in range(24)],
        "weekdays": [{"day": DAYS[i], "count": weekdays.get(i, 0)} for i in range(7)],
        "reviews": {"reviewed": len(reviewed), "pending": sum(1 for p in rows if p.review_status == "pending"),
                    "agreement": (sum(p.review_status == "confirmed" for p in reviewed) / len(reviewed)) if reviewed else None,
                    "median_turnaround_hours": round(statistics.median(turnaround), 1) if turnaround else None},
        "appointments": {s: sum(a.status == s for a in appts) for s in ("requested", "scheduled", "done", "declined", "cancelled")},
    }


@router.get("/analytics/export.csv")
def analytics_csv(request: Request, days: int = Query(30, ge=7, le=365), db: Session = Depends(get_db),
                  user: User = Depends(require_reviewer)) -> Response:
    data = analytics(days, db, user)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["date", "analyses", "high_risk", "medium_risk", "low_risk", "reviewed"])
    for r in data["series"]:
        w.writerow([r["date"], r["analyses"], r["high"], r["medium"], r["low"], r["reviewed"]])
    audit(db, request, "analytics.export", user, details={"days": days})
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="skinfair-analytics-{days}d.csv"'})


# ------------------------------------------------------------------ FHIR R4 export
SNOMED = {  # SNOMED CT concepts for the seven classes
    "mel": ("372244006", "Malignant melanoma of skin"), "nv": ("400010006", "Melanocytic naevus"),
    "bcc": ("254701007", "Basal cell carcinoma of skin"), "akiec": ("201101007", "Actinic keratosis"),
    "bkl": ("400096001", "Seborrhoeic keratosis"), "df": ("200560001", "Dermatofibroma"),
    "vasc": ("400210000", "Vascular lesion of skin"),
}
SITE_SNOMED = {"face": "89545001", "scalp": "41695006", "neck": "45048000", "chest": "51185008", "abdomen": "818983003",
               "back": "77568009", "upper extremity": "53120007", "hand": "85562004", "lower extremity": "61685007",
               "foot": "56459004", "ear": "117590005", "genital": "263767004", "trunk": "22943007", "acral": "91723000"}


def fhir_bundle(p: Prediction) -> dict:
    """One analysis as a FHIR R4 Bundle (Patient, Media, Observation, DiagnosticReport), SNOMED CT coded."""
    base = settings.PUBLIC_URL.rstrip("/")
    pat_id, media_id, obs_id, rep_id = (f"{kind}-{p.id}" for kind in ("patient", "media", "obs", "report"))
    code, display = SNOMED[p.predicted_class]
    patient = {"resourceType": "Patient", "id": pat_id,
               "identifier": [{"system": f"{base}/patient-ref", "value": p.patient_ref}] if p.patient_ref else []}
    if p.patient_sex in ("male", "female", "other"):
        patient["gender"] = p.patient_sex
    media = {"resourceType": "Media", "id": media_id, "status": "completed", "subject": {"reference": f"Patient/{pat_id}"},
             "createdDateTime": p.created_at.isoformat(),
             "content": {"contentType": "image/jpeg", "url": f"{base}{p.image_path}", "title": "Skin lesion photo"}}
    if p.lesion_site in SITE_SNOMED:
        media["bodySite"] = {"coding": [{"system": "http://snomed.info/sct", "code": SITE_SNOMED[p.lesion_site], "display": p.lesion_site}]}
    obs = {"resourceType": "Observation", "id": obs_id, "status": "final" if p.review_status in ("confirmed", "corrected") else "preliminary",
           "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category", "code": "imaging"}]}],
           "code": {"text": "AI-assisted skin lesion classification (SkinFair)"},
           "subject": {"reference": f"Patient/{pat_id}"}, "effectiveDateTime": p.created_at.isoformat(),
           "valueCodeableConcept": {"coding": [{"system": "http://snomed.info/sct", "code": code, "display": display}],
                                    "text": CLASS_INFO[p.predicted_class][0]},
           "interpretation": [{"text": f"{CLASS_INFO[p.predicted_class][1]} risk"}],
           "component": [{"code": {"text": f"probability {c}"}, "valueQuantity": {"value": round(v, 4), "unit": "1"}}
                         for c, v in sorted(p.all_class_scores.items(), key=lambda kv: -kv[1])],
           "derivedFrom": [{"reference": f"Media/{media_id}"}],
           "note": [{"text": "Decision support, not a diagnosis. Model: " + (p.model_version or "SkinFair")}]}
    if p.review_status in ("confirmed", "corrected") and p.reviewed_class in SNOMED:
        rc, rd = SNOMED[p.reviewed_class]
        obs["note"].append({"text": f"Clinician review: {p.review_status}, {rd} (SNOMED {rc})"})
    report = {"resourceType": "DiagnosticReport", "id": rep_id, "status": obs["status"],
              "code": {"text": "Skin lesion analysis"}, "subject": {"reference": f"Patient/{pat_id}"},
              "effectiveDateTime": p.created_at.isoformat(), "issued": now().isoformat(),
              "result": [{"reference": f"Observation/{obs_id}"}], "media": [{"link": {"reference": f"Media/{media_id}"}}],
              "conclusion": f"{display} ({p.confidence:.0%} model confidence)",
              "conclusionCode": [{"coding": [{"system": "http://snomed.info/sct", "code": code, "display": display}]}]}
    bundle = {"resourceType": "Bundle", "id": str(uuid.uuid4()), "type": "collection", "timestamp": now().isoformat(),
              "entry": [{"fullUrl": f"urn:uuid:{r['id']}", "resource": r} for r in (patient, media, obs, report)]}
    return bundle


@router.get("/history/{pid}/fhir")
def fhir(pid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> JSONResponse:
    p = _get(db, user, pid)
    bundle = fhir_bundle(p)
    audit(db, request, "prediction.fhir_export", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref)
    return JSONResponse(bundle, media_type="application/fhir+json",
                        headers={"Content-Disposition": f'attachment; filename="skinfair-{str(p.id)[:8]}.fhir.json"'})


@router.get("/self-test")
def self_test_status(_: User = Depends(require_reviewer)) -> dict:
    from services.settings_service import get
    return get("self_test")


# ------------------------------------------------------------------ hospital systems: HL7 v2 and one-click sending
@router.get("/history/{pid}/hl7")
def hl7(pid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> Response:
    """The analysis as an HL7 v2.5.1 ORU^R01 result message (SNOMED CT coded)."""
    from services import hospital_link
    p = _get(db, user, pid)
    audit(db, request, "prediction.hl7_export", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref)
    return Response(hospital_link.hl7_message(p), media_type="x-application/hl7-v2+er7",
                    headers={"Content-Disposition": f'attachment; filename="skinfair-{str(p.id)[:8]}.hl7"'})


@router.post("/history/{pid}/send-to-hospital")
def send_to_hospital(pid: uuid.UUID, request: Request, db: Session = Depends(get_db), user: User = Depends(require_reviewer)) -> dict:
    from services import hospital_link
    p = _get(db, user, pid)
    if hospital_link.config()["mode"] == "off":
        raise HTTPException(status.HTTP_409_CONFLICT, "No hospital system is connected. A super admin sets it up in Admin panel -> Hospital link.")
    r = hospital_link.send(p)
    audit(db, request, "prediction.hospital_send", user, outcome="success" if r["ok"] else "failure", target_type="prediction",
          target_id=p.id, patient_ref=p.patient_ref, details=r)
    return r


@router.get("/hospital-link/status")
def hospital_status(_: User = Depends(get_current_user)) -> dict:
    """Is a hospital system connected (to show the Send button)?"""
    from services import hospital_link
    c = hospital_link.config()
    return {"connected": c["mode"] != "off", "mode": c["mode"]}
