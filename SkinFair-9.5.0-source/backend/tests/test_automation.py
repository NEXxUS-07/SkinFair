"""Automation engine: follow-up reminders, backup, cleanup, drift monitor, scheduler claim and the API."""
import uuid
from datetime import datetime, timedelta, timezone

from tests.test_auth import outbox, verified_browser


def _user(email):
    from database import SessionLocal
    from models.db_models import User
    with SessionLocal() as db:
        return db.query(User).filter_by(email=email).one()


def _pred(db, user_id, cls, days_ago, ref="P-1", site="back", saved=False):
    from models.db_models import Prediction
    p = Prediction(image_path="/static/uploads/x.jpg", original_filename="x.jpg", predicted_class=cls, confidence=0.9,
                   all_class_scores={cls: 0.9}, processing_time_ms=10, user_id=user_id, patient_ref=ref,
                   lesion_site=site, saved=saved, created_at=datetime.now(timezone.utc) - timedelta(days=days_ago))
    db.add(p)
    return p


def test_follow_up_reminders_sent_once(client):
    from config import settings
    from database import SessionLocal
    from services.automation_service import run_job

    verified_browser(client, "doc@example.org")
    uid = _user("doc@example.org").id
    with SessionLocal() as db:
        _pred(db, uid, "mel", settings.FOLLOW_UP_DAYS + 5, ref="P-100", site="back")        # due
        _pred(db, uid, "bcc", settings.FOLLOW_UP_DAYS + 3, ref="P-200", site="face")        # followed up below
        _pred(db, uid, "bcc", 2, ref="P-200", site="face")
        _pred(db, uid, "nv", settings.FOLLOW_UP_DAYS + 5, ref="P-300", site="arm")          # low risk
        _pred(db, uid, "mel", 3, ref="P-400", site="leg")                                   # not due yet
        db.commit()
    run = run_job("follow_up_reminders", "manual")
    assert run.status == "ok", run.summary
    mails = outbox("follow_up", "doc@example.org")
    assert len(mails) == 1 and mails[0]["subject"].startswith("1 lesion follow-up")
    run_job("follow_up_reminders", "manual")
    assert len(outbox("follow_up", "doc@example.org")) == 1  # never twice


def test_reminders_respect_opt_out(client):
    from config import settings
    from database import SessionLocal
    from models.db_models import User
    from services.automation_service import run_job

    verified_browser(client, "quiet@example.org")
    with SessionLocal() as db:
        u = db.query(User).filter_by(email="quiet@example.org").one()
        u.notify_reminders = False
        _pred(db, u.id, "mel", settings.FOLLOW_UP_DAYS + 1, ref="Q-1")
        db.commit()
    run = run_job("follow_up_reminders", "manual")
    assert run.details["opted_out"] >= 1 and not outbox("follow_up", "quiet@example.org")


def test_backup_cleanup_drift_health(client):
    from config import settings
    from database import SessionLocal
    from models.db_models import AuthToken
    from services.automation_service import run_job

    run = run_job("database_backup", "manual")
    assert run.status == "ok" and (settings.backup_dir / run.details["file"]).exists()

    uid = _user("doc@example.org").id
    with SessionLocal() as db:
        db.add(AuthToken(user_id=uid, purpose="reset_password", token_hash=uuid.uuid4().hex * 2,
                         expires_at=datetime.now(timezone.utc) - timedelta(days=3)))
        db.commit()
    run = run_job("security_cleanup", "manual")
    assert run.status == "ok" and run.details["tokens"] >= 1

    run = run_job("drift_monitor", "manual")
    assert run.status == "ok" and "samples" in run.details
    assert run_job("model_health", "manual").status == "ok"


def test_drift_alert(client):
    from database import SessionLocal
    from services.automation_service import run_job

    uid = _user("doc@example.org").id
    with SessionLocal() as db:
        for i in range(40):  # 40 recent melanoma predictions: very different from the training mix
            _pred(db, uid, "mel", 1, ref=f"D-{i}")
        db.commit()
    run = run_job("drift_monitor", "manual")
    assert run.details.get("alerted") is True and outbox("drift_alert", "admin@skinfair.ai")


def test_scheduler_claims_due_jobs_once(client):
    from database import SessionLocal
    from models.db_models import AutomationJob
    from services.automation_service import _claim_due

    with SessionLocal() as db:
        for j in db.query(AutomationJob).all():
            j.next_run_at = datetime.now(timezone.utc) + timedelta(hours=1)
        db.get(AutomationJob, "security_cleanup").next_run_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
        assert _claim_due(db) == ["security_cleanup"]
        assert _claim_due(db) == []  # already claimed: next_run_at moved forward


def test_automation_api(client, auth):
    jobs = client.get("/api/automations", headers=auth).json()["jobs"]
    keys = {j["key"] for j in jobs}
    assert {"follow_up_reminders", "weekly_digest", "database_backup", "drift_monitor"} <= keys
    assert next(j for j in jobs if j["key"] == "upload_retention")["enabled"] is False  # deletes data: opt-in
    r = client.post("/api/automations/security_cleanup/run", headers=auth)
    assert r.status_code == 200 and r.json()["status"] == "ok" and r.json()["trigger"] == "manual"
    r = client.patch("/api/automations/weekly_digest", headers=auth, json={"enabled": False, "interval_minutes": 120})
    assert r.json()["enabled"] is False and r.json()["interval_minutes"] == 120
    assert client.patch("/api/automations/weekly_digest", headers=auth, json={"interval_minutes": 1}).status_code == 422
    runs = client.get("/api/automations/runs", headers=auth, params={"job": "security_cleanup"}).json()
    assert runs and runs[0]["job_key"] == "security_cleanup"

    c = verified_browser(client, "plain@example.org")
    assert c.get("/api/automations").status_code == 200
    assert c.post("/api/automations/security_cleanup/run",
                  headers={"X-CSRF-Token": c.cookies.get("sf_csrf")}).status_code == 403
