"""Monitoring: per-minute request / error / latency counters and model timings (last 24 h, in memory), a health
snapshot (database, model, disk, e-mail, backups, background jobs), and e-mail alerts when something breaks.

Counters are kept in memory (they restart with the app); alerts go to the super admins at most once an hour per
problem.
"""
from __future__ import annotations

import logging
import shutil
import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone

from config import settings

log = logging.getLogger("skinfair.monitor")
STARTED = time.time()
_lock = threading.Lock()
_minutes: deque = deque(maxlen=24 * 60)   # [minute_epoch, requests, errors_5xx, errors_4xx, ms_list, model_ms_list]
_last_alert: dict[str, float] = {}
ALERT_EVERY_S = 3600


def _bucket(now: float):
    m = int(now // 60) * 60
    if not _minutes or _minutes[-1][0] != m:
        _minutes.append([m, 0, 0, 0, [], []])
    return _minutes[-1]


def record_request(status: int, ms: float, path: str) -> None:
    if not path.startswith(settings.API_PREFIX) or path.endswith("/events"):
        return
    with _lock:
        b = _bucket(time.time())
        b[1] += 1
        if status >= 500:
            b[2] += 1
        elif status >= 400:
            b[3] += 1
        if len(b[4]) < 2000:
            b[4].append(ms)


def record_model(ms: float) -> None:
    with _lock:
        b = _bucket(time.time())
        if len(b[5]) < 2000:
            b[5].append(ms)


def _p95(xs):
    if not xs:
        return None
    s = sorted(xs)
    return round(s[min(len(s) - 1, int(0.95 * len(s)))])


def series(minutes: int = 60) -> list[dict]:
    now = int(time.time() // 60) * 60
    with _lock:
        by = {b[0]: b for b in _minutes}
    out = []
    for m in range(now - (minutes - 1) * 60, now + 60, 60):
        b = by.get(m)
        out.append({"t": datetime.fromtimestamp(m, timezone.utc).isoformat(), "requests": b[1] if b else 0,
                    "errors": b[2] if b else 0, "client_errors": b[3] if b else 0,
                    "p95_ms": _p95(b[4]) if b else None,
                    "model_ms": round(sum(b[5]) / len(b[5])) if b and b[5] else None})
    return out


def window(minutes: int = 15) -> dict:
    s = series(minutes)
    req = sum(x["requests"] for x in s)
    err = sum(x["errors"] for x in s)
    return {"requests": req, "errors": err, "error_rate": (err / req) if req else 0.0}


def health(db) -> dict:
    """Checks with ok / warn / fail and a short explanation."""
    from sqlalchemy import text
    from models.db_models import AutomationRun, EmailLog
    checks = {}
    try:
        db.execute(text("SELECT 1"))
        checks["database"] = ("ok", "Database answers")
    except Exception as e:  # noqa: BLE001
        checks["database"] = ("fail", f"Database error: {e}")
    try:
        from services.ml_service import MLService
        st = MLService.instance().status()
        svc = MLService.instance()
        if st.get("classifier"):
            checks["model"] = ("ok", f"AI model loaded ({st.get('runtime') or 'ready'})")
        elif svc.loading() or time.time() - STARTED < 600:
            # loading in the background after a start or reload: not a failure, no e-mail
            checks["model"] = ("warn", "AI model is loading")
        else:
            checks["model"] = ("fail", "AI model not loaded" + (f": {svc.error}" if getattr(svc, "error", None) else ""))
    except Exception as e:  # noqa: BLE001
        checks["model"] = ("fail", f"AI model error: {e}")
    try:
        du = shutil.disk_usage(settings.DATA_DIR)
        free_gb = du.free / 1e9
        checks["disk"] = ("ok" if free_gb > 2 else "warn" if free_gb > 0.5 else "fail", f"{free_gb:.1f} GB free")
    except OSError:
        checks["disk"] = ("warn", "Disk space unknown")
    try:
        from services import email_service
        if not email_service.is_configured():
            checks["email"] = ("warn", "No mail server set: e-mails stay in the local outbox")
        else:
            since = datetime.now(timezone.utc) - timedelta(hours=24)
            failed = db.query(EmailLog).filter(EmailLog.created_at >= since, EmailLog.status == "failed").count()
            sent = db.query(EmailLog).filter(EmailLog.created_at >= since, EmailLog.status == "sent").count()
            checks["email"] = ("fail" if failed and not sent else "warn" if failed else "ok", f"{sent} sent, {failed} failed in 24 h")
    except Exception as e:  # noqa: BLE001
        checks["email"] = ("warn", f"Mail status unknown: {e}")
    try:
        from services import backup_service
        if backup_service.supported():
            items = [b for b in backup_service.listing() if b["kind"] == "regular"]
            if not items:
                checks["backup"] = ("warn", "No backup yet")
            else:
                age_h = (datetime.now(timezone.utc) - datetime.fromisoformat(items[0]["created_at"])).total_seconds() / 3600
                checks["backup"] = ("ok" if age_h < 30 else "warn" if age_h < 72 else "fail", f"Last backup {age_h:.0f} h ago")
    except Exception as e:  # noqa: BLE001
        checks["backup"] = ("warn", f"Backup status unknown: {e}")
    try:
        since = datetime.now(timezone.utc) - timedelta(hours=24)
        bad = db.query(AutomationRun).filter(AutomationRun.started_at >= since, AutomationRun.status == "error").count()
        checks["jobs"] = ("ok" if not bad else "warn", f"{bad} failed background job(s) in 24 h" if bad else "Background jobs fine")
    except Exception:  # noqa: BLE001
        checks["jobs"] = ("warn", "Background job status unknown")
    w = window(15)
    rate = w["error_rate"]
    checks["errors"] = ("fail" if w["requests"] >= 20 and rate > 0.05 else "warn" if w["errors"] else "ok",
                        f"{w['errors']} server errors in the last 15 min ({rate:.1%} of {w['requests']} requests)")
    overall = "fail" if any(v[0] == "fail" for v in checks.values()) else "warn" if any(v[0] == "warn" for v in checks.values()) else "ok"
    return {"overall": overall, "uptime_s": round(time.time() - STARTED), "version": settings.APP_VERSION,
            "checks": {k: {"status": v[0], "detail": v[1]} for k, v in checks.items()}}


def watch(db) -> tuple[str, dict]:
    """Background job: e-mail the super admins about failing checks (once an hour per problem)."""
    h = health(db)
    failing = {k: v["detail"] for k, v in h["checks"].items() if v["status"] == "fail"}
    sent = []
    now = time.time()
    for k, detail in failing.items():
        if now - _last_alert.get(k, 0) < ALERT_EVERY_S:
            continue
        _last_alert[k] = now
        sent.append(k)
    if sent:
        from models.db_models import User
        from services import email_service
        admins = db.query(User).filter(User.role == "super_admin", User.is_active.is_(True)).all()
        text = "SkinFair needs attention: " + "; ".join(f"{k}: {failing[k]}" for k in sent)
        for a in admins:
            email_service.send(email_service.system_alert_email(a.email, a.full_name, {k: failing[k] for k in sent}, h))
        log.warning("monitor alert: %s", text)
    return (f"{len(failing)} failing check(s); alerted: {', '.join(sent) or 'none'}", {"failing": failing, "alerted": sent})
