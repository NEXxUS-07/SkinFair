"""Monitoring: request counters, health checks and the alert e-mail when something fails."""
from tests.test_auth import csrf, outbox
from tests.test_superadmin import super_browser


def test_monitor_page_data(client, auth):
    for _ in range(3):
        client.get("/api/history", headers=auth)
    sa = super_browser()
    m = sa.get("/api/admin/monitor", params={"minutes": 30}).json()
    assert len(m["series"]) == 30 and m["series"][-1]["requests"] >= 3
    checks = m["health"]["checks"]
    assert checks["database"]["status"] == "ok" and checks["model"]["status"] == "ok"
    assert set(checks) >= {"database", "model", "disk", "email", "backup", "jobs", "errors"}


def test_failing_check_sends_one_alert(client, monkeypatch):
    from database import SessionLocal
    from services import monitor_service
    real = monitor_service.health

    def broken(db):
        h = real(db)
        h["checks"]["model"] = {"status": "fail", "detail": "AI model not loaded"}
        return h
    monkeypatch.setattr(monitor_service, "health", broken)
    monitor_service._last_alert.clear()
    before = len(outbox("security_notice", "admin@skinfair.ai"))
    with SessionLocal() as db:
        msg, data = monitor_service.watch(db)
        assert "model" in data["alerted"]
        msg2, data2 = monitor_service.watch(db)          # same problem again within the hour: no second e-mail
        assert data2["alerted"] == []
    mails = outbox("security_notice", "admin@skinfair.ai")
    assert len(mails) == before + 1 and "attention" in mails[-1]["subject"]
