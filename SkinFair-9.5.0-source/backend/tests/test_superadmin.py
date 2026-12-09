"""Admin console: super-admin role, user lifecycle, read-only view-as, backups, policy, feature switches."""
from tests.test_auth import PW, browser, csrf, outbox, verified_browser


def super_browser():
    b = browser()
    r = b.post("/api/auth/login", json={"email": "admin@skinfair.ai", "password": "Admin@123"})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["role"] == "super_admin"
    return b


def _login(email, password):
    b = browser()
    r = b.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return b


def test_user_lifecycle_and_admin_boundaries(client):
    sa = super_browser()
    me = sa.get("/api/auth/me").json()
    # create a regular admin with a password, and a clinician by invitation e-mail
    r = sa.post("/api/admin/users", json={"email": "ops@example.org", "full_name": "Ops Admin", "role": "admin",
                                          "password": "Opsadmin123!"}, headers=csrf(sa))
    assert r.status_code == 201, r.text
    r = sa.post("/api/admin/users", json={"email": "invite@example.org", "full_name": "Invited Doc"}, headers=csrf(sa))
    assert r.status_code == 201 and r.json()["invited"] and outbox("reset_password", "invite@example.org")

    admin = _login("ops@example.org", "Opsadmin123!")
    emails = [u["email"] for u in admin.get("/api/admin/users").json()]
    assert "admin@skinfair.ai" not in emails and "invite@example.org" in emails  # super-admins are hidden
    assert admin.patch(f"/api/admin/users/{me['id']}", json={"is_active": False}, headers=csrf(admin)).status_code == 404
    invite = next(u for u in admin.get("/api/admin/users").json() if u["email"] == "invite@example.org")
    assert admin.patch(f"/api/admin/users/{invite['id']}", json={"role": "super_admin"},
                       headers=csrf(admin)).status_code == 403
    assert admin.get("/api/admin/system").status_code == 403
    assert admin.put("/api/admin/policy", json={}, headers=csrf(admin)).status_code == 403

    # temporary password, then forced sign-out
    r = admin.post(f"/api/admin/users/{invite['id']}/reset-password", json={"mode": "temporary"}, headers=csrf(admin))
    temp = r.json()["temporary_password"]
    doc = _login("invite@example.org", temp)
    assert doc.get("/api/auth/me").status_code == 200
    assert admin.post(f"/api/admin/users/{invite['id']}/sign-out", headers=csrf(admin)).json()["sessions_revoked"] >= 1
    assert doc.post("/api/auth/refresh", headers=csrf(doc)).status_code == 401

    # delete needs the e-mail typed and a super-admin; analyses are kept
    assert sa.request("DELETE", f"/api/admin/users/{invite['id']}", json={"confirm_email": "nope"},
                      headers=csrf(sa)).status_code == 400
    assert admin.request("DELETE", f"/api/admin/users/{invite['id']}", json={"confirm_email": "invite@example.org"},
                         headers=csrf(admin)).status_code == 403
    assert sa.request("DELETE", f"/api/admin/users/{invite['id']}", json={"confirm_email": "invite@example.org"},
                      headers=csrf(sa)).status_code == 204
    actions = [a["action"] for a in sa.get("/api/admin/audit?page_size=100").json()["items"]]
    assert {"admin.user_create", "admin.user_reset_password", "admin.user_sign_out", "admin.user_delete"} <= set(actions)


def test_read_only_view_as(client):
    verified_browser(client, "viewed@example.org")
    sa = super_browser()
    uid = next(u["id"] for u in sa.get("/api/admin/users").json() if u["email"] == "viewed@example.org")
    r = sa.post(f"/api/auth/impersonate/{uid}", headers=csrf(sa))
    assert r.status_code == 200, r.text
    assert sa.get("/api/auth/me").json()["email"] == "viewed@example.org"
    f = sa.get("/api/auth/features").json()
    assert f["read_only"] is True and f["viewing_as"] == "viewed@example.org"
    blocked = sa.patch("/api/auth/me", json={"full_name": "Changed"}, headers=csrf(sa))
    assert blocked.status_code == 403 and blocked.json()["error"]["code"] == "read_only"
    back = sa.post("/api/auth/impersonation/exit", headers=csrf(sa))
    assert back.status_code == 200, back.text
    assert sa.get("/api/auth/me").json()["email"] == "admin@skinfair.ai"
    actions = [a["action"] for a in sa.get("/api/admin/audit?page_size=50").json()["items"]]
    assert "admin.impersonate_start" in actions and "admin.impersonate_end" in actions


def test_policy_features_and_signup_rules(client):
    sa = super_browser()
    r = sa.put("/api/admin/policy", json={"require_2fa": "none", "password_min_length": 12, "password_require_symbol": True,
                                          "allowed_signup_domains": ["@Clinic.example.org"], "session_timeout_minutes": 0,
                                          "breach_check": True}, headers=csrf(sa))
    assert r.status_code == 200 and r.json()["allowed_signup_domains"] == ["clinic.example.org"]
    reg = lambda e, p: client.post("/api/auth/register", json={"email": e, "full_name": "Some One", "password": p})
    assert reg("x@other.example.org", "Longpassword1!").json()["error"]["code"] == "domain_not_allowed"
    assert reg("x@clinic.example.org", "Longpassword1").json()["error"]["code"] == "weak_password"
    assert reg("x@clinic.example.org", "Longpassword1!").status_code == 201
    sa.put("/api/admin/policy", json={}, headers=csrf(sa))  # back to defaults

    # feature switches: turn the assistant off for clinicians
    feats = sa.get("/api/admin/features").json()
    assert "assistant" in feats["features"]
    sa.put("/api/admin/features", json={"assistant": ["admin", "researcher"]}, headers=csrf(sa))
    doc = verified_browser(client, "nofeature@example.org")
    assert doc.get("/api/auth/features").json()["features"]["assistant"] is False
    r = doc.post("/api/assistant/chat", json={"message": "hello"}, headers=csrf(doc))
    assert r.status_code == 403 and r.json()["error"]["code"] == "feature_disabled"
    sa.put("/api/admin/features", json={"assistant": ["admin", "clinician", "researcher"]}, headers=csrf(sa))
    assert doc.get("/api/auth/features").json()["features"]["assistant"] is True


def test_system_logs_backups_security(client):
    sa = super_browser()
    s = sa.get("/api/admin/system").json()
    assert s["version"] and s["disk"]["total"] > 0 and "runtime" in s["model"]
    assert isinstance(sa.get("/api/admin/logs?level=INFO").json(), list)
    sec = sa.get("/api/admin/security").json()
    assert {"failed_sign_ins", "locked_accounts", "sessions", "policy"} <= set(sec)

    b = sa.post("/api/admin/backups", headers=csrf(sa))
    assert b.status_code == 201 and b.json()["encrypted"] and b.json()["name"].endswith(".db.enc")
    name = b.json()["name"]
    dl = sa.get(f"/api/admin/backups/{name}")
    assert dl.status_code == 200 and not dl.content.startswith(b"SQLite format 3")  # encrypted at rest
    assert sa.get("/api/admin/backups/..%2Fskinfair_test.db").status_code == 404

    # a user created after the backup disappears when it is restored
    verified_browser(client, "after-backup@example.org")
    assert sa.post(f"/api/admin/backups/{name}/restore", json={"confirm": "no"}, headers=csrf(sa)).status_code == 400
    r = sa.post(f"/api/admin/backups/{name}/restore", json={"confirm": "RESTORE"}, headers=csrf(sa))
    assert r.status_code == 200, r.text
    assert r.json()["safety_backup"].endswith("-safety.db.enc")
    from database import SessionLocal
    from models.db_models import User
    with SessionLocal() as db:
        assert db.query(User).filter_by(email="after-backup@example.org").first() is None
    junk = sa.post("/api/admin/backups-upload/restore?confirm=RESTORE", files={"file": ("x.db", b"not a db")},
                   headers=csrf(sa))
    assert junk.status_code == 400


def test_rate_limit_dashboard(client):
    sa = super_browser()
    d = sa.get("/api/admin/rate-limits").json()
    assert d["configured"] and any(c["path"] == "/api/auth/login" for c in d["configured"])
    assert {"blocked_total", "by_path", "by_ip", "recent"} <= set(d)


def test_showcase_data_load_and_remove(client):
    from tests.test_auth import csrf
    sa = super_browser()
    r = sa.post("/api/admin/demo-data", headers=csrf(sa))
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["analyses"] >= 10 and d["patient_password"]
    assert sa.get("/api/admin/demo-data").json()["loaded"]
    assert sa.post("/api/admin/demo-data", headers=csrf(sa)).status_code == 409          # only once
    pat = _login(d["patient_email"], d["patient_password"])
    assert pat.get("/api/appointments", params={"scope": "upcoming"}).json()[0]["location"].startswith("https://meet.jit.si/")
    assert pat.get("/api/cases/inbox").json()[0]["messages"] == 2
    tl = sa.get("/api/history/timeline", params={"patient_ref": "DEMO-001"}).json()
    assert tl["analyses"] == 3
    assert sa.get("/api/reviews/fairness").json()["reviewed"] >= 5
    out = sa.delete("/api/admin/demo-data", headers=csrf(sa)).json()
    assert out["removed_analyses"] == d["analyses"] and out["removed_patient_account"]
    assert not sa.get("/api/admin/demo-data").json()["loaded"]
