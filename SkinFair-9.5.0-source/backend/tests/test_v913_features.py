"""9.13: super admin sees every patient's analyses, times carry their zone, photo gate, re-check reminders, PDF history."""
from pathlib import Path

from tests.test_auth import PW, browser, csrf
from tests.test_superadmin import super_browser

ASSET = Path(__file__).parent / "assets" / "mel_sample.jpg"


def _patient(client, email):
    sa = super_browser()
    r = sa.post("/api/admin/users", json={"email": email, "full_name": "Pat Ient", "role": "patient", "password": PW}, headers=csrf(sa))
    assert r.status_code in (200, 201), r.text
    b = browser()
    assert b.post("/api/auth/login", json={"email": email, "password": PW}).status_code == 200
    return b, sa


def test_super_admin_sees_patient_analyses_with_zoned_times(client):
    pat, sa = _patient(client, "pat913@example.org")
    with open(ASSET, "rb") as f:
        r = pat.post("/api/predict", files={"file": ("m.jpg", f, "image/jpeg")}, data={"force_dermoscopic": "true"}, headers=csrf(pat))
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    items = sa.get("/api/history", params={"page_size": 100}).json()["items"]
    mine = sa.get("/api/history", params={"page_size": 100, "mine": True}).json()["items"]
    assert any(i["id"] == pid for i in items) and not any(i["id"] == pid for i in mine)
    created = next(i for i in items if i["id"] == pid)["created_at"]
    assert created.endswith("Z") or created.endswith("+00:00"), created          # phones read it as UTC, not local
    recent = sa.get("/api/dashboard/stats").json()
    assert "recent_skin" in recent and recent["recent_predictions"][0]["created_at"].endswith("+00:00")


def test_photo_check_gate_marks_not_skin():
    from services import photo_check as pc
    out = {"ok": True, "score": 90, "issues": []}
    pc.add_gate(out, "not_skin")
    assert out["ok"] is False and out["issues"][0]["code"] == "not_skin"
    out = {"ok": False, "score": 70, "issues": [{"code": "no_spot", "advice": ""}]}
    pc.add_gate(out, "skin_photo")                       # a rash needs no single spot
    assert out["ok"] is True and not out["issues"]


def test_recheck_reminder_and_pdf_history(client):
    pat, _ = _patient(client, "pat913b@example.org")
    ids = []
    for _ in range(2):
        with open(ASSET, "rb") as f:
            r = pat.post("/api/predict", files={"file": ("m.jpg", f, "image/jpeg")},
                         data={"force_dermoscopic": "true", "lesion_site": "back"}, headers=csrf(pat))
        ids.append(r.json()["id"])
    r = pat.post("/api/rechecks", json={"kind": "lesion", "analysis_id": ids[-1], "weeks": 4}, headers=csrf(pat))
    assert r.status_code == 201, r.text
    assert r.json()["due"] is False and len(pat.get("/api/rechecks").json()) == 1
    # due now: the hourly job tells the owner once
    from database import SessionLocal
    from datetime import timedelta
    from models.db_models import Recheck
    from routers import rechecks
    from services.auth_service import now
    with SessionLocal() as db:
        rc = db.query(Recheck).filter(Recheck.analysis_id == __import__("uuid").UUID(ids[-1])).one()
        rc.due_at = now() - timedelta(minutes=1)
        db.commit()
        assert rechecks.run(db)[1]["rechecks"] >= 1
        assert rechecks.run(db)[1]["rechecks"] == 0
    pdf = pat.get(f"/api/history/{ids[-1]}/report.pdf")
    if pdf.status_code == 200:                            # pdf_report feature on for patients
        assert pdf.content[:4] == b"%PDF" and pdf.content.count(b"/Type /Page") - pdf.content.count(b"/Type /Pages") >= 2
    assert pat.delete(f"/api/rechecks/{r.json()['id']}", headers=csrf(pat)).status_code == 204
