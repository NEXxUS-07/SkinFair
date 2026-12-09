"""My data: everyone can download everything SkinFair holds about them (a zip of JSON files and their photos).

Includes the profile, every own analysis (with its photo), appointments and the chat messages on own cases.
Security data (password hash, 2FA secrets, tokens) is never exported.
"""
from __future__ import annotations

import io
import json
import zipfile
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from sqlalchemy import or_
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import Appointment, CaseMessage, Prediction, User
from services.audit_service import audit
from services.auth_service import get_current_user

router = APIRouter(prefix="/me", tags=["my data"])


def _j(v):
    return v.isoformat() if isinstance(v, datetime) else str(v) if v is not None and not isinstance(v, (str, int, float, bool, list, dict)) else v


@router.get("/export")
@limiter.limit("5/hour")
def export(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> Response:
    buf = io.BytesIO()
    preds = db.query(Prediction).filter(Prediction.user_id == user.id).order_by(Prediction.created_at).all()
    pids = [p.id for p in preds]
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("profile.json", json.dumps({"name": user.full_name, "email": user.email, "role": user.role,
                                               "created_at": _j(user.created_at)}, indent=1))
        rows = []
        for p in preds:
            photo = None
            if p.image_path and p.image_path.startswith("/static/"):
                f = settings.STATIC_DIR / p.image_path.removeprefix("/static/")
                if f.is_file() and f.resolve().is_relative_to(settings.STATIC_DIR.resolve()):
                    photo = f"photos/{p.id}.jpg"
                    z.write(f, photo)
            rows.append({k: _j(getattr(p, k)) for k in (
                "id", "created_at", "predicted_class", "confidence", "all_class_scores", "patient_ref", "patient_age",
                "patient_sex", "lesion_site", "skin_type", "notes", "review_status", "reviewed_class", "review_note",
                "change_check")} | {"photo": photo})
        z.writestr("analyses.json", json.dumps(rows, indent=1))
        appts = db.query(Appointment).filter(Appointment.patient_id == user.id).all()
        z.writestr("appointments.json", json.dumps([{k: _j(getattr(a, k)) for k in (
            "id", "status", "mode", "reason", "preferred", "scheduled_at", "location", "doctor_note", "created_at")} for a in appts], indent=1))
        msgs = db.query(CaseMessage).filter(or_(CaseMessage.prediction_id.in_(pids) if pids else False,
                                                CaseMessage.sender_id == user.id)).order_by(CaseMessage.created_at).all()
        names = {u.id: u.full_name for u in db.query(User).filter(User.id.in_({m.sender_id for m in msgs if m.sender_id})).all()} if msgs else {}
        out = []
        for m in msgs:
            ph = None
            if m.photo and "/" not in m.photo and (settings.DATA_DIR / "chat" / m.photo).is_file():
                ph = f"chat_photos/{m.photo}"
                z.write(settings.DATA_DIR / "chat" / m.photo, ph)
            out.append({"case": str(m.prediction_id), "from": names.get(m.sender_id, "former user"), "at": _j(m.created_at),
                        "text": m.body, "photo": ph})
        z.writestr("messages.json", json.dumps(out, indent=1))
        z.writestr("README.txt", "Your data from SkinFair, exported " + datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
                   + ".\nanalyses.json: every analysis you made (photos in photos/).\nappointments.json, messages.json: your "
                   "check-ups and case messages.\nThe AI results are decision support, not a diagnosis.\n")
    audit(db, request, "user.export", user, details={"analyses": len(preds)})
    name = f"skinfair-my-data-{datetime.now(timezone.utc):%Y%m%d}.zip"
    return Response(buf.getvalue(), media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ---- app crash reports: a page of the app crashed for this user -> the admins are told (once per kind, per 10 minutes)
_recent_crashes: dict[str, float] = {}


@router.post("/crash", status_code=204)
@limiter.limit("20/hour")
def report_crash(request: Request, body: dict, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> Response:
    import logging
    import time
    msg = str(body.get("message") or "Unknown error")[:300]
    page = str(body.get("path") or "")[:200]
    platform = str(body.get("platform") or "")[:40]
    stack = str(body.get("stack") or "")[:2000]
    logging.getLogger("skinfair.crash").error("app crash user=%s page=%s platform=%s: %s\n%s", user.id, page, platform, msg, stack)
    audit(db, request, "app.crash", user, outcome="failure", target_type="page", target_id=page or None,
          details={"message": msg, "platform": platform, "stack": stack[:600]})
    key = f"{msg}|{page}"
    now = time.time()
    if now - _recent_crashes.get(key, 0) > 600:
        _recent_crashes[key] = now
        from services.care_service import tell
        admins = [u.id for u in db.query(User).filter(User.role.in_(("admin", "super_admin")), User.is_active.is_(True)).all()]
        tell(db, admins, {"type": "app.crash", "id": page},
             "App error reported",
             f"A page crashed for {user.full_name or user.email} on {page or 'a page'} ({platform or 'app'}): {msg}",
             "/audit", "Open the audit log")
    return Response(status_code=204)
