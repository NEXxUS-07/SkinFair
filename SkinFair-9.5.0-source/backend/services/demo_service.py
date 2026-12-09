"""Showcase data: one click fills an empty installation with realistic sample work, and one click removes it.

Everything it creates is marked: patients are "DEMO-…", the demo patient account is demo.patient@skinfair.demo.
It uses the bundled public HAM10000 sample images (sample_images/) and the real AI models, so every result,
heat map and change check is genuine output of this app.
"""
from __future__ import annotations

import secrets
import uuid
from datetime import timedelta
from pathlib import Path

from sqlalchemy.orm import Session

from config import settings
from models.db_models import Appointment, CaseMessage, CaseRead, Prediction, User

DEMO_EMAIL = "demo.patient@skinfair.demo"
def _samples_dir() -> Path:
    import sys
    for d in ([Path(sys._MEIPASS) / "sample_images"] if getattr(sys, "frozen", False) else []) + \
             [Path(__file__).resolve().parents[2] / "sample_images"]:
        if d.is_dir():
            return d
    raise ValueError("The sample images are missing from this installation.")
# (patient ref, age, sex, site, skin type, [(sample file, days ago)], owner: "patient" | "staff")
PLAN = [
    ("DEMO-001", 58, "male", "back", 2, [("nv_ISIC_0032291.jpg", 240), ("mel_ISIC_0025955.jpg", 120), ("mel_ISIC_0026545.jpg", 7)], "patient"),
    ("DEMO-002", 71, "female", "face", 3, [("bkl_ISIC_0025885.jpg", 200), ("akiec_ISIC_0028820.jpg", 30)], "staff"),
    ("DEMO-003", 45, "male", "upper extremity", 5, [("bcc_ISIC_0026968.jpg", 90), ("bcc_ISIC_0028814.jpg", 14)], "staff"),
    ("DEMO-004", 33, "female", "lower extremity", 4, [("df_ISIC_0025911.jpg", 60)], "staff"),
    ("DEMO-005", 26, "female", "chest", 1, [("nv_ISIC_0033111.jpg", 45)], "staff"),
    ("DEMO-006", 64, "male", "abdomen", 6, [("vasc_ISIC_0031103.jpg", 20), ("bkl_ISIC_0026139.jpg", 3)], "staff"),
]


def present(db: Session) -> bool:
    return db.query(Prediction).filter(Prediction.patient_ref.like("DEMO-%")).count() > 0


def load(db: Session, admin: User) -> dict:
    from PIL import Image

    from services.auth_service import hash_password, now
    from services.ml_service import MLService

    if present(db):
        raise ValueError("Showcase data is already loaded. Remove it first.")
    svc = MLService.instance()
    if not svc.wait_ready(180):
        raise ValueError("The AI models are not ready yet. Try again in a minute.")
    password = None
    patient = db.query(User).filter(User.email == DEMO_EMAIL).first()
    if patient is None:
        password = "Demo-" + secrets.token_urlsafe(9)
        patient = User(email=DEMO_EMAIL, full_name="Asha Demo", role="patient", hashed_password=hash_password(password),
                       is_active=True, email_verified=True)
        db.add(patient)
        db.commit()
    t = now()
    made: list[Prediction] = []
    for ref, age, sex, site, skin, photos, owner in PLAN:
        for fname, days in photos:
            img = Image.open(_samples_dir() / fname).convert("RGB")
            stem = uuid.uuid4().hex
            img.save(settings.STATIC_DIR / "uploads" / f"{stem}.jpg", quality=92)
            res = svc.predict(img)
            xai = svc.explain(img, res["predicted_class"], stem)
            p = Prediction(
                image_path=f"/static/uploads/{stem}.jpg", original_filename=f"demo-{fname}", predicted_class=res["predicted_class"],
                confidence=res["confidence"], all_class_scores=res["all_class_scores"], gradcam_path=xai.get("gradcam_url"),
                top_regions=xai.get("top_regions"), processing_time_ms=0, created_at=t - timedelta(days=days),
                user_id=patient.id if owner == "patient" else admin.id, model_version=settings.MODEL_VERSION, patient_ref=ref,
                patient_age=age, patient_sex=sex, lesion_site=site, skin_type=skin, skin_type_source="entered",
                saved=True, uncertainty=res.get("uncertainty"), notes="Showcase example (public HAM10000 image).")
            db.add(p)
            db.commit()
            made.append(p)
    # change checks between consecutive photos of the same spot
    from services import change_service
    for p in made:
        change_service.check_new(p.id, notify=False)   # sample data: no e-mails or pop-ups
    # doctor reviews on older cases: the true diagnosis is in the sample's file name
    for p in made:
        truth = p.original_filename.removeprefix("demo-").split("_")[0]
        if (t - p.created_at.replace(tzinfo=t.tzinfo)).days > 10:
            p.review_status = "confirmed" if truth == p.predicted_class else "corrected"
            p.reviewed_class = truth
            p.review_source = "histopathology" if truth in ("mel", "bcc", "akiec") else "clinical"
            p.reviewed_by, p.reviewed_at = admin.id, p.created_at + timedelta(days=3)
    # the patient's latest photo: assigned to the doctor, a booked video check-up and a short conversation
    latest = max((p for p in made if p.user_id == patient.id), key=lambda p: p.created_at)
    latest.assigned_to, latest.assigned_at = admin.id, t
    db.add(Appointment(prediction_id=latest.id, patient_id=patient.id, doctor_id=admin.id, status="scheduled", mode="video",
                       reason="The mole on my back got darker and bigger.", preferred="weekday mornings",
                       scheduled_at=(t + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0),
                       duration_min=20, location=f"https://meet.jit.si/SkinFair-{secrets.token_urlsafe(12)}",
                       doctor_note="Please bring earlier photos if you have them."))
    db.add(CaseMessage(prediction_id=latest.id, sender_id=patient.id, body="Hello doctor, this spot changed a lot since spring.",
                       created_at=t - timedelta(hours=5)))
    db.add(CaseMessage(prediction_id=latest.id, sender_id=admin.id, created_at=t - timedelta(hours=4),
                       body="Thanks for sending it. The change check flags it too; I booked a video call for Thursday."))
    db.commit()
    return {"analyses": len(made), "patients": len(PLAN), "patient_email": DEMO_EMAIL, "patient_password": password}


def remove(db: Session) -> dict:
    preds = db.query(Prediction).filter(Prediction.patient_ref.like("DEMO-%")).all()
    ids = [p.id for p in preds]
    chat_dir = settings.DATA_DIR / "chat"
    if ids:
        for m in db.query(CaseMessage).filter(CaseMessage.prediction_id.in_(ids)).all():
            if m.photo and "/" not in m.photo:
                (chat_dir / m.photo).unlink(missing_ok=True)
            db.delete(m)
        db.query(CaseRead).filter(CaseRead.prediction_id.in_(ids)).delete(synchronize_session=False)
        db.query(Appointment).filter(Appointment.prediction_id.in_(ids)).delete(synchronize_session=False)
    for p in preds:
        for rel in (p.image_path, p.gradcam_path, p.shap_path):
            if rel and rel.startswith("/static/"):
                f = settings.STATIC_DIR / rel.removeprefix("/static/")
                if f.resolve().is_relative_to(settings.STATIC_DIR.resolve()):
                    f.unlink(missing_ok=True)
        db.delete(p)
    demo = db.query(User).filter(User.email == DEMO_EMAIL).first()
    if demo:
        db.query(Appointment).filter(Appointment.patient_id == demo.id).delete(synchronize_session=False)
        db.delete(demo)
    db.commit()
    return {"removed_analyses": len(preds), "removed_patient_account": bool(demo)}
