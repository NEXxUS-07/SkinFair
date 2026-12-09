"""Admin e-mail alerts (new sign-ups, lockouts, sign-ins) and the sign-in activity panel."""
from tests.test_auth import PW, browser, csrf, outbox, signup, verified_browser
from tests.test_superadmin import super_browser


def test_new_signup_alerts_the_super_admin(client):
    before = len(outbox("alert_new_user", "admin@skinfair.ai"))
    signup(client, "newbie@example.org", "New Bie")
    msgs = outbox("alert_new_user", "admin@skinfair.ai")
    assert len(msgs) == before + 1 and "newbie@example.org" in msgs[0]["subject"]


def test_alert_settings_recipients_and_sign_in_alerts(client):
    sa = super_browser()
    r = sa.put("/api/admin/alerts", json={"recipients": ["Owner@Example.org"], "new_user": True, "account_locked": True,
                                          "sign_in": True, "sign_out": True}, headers=csrf(sa))
    assert r.status_code == 200 and r.json()["recipients"] == ["owner@example.org"]
    assert sa.get("/api/admin/alerts").json()["effective_recipients"] == ["owner@example.org"]
    c = verified_browser(client, "watched@example.org")
    b = browser()
    assert b.post("/api/auth/login", json={"email": "watched@example.org", "password": PW}).status_code == 200
    b.post("/api/auth/logout", headers=csrf(b))
    assert any("watched@example.org" in m["subject"] for m in outbox("alert_sign_in", "owner@example.org"))
    assert any("watched@example.org" in m["subject"] for m in outbox("alert_sign_out", "owner@example.org"))
    assert sa.post("/api/admin/alerts/test", headers=csrf(sa)).json()["sent_to"] == ["owner@example.org"]
    sa.put("/api/admin/alerts", json={}, headers=csrf(sa))  # back to defaults (super admins, sign-ins off)


def test_lockout_alert_is_sent_once(client):
    verified_browser(client, "locky@example.org")
    before = len(outbox("alert_account_locked", "admin@skinfair.ai"))
    for _ in range(8):
        browser().post("/api/auth/login", json={"email": "locky@example.org", "password": "Wrong-pass-1"})
    assert len(outbox("alert_account_locked", "admin@skinfair.ai")) == before + 1


def test_activity_panel(client):
    verified_browser(client, "active@example.org")
    b = browser()
    b.post("/api/auth/login", json={"email": "active@example.org", "password": PW})
    b.post("/api/auth/logout", headers=csrf(b))
    browser().post("/api/auth/login", json={"email": "active@example.org", "password": "nope-nope-1"})
    sa = super_browser()
    d = sa.get("/api/admin/activity?user=active@example.org").json()
    events = [(i["event"], i["outcome"]) for i in d["items"]]
    assert ("sign_in", "success") in events and ("sign_out", "success") in events and ("sign_in", "failure") in events
    assert d["stats"]["sign_ins_today"] >= 1 and d["stats"]["online_now"] >= 1
    person = next(p for p in d["people"] if p["user"] == "active@example.org")
    assert person["last_sign_in"] and person["last_sign_out"]
    assert any(o["user"] == "admin@skinfair.ai" for o in d["online"])
    only_fail = sa.get("/api/admin/activity?user=active@example.org&outcome=failure").json()["items"]
    assert only_fail and all(i["outcome"] == "failure" for i in only_fail)


def test_activity_charts_and_csv(client):
    sa = super_browser()
    d = sa.get("/api/admin/activity?days=7").json()
    assert len(d["daily"]) == 7 and sum(x["sign_ins"] for x in d["daily"]) >= 1
    assert len(d["weekly_new_users"]) == 8 and sum(w["new_users"] for w in d["weekly_new_users"]) >= 1
    r = sa.get("/api/admin/activity/export?days=30")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    lines = r.text.strip().splitlines()
    assert lines[0].startswith("time_utc,user,event") and any("sign_in" in x for x in lines[1:])
