"""Built-in automation engine (no Redis/Celery needed).

An asyncio loop inside the API process wakes every ``AUTOMATION_TICK_SECONDS`` and runs due jobs in a worker
thread. Jobs are claimed with an atomic UPDATE, so several API workers/replicas never run the same job twice.
Every run is recorded in ``automation_runs`` and shown on the Automations page, where admins can pause a job,
change its interval or run it now.

Jobs
    follow_up_reminders  e-mail clinicians about medium/high-risk lesions with no follow-up image after N days
    weekly_digest        weekly activity summary e-mail
    security_cleanup     purge expired/used e-mail tokens, dead sessions and old run logs
    database_backup      SQLite online backup with rotation (PostgreSQL: use the provider's backups)
    drift_monitor        compare recent analyses with the training data (class mix, "not sure" share), alert admins
    self_check_reminders monthly skin self-check reminder for patients
    model_health         check the models are loaded; reload them if not
    upload_retention     (off by default) delete image files of *unsaved* analyses older than the retention period
"""
from __future__ import annotations

import asyncio
import json
import logging
import traceback
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, or_, update
from sqlalchemy.orm import Session

from config import settings
from database import SessionLocal
from models.db_models import (AuthToken, AutomationJob, AutomationRun, Prediction, Reminder, User, UserSession)
from services import email_service

log = logging.getLogger("skinfair.automation")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(d: datetime | None) -> datetime | None:
    return d.replace(tzinfo=timezone.utc) if d is not None and d.tzinfo is None else d


@dataclass
class JobDef:
    key: str
    title: str
    description: str
    interval_minutes: int
    enabled: bool
    fn: Callable[[Session], tuple[str, dict]]
    admin_only_effect: bool = False


# ------------------------------------------------------------------ jobs
def _risk(cls: str) -> str:
    from services.ml_service import CLASS_INFO
    return CLASS_INFO[cls][1]


def _label(cls: str) -> str:
    from services.ml_service import CLASS_INFO
    return CLASS_INFO[cls][0]


def follow_up_reminders(db: Session) -> tuple[str, dict]:
    due_before = _now() - timedelta(days=settings.FOLLOW_UP_DAYS)
    window_start = due_before - timedelta(days=180)  # do not chase very old analyses
    cands = (db.query(Prediction)
             .outerjoin(Reminder, Reminder.prediction_id == Prediction.id)
             .filter(Reminder.id.is_(None), Prediction.user_id.isnot(None), Prediction.patient_ref.isnot(None),
                     Prediction.predicted_class.in_(["mel", "bcc", "akiec"]),
                     Prediction.created_at <= due_before, Prediction.created_at >= window_start)
             .all())
    by_user: dict = defaultdict(list)
    for p in cands:
        later = db.query(Prediction.id).filter(Prediction.user_id == p.user_id, Prediction.patient_ref == p.patient_ref,
                                               Prediction.created_at > p.created_at)
        if p.lesion_site:  # a follow-up of the same body site counts; without a site any follow-up counts
            later = later.filter(Prediction.lesion_site == p.lesion_site)
        later = later.first()
        if later is None:
            by_user[p.user_id].append(p)
    sent = skipped = 0
    for uid, preds in by_user.items():
        user = db.get(User, uid)
        for p in preds:  # recorded either way so a reminder is evaluated once
            db.add(Reminder(prediction_id=p.id, user_id=uid))
        if not user or not user.is_active or not user.notify_reminders:
            skipped += 1
            continue
        items = [{"patient": p.patient_ref, "site": p.lesion_site or "unspecified site", "label": _label(p.predicted_class),
                  "days": (_now() - _aware(p.created_at)).days} for p in sorted(preds, key=lambda x: x.created_at)]
        if email_service.deliver(email_service.follow_up_email(user.email, user.full_name, items)):
            sent += 1
        from services import push_service
        push_service.notify_users(db, [uid], "Time to re-check a spot",
                                  f"{len(items)} tracked spot(s) are due for a follow-up photo.", {"type": "follow_up"})
    db.commit()
    n = sum(len(v) for v in by_user.values())
    return f"{n} follow-up(s) due; e-mailed {sent} user(s)" + (f", {skipped} opted out" if skipped else ""), {
        "due": n, "users_emailed": sent, "opted_out": skipped}


def weekly_digest(db: Session) -> tuple[str, dict]:
    since = _now() - timedelta(days=7)
    rows = (db.query(Prediction.user_id, Prediction.predicted_class, Prediction.patient_ref, Prediction.saved)
            .filter(Prediction.created_at >= since, Prediction.user_id.isnot(None)).all())
    per: dict = defaultdict(lambda: {"Analyses": 0, "High risk": 0, "Patients": set(), "Saved": 0})
    for uid, cls, ref, saved in rows:
        s = per[uid]
        s["Analyses"] += 1
        s["High risk"] += _risk(cls) == "high"
        if ref:
            s["Patients"].add(ref)
        s["Saved"] += bool(saved)
    sent = 0
    for uid, s in per.items():
        user = db.get(User, uid)
        if not user or not user.is_active or not user.notify_digest or not user.email_verified:
            continue
        cards = {**s, "Patients": len(s["Patients"])}
        if email_service.deliver(email_service.digest_email(user.email, user.full_name, {"cards": cards})):
            sent += 1
    return f"sent {sent} digest(s) for {len(rows)} analyses", {"users": sent, "analyses": len(rows)}


def security_cleanup(db: Session) -> tuple[str, dict]:
    now = _now()
    t = db.execute(delete(AuthToken).where(or_(AuthToken.expires_at < now - timedelta(days=1),
                                               AuthToken.used_at < now - timedelta(days=1)))).rowcount
    s = db.execute(delete(UserSession).where(or_(UserSession.expires_at < now,
                                                 UserSession.revoked_at < now - timedelta(days=7)))).rowcount
    r = db.execute(delete(AutomationRun).where(AutomationRun.started_at < now - timedelta(days=90))).rowcount
    db.commit()
    return f"removed {t} token(s), {s} session(s), {r} old run log(s)", {"tokens": t, "sessions": s, "runs": r}


def _health_watch(db: Session) -> tuple[str, dict]:
    from services import monitor_service
    return monitor_service.watch(db)


def _appointment_reminders(db: Session) -> tuple[str, dict]:
    from services import care_service
    return care_service.send_reminders(db)


def _rechecks(db: Session) -> tuple[str, dict]:
    from routers import rechecks
    return rechecks.run(db)


def _spot_reminders(db: Session) -> tuple[str, dict]:
    from services import spot_reminders
    return spot_reminders.run(db)


def _drive_backup(db: Session) -> tuple[str, dict]:
    from services import google_drive
    r = google_drive.backup_now(db)
    if r.get("skipped"):
        return "skipped: Google Drive is not connected", r
    return (f"uploaded {r['file']} to Google Drive" if r.get("uploaded") else f"FAILED: {r['error']}"), r


def _self_test(db: Session) -> tuple[str, dict]:
    from services import self_test
    r = self_test.run(db)
    msg = f"{r['correct']}/{r['checked']} reference photos correct" if r.get("checked") else "could not run"
    return (f"passed: {msg}" if r["ok"] else f"FAILED: {r['error']} ({msg})"), {k: v for k, v in r.items() if k != "items"}


def _data_retention(db: Session) -> tuple[str, dict]:
    from services import retention_service
    r = retention_service.run(db)
    if r.get("skipped"):
        return "skipped: retention is off (Admin panel -> Data)", r
    return f"removed {r['photos']} old photo(s) and {r['messages']} old message(s); safety backup {r['safety_backup']}", r


def database_backup(db: Session) -> tuple[str, dict]:
    from services import backup_service
    if not backup_service.supported():
        return "skipped: PostgreSQL detected, use your provider's automated backups or pg_dump", {"skipped": True}
    b = backup_service.create()
    return f"encrypted backup {b['name']} ({b['bytes'] / 1e6:.1f} MB); keeping {settings.BACKUP_KEEP}", {
        "file": b["name"], "bytes": b["bytes"]}


def _training_mix() -> dict[str, float]:
    p = settings.RESULTS_DIR / "dataset_summary.json"
    try:
        counts = json.loads(p.read_text())["overall"]["counts"]
    except (OSError, KeyError, ValueError):
        counts = {"akiec": 327, "bcc": 514, "bkl": 1099, "df": 115, "mel": 1113, "nv": 6705, "vasc": 142}
    n = sum(counts.values())
    return {k: v / n for k, v in counts.items()}


DRIFT_THRESHOLD = 0.30
DRIFT_MIN_SAMPLES = 30


UNCERTAIN_THRESHOLD = 0.35   # more than this share of recent analyses marked "not sure": photos unlike the training data


def _uncertain_rate(db: Session, since) -> tuple[float | None, int]:
    """Share of recent lesion analyses the model marked "not sure" (out-of-distribution photo, models disagree...)."""
    rows = [u for (u,) in db.query(Prediction.uncertainty).filter(Prediction.created_at >= since).all()]
    rows = [u for u in rows if isinstance(u, dict) and u.get("status")]
    if not rows:
        return None, 0
    return sum(u.get("status") == "uncertain" for u in rows) / len(rows), len(rows)


def drift_monitor(db: Session) -> tuple[str, dict]:
    """Two drift signals over the last 30 days: the mix of predicted classes against the training data, and the share
    of photos the model was "not sure" about (new cameras, lighting or skin tones the model has not seen). Either one
    alerts the admins by e-mail and on the bell."""
    since = _now() - timedelta(days=30)
    rows = dict(db.query(Prediction.predicted_class, func.count()).filter(Prediction.created_at >= since)
                .group_by(Prediction.predicted_class).all())
    n = sum(rows.values())
    if n < DRIFT_MIN_SAMPLES:
        return f"not enough data ({n}/{DRIFT_MIN_SAMPLES} analyses in 30 days)", {"samples": n}
    base = _training_mix()
    recent = {k: rows.get(k, 0) / n for k in base}
    tv = 0.5 * sum(abs(recent[k] - base[k]) for k in base)
    unsure, n_unsure = _uncertain_rate(db, since)
    report = {"samples": n, "tv_distance": round(tv, 3), "threshold": DRIFT_THRESHOLD,
              "uncertain_rate": round(unsure, 3) if unsure is not None else None,
              "uncertain_threshold": UNCERTAIN_THRESHOLD,
              "recent": {k: round(v, 3) for k, v in recent.items()}, "training": {k: round(v, 3) for k, v in base.items()}}
    reasons = []
    if tv > DRIFT_THRESHOLD:
        reasons.append(f"class mix (TV {tv:.2f} > {DRIFT_THRESHOLD})")
    if unsure is not None and n_unsure >= DRIFT_MIN_SAMPLES and unsure > UNCERTAIN_THRESHOLD:
        reasons.append(f"{unsure:.0%} of photos marked not sure (> {UNCERTAIN_THRESHOLD:.0%})")
    if reasons:
        admins = db.query(User).filter(User.role.in_(["admin", "super_admin"]), User.is_active.is_(True)).all()
        for admin in admins:
            email_service.deliver(email_service.drift_alert_email(admin.email, admin.full_name, report))
        try:
            from services import care_service
            care_service.save_notifications(
                db, [a.id for a in admins], {"type": "model.drift", "id": _now().date().isoformat()},
                "Recent photos look different from the training data",
                "Drift found in " + " and ".join(reasons) + ". Check the camera, lighting and photo guide; "
                "biopsy-confirmed reviews help retrain the model.", "/admin?tab=monitoring")
        except Exception:  # noqa: BLE001 - the e-mail already went out
            log.exception("drift bell alert failed")
        report["alerted"] = True
        report["reasons"] = reasons
        return "drift detected: " + "; ".join(reasons) + "; admins alerted", report
    extra = f", {unsure:.0%} not sure" if unsure is not None else ""
    return f"no drift (TV {tv:.2f} on {n} analyses{extra})", report


SELF_CHECK_DAYS = 30


def self_check_reminders(db: Session) -> tuple[str, dict]:
    """Once a month, remind each patient (who has reminders on) to check their skin and photograph any spot that
    changed: when they have made no analysis for SELF_CHECK_DAYS days and were not reminded in that time. Bell and
    phone notification; no e-mail."""
    from models.db_models import Notification, SkinAnalysis
    from services import care_service, push_service

    cut = _now() - timedelta(days=SELF_CHECK_DAYS)
    due = []
    for u in db.query(User).filter(User.role == "patient", User.is_active.is_(True), User.notify_reminders.is_(True)).all():
        if u.created_at and _aware(u.created_at) > cut:
            continue
        if db.query(Prediction.id).filter(Prediction.user_id == u.id, Prediction.created_at >= cut).first():
            continue
        if db.query(SkinAnalysis.id).filter(SkinAnalysis.user_id == u.id, SkinAnalysis.created_at >= cut).first():
            continue
        if db.query(Notification.id).filter(Notification.user_id == u.id, Notification.kind == "self_check",
                                            Notification.created_at >= cut).first():
            continue
        due.append(u.id)
    if due:
        title = "Time for your monthly skin check"
        text = "Look over your skin in good light. Photograph any spot that is new or has changed (ABCDE)."
        care_service.save_notifications(db, due, {"type": "self_check", "id": _now().date().isoformat()}, title, text, "/predict")
        try:
            push_service.notify_users(db, due, title, text, {"type": "self_check"})
        except Exception:  # noqa: BLE001 - the bell alert is saved
            log.exception("self-check push failed")
    return f"{len(due)} patient(s) reminded", {"reminded": len(due)}


def model_health(db: Session) -> tuple[str, dict]:
    from services.ml_service import MLService

    svc = MLService.instance()
    if svc.is_ready():
        return "models loaded", svc.status()
    svc.load()
    return ("models reloaded" if svc.is_ready() else "models still unavailable"), svc.status()


def upload_retention(db: Session) -> tuple[str, dict]:
    cutoff = _now() - timedelta(days=settings.UPLOAD_RETENTION_DAYS)
    old = db.query(Prediction).filter(Prediction.saved.is_(False), Prediction.created_at < cutoff).all()
    removed = 0
    for p in old:
        for url in (p.image_path, p.gradcam_path, p.shap_path):
            if url and url.startswith("/static/"):
                f = settings.STATIC_DIR / url.removeprefix("/static/")
                if f.is_file():
                    f.unlink()
                    removed += 1
    return f"deleted {removed} image file(s) from {len(old)} unsaved analyses older than " \
           f"{settings.UPLOAD_RETENTION_DAYS} days (records kept)", {"files": removed, "analyses": len(old)}


def email_retry(db: Session) -> tuple[str, dict]:
    r = email_service.retry_due()
    return (f"re-sent {r['sent']} of {r['due']} queued e-mail(s)" if r["due"] else "no e-mails waiting for a retry"), r


def _store_updates(db: Session) -> tuple[str, dict]:
    from routers.plugins import store_updates
    return store_updates(db)


JOBS: dict[str, JobDef] = {j.key: j for j in (
    JobDef("email_retry", "E-mail retries",
           "Re-sends e-mails that failed (server down, network error) after 5, 15, 60 and 180 minutes, then marks "
           "them failed in the e-mail log.", 5, True, email_retry, True),
    JobDef("follow_up_reminders", "Follow-up reminders",
           f"E-mails clinicians when a melanoma, BCC or actinic-keratosis analysis with a patient ID has had no "
           f"follow-up image for {settings.FOLLOW_UP_DAYS} days.", 6 * 60, True, follow_up_reminders),
    JobDef("weekly_digest", "Weekly summary e-mail",
           "Sends each active user a summary of the last 7 days: analyses, high-risk findings, patients, saved cases.",
           7 * 24 * 60, True, weekly_digest),
    JobDef("security_cleanup", "Security clean-up",
           "Removes expired or used e-mail tokens, expired/revoked sessions and run logs older than 90 days.",
           24 * 60, True, security_cleanup),
    JobDef("database_backup", "Database backup",
           f"Makes a consistent copy of the SQLite database and keeps the last {settings.BACKUP_KEEP}.",
           24 * 60, True, database_backup, True),
    JobDef("drift_monitor", "Model drift monitor",
           "Compares the last 30 days of analyses with the training data: the class mix (total-variation distance > "
           "0.30) and the share of photos the model was not sure about (> 35 %). Alerts admins by e-mail and on the bell.",
           24 * 60, True, drift_monitor, True),
    JobDef("self_check_reminders", "Monthly skin self-check",
           "Reminds patients (bell and phone) to check their skin when they have made no analysis for 30 days.",
           24 * 60, True, self_check_reminders),
    JobDef("health_watch", "Health watch",
           "Every 5 minutes checks the database, AI model, disk space, e-mail, backups and server errors, and e-mails "
           "the super admins when something fails (at most once an hour per problem).", 5, True, _health_watch, True),
    JobDef("appointment_reminders", "Appointment reminders",
           "Every hour reminds patients and doctors by e-mail and phone about check-ups in the next 24 hours.",
           60, True, _appointment_reminders, True),
    JobDef("recheck_reminders", "Re-check reminders",
           "Every hour tells people when a spot they asked to re-check (\"re-check in 4 weeks\" on a result) is due.",
           60, True, _rechecks, True),
    JobDef("spot_reminders", "Mole map re-photo reminders",
           "Every 6 hours tells clinicians and patients when a spot they track is due for a new photo (interval set "
           "per spot on the Lesion tracking page).", 6 * 60, True, _spot_reminders),
    JobDef("drive_backup", "Google Drive backup",
           "Once a day makes an encrypted backup and uploads it to your Google Drive (folder 'SkinFair backups', "
           "newest 10 kept). Does nothing until Google Drive is connected in Admin panel -> Backups.", 24 * 60, True,
           _drive_backup, True),
    JobDef("ai_self_test", "Nightly AI self-test",
           "Every night analyses the 14 bundled reference photos (known diagnoses) to check that the AI loads, answers "
           "quickly and gets them right; e-mails the super admins if it fails.", 24 * 60, True, _self_test, True),
    JobDef("data_retention", "Data retention",
           "Once a day deletes patient photos and chat messages older than the limits set in Admin panel -> Data, "
           "after a safety backup. Does nothing until an admin sets a limit.", 24 * 60, True, _data_retention, True),
    JobDef("model_store_updates", "Model store updates",
           "Once a day looks in the online model store for newer versions of the installed AI models and tells the "
           "super admins (they decide whether to install).", 24 * 60, True, _store_updates, True),
    JobDef("model_health", "Model health check", "Checks that the classifiers are loaded and reloads them if not.",
           60, True, model_health, True),
    JobDef("upload_retention", "Upload retention",
           f"Deletes image files of analyses that were not saved and are older than {settings.UPLOAD_RETENTION_DAYS} "
           "days. Off by default because it deletes data.", 24 * 60, False, upload_retention, True),
)}


# ------------------------------------------------------------------ engine
def ensure_jobs(db: Session) -> None:
    existing = {j.key for j in db.query(AutomationJob).all()}
    for j in JOBS.values():
        if j.key not in existing:
            # first runs are staggered a few minutes after start-up
            db.add(AutomationJob(key=j.key, enabled=j.enabled, interval_minutes=j.interval_minutes,
                                 next_run_at=_now() + timedelta(minutes=5 + len(existing))))
    db.commit()


def run_job(key: str, trigger: str = "schedule") -> AutomationRun:
    job_def = JOBS[key]
    with SessionLocal() as db:
        run = AutomationRun(job_key=key, trigger=trigger)
        db.add(run)
        db.commit()
        try:
            summary, details = job_def.fn(db)
            run.status, run.summary, run.details = "ok", summary, details
        except Exception as e:  # noqa: BLE001 - a failing job must not kill the scheduler
            db.rollback()
            log.exception("automation job %s failed", key)
            run.status, run.summary = "error", f"{type(e).__name__}: {e}"
            run.details = {"traceback": traceback.format_exc()[-2000:]}
        run.finished_at = _now()
        db.execute(update(AutomationJob).where(AutomationJob.key == key)
                   .values(last_run_at=run.finished_at, last_status=run.status))
        db.merge(run)
        db.commit()
        log.info("automation %s (%s): %s", key, run.status, run.summary)
        return run


def _claim_due(db: Session) -> list[str]:
    """Atomically move next_run_at forward for each due job; only the worker whose UPDATE hits runs it."""
    now = _now()
    claimed = []
    for job in db.query(AutomationJob).filter(AutomationJob.enabled.is_(True)).all():
        if job.key not in JOBS or (job.next_run_at and _aware(job.next_run_at) > now):
            continue
        res = db.execute(update(AutomationJob)
                         .where(AutomationJob.key == job.key,
                                or_(AutomationJob.next_run_at.is_(None), AutomationJob.next_run_at == job.next_run_at))
                         .values(next_run_at=now + timedelta(minutes=job.interval_minutes)))
        if res.rowcount == 1:
            claimed.append(job.key)
    db.commit()
    return claimed


async def scheduler_loop() -> None:
    log.info("automation scheduler started (tick %ss)", settings.AUTOMATION_TICK_SECONDS)
    while True:
        try:
            with SessionLocal() as db:
                due = _claim_due(db)
            for key in due:
                await asyncio.to_thread(run_job, key)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("scheduler tick failed")
        await asyncio.sleep(settings.AUTOMATION_TICK_SECONDS)
