"""Nightly AI self-test: the app analyses its bundled reference photos (public HAM10000 images whose diagnosis is
known from the file name) and checks that the AI still loads, answers, is fast enough and gets them right.

It is a smoke test for breakage (a corrupt model file, a failed update, a broken dependency), not an accuracy
study: 14 photos cannot measure accuracy. The super admins are e-mailed when it fails. The last result is shown in
Admin panel -> Monitoring and Analytics.
"""
from __future__ import annotations

import time

from sqlalchemy.orm import Session

MIN_CORRECT = 0.5      # these reference photos are classified correctly by the deployed ensemble well above this
MAX_SECONDS = 15.0     # per photo, generous for slow computers


def run(db: Session) -> dict:
    from PIL import Image

    from models.db_models import User
    from services import email_service
    from services.auth_service import now
    from services.demo_service import _samples_dir
    from services.ml_service import MLService
    from services.settings_service import set_value
    out = {"at": now().isoformat(), "ok": False, "checked": 0, "correct": 0, "items": [], "error": None}
    try:
        svc = MLService.instance()
        if not svc.wait_ready(180):
            raise RuntimeError(f"the AI models are not loaded ({svc.error or 'still loading'})")
        files = sorted(_samples_dir().glob("*.jpg"))
        if not files:
            raise RuntimeError("the reference photos are missing")
        slowest = 0.0
        for f in files:
            truth = f.name.split("_")[0]
            t = time.perf_counter()
            r = svc.predict(Image.open(f).convert("RGB"))
            dt = time.perf_counter() - t
            slowest = max(slowest, dt)
            out["items"].append({"file": f.name, "truth": truth, "predicted": r["predicted_class"],
                                 "confidence": round(r["confidence"], 3), "seconds": round(dt, 2)})
            out["checked"] += 1
            out["correct"] += r["predicted_class"] == truth
        out["accuracy"] = round(out["correct"] / out["checked"], 3)
        out["slowest_seconds"] = round(slowest, 2)
        problems = []
        if out["accuracy"] < MIN_CORRECT:
            problems.append(f"only {out['correct']} of {out['checked']} reference photos were classified correctly")
        if slowest > MAX_SECONDS:
            problems.append(f"an analysis took {slowest:.1f} s")
        out["ok"] = not problems
        out["error"] = "; ".join(problems) or None
    except Exception as e:  # noqa: BLE001
        out["error"] = str(e)
    set_value(db, "self_test", out, "automation")
    if not out["ok"]:
        for a in db.query(User).filter(User.role == "super_admin", User.is_active.is_(True)).all():
            email_service.send(email_service.security_notice_email(
                a.email, a.full_name, "SkinFair: the nightly AI self-test failed",
                f"The AI self-test failed: {out['error']}. Open Admin panel -> Monitoring for details."))
    return out
