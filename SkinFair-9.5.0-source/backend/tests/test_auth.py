"""Integration tests for authentication and HTTP security (cookies, CSRF, refresh rotation, e-mail flows, lockout)."""
import json
import re
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

PW = "Secret123x"


def outbox(kind=None, to=None):
    from config import settings
    p = settings.outbox_dir / "index.json"
    msgs = json.loads(p.read_text()) if p.exists() else []
    return [m for m in msgs if (kind is None or m["kind"] == kind) and (to is None or m["to"] == to)]


def token_from(kind, to):
    msgs = outbox(kind, to)
    assert msgs, f"no {kind} e-mail for {to}"
    return re.search(r"token=([\w:-]+)", msgs[0]["link"]).group(1)


def browser():
    """A fresh browser: its own cookie jar (the app is already started by the session fixture)."""
    from main import app
    return TestClient(app, base_url="http://localhost")


def csrf(c):
    return {"X-CSRF-Token": c.cookies.get("sf_csrf", "")}


def signup(client, email, name="Test User", role="clinician"):
    """Sign up; a clinician / researcher request is then approved as a super admin would (most tests need staff)."""
    r = client.post("/api/auth/register", json={"email": email, "full_name": name, "password": PW, "role": role})
    assert r.status_code == 201, r.text
    if role != "patient":
        from database import SessionLocal
        from models.db_models import User
        with SessionLocal() as db:
            u = db.query(User).filter(User.email == email.lower()).one()
            u.role, u.requested_role = u.requested_role or u.role, None
            db.commit()
    return r.json()


def verified_browser(client, email):
    signup(client, email)
    c = browser()
    r = c.post("/api/auth/verify-email", json={"token": token_from("verify_email", email)})
    assert r.status_code == 200, r.text
    return c


# ------------------------------------------------------------------ registration + verification
def test_register_requires_verification(client):
    body = signup(client, "new@example.org", "  <b>New</b>   User ")
    assert body["verification_required"] is True and "user" not in body or body["user"] is None
    r = client.post("/api/auth/login", json={"email": "new@example.org", "password": PW})
    assert r.status_code == 403 and r.json()["error"]["code"] == "email_not_verified"

    c = browser()
    r = c.post("/api/auth/verify-email", json={"token": token_from("verify_email", "new@example.org")})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["email_verified"] is True
    assert r.json()["user"]["full_name"] == "New User"  # HTML stripped, whitespace collapsed
    assert {"sf_access", "sf_refresh", "sf_csrf"} <= set(c.cookies.keys())
    assert c.get("/api/auth/me").json()["email"] == "new@example.org"


def test_register_validation(client):
    assert client.post("/api/auth/register", json={"email": "w@example.org", "full_name": "Weak",
                                                   "password": "short"}).status_code == 422
    bad = client.post("/api/auth/register", json={"email": "not-an-email", "full_name": "X Y", "password": PW})
    assert bad.status_code == 422
    err = bad.json()["error"]
    assert err["code"] == "validation_error" and err["details"][0]["field"] == "email"
    signup(client, "dup@example.org")
    assert client.post("/api/auth/register", json={"email": "DUP@example.org", "full_name": "Again",
                                                   "password": PW}).status_code == 409
    # admins cannot be self-registered
    assert client.post("/api/auth/register", json={"email": "a2@example.org", "full_name": "Admin Two",
                                                   "password": PW, "role": "admin"}).status_code == 422


def test_verification_link_is_single_use(client):
    signup(client, "once@example.org")
    tok = token_from("verify_email", "once@example.org")
    assert browser().post("/api/auth/verify-email", json={"token": tok}).status_code == 200
    r = browser().post("/api/auth/verify-email", json={"token": tok})
    assert r.status_code == 400 and r.json()["error"]["code"] == "token_used"


# ------------------------------------------------------------------ cookies, CSRF, refresh
def test_csrf_required_for_cookie_requests(client):
    c = verified_browser(client, "csrf@example.org")
    r = c.patch("/api/auth/me", json={"full_name": "No Token"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"
    r = c.patch("/api/auth/me", json={"full_name": "With Token"}, headers=csrf(c))
    assert r.status_code == 200 and r.json()["full_name"] == "With Token"


def test_foreign_origin_blocked(client):
    c = verified_browser(client, "origin@example.org")
    r = c.patch("/api/auth/me", json={"full_name": "Evil"}, headers={**csrf(c), "Origin": "https://evil.example"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "bad_origin"


def test_refresh_rotation_and_reuse_detection(client):
    c = verified_browser(client, "rotate@example.org")
    old = c.cookies.get("sf_refresh", path="/api/auth")
    r = c.post("/api/auth/refresh", headers=csrf(c))
    assert r.status_code == 200, r.text
    new = c.cookies.get("sf_refresh", path="/api/auth")
    assert new and new != old
    # replaying the old (rotated) refresh token revokes the session
    thief = browser()
    thief.cookies.set("sf_refresh", old, path="/api/auth")
    thief.cookies.set("sf_csrf", "x")
    assert thief.post("/api/auth/refresh", headers={"X-CSRF-Token": "x"}).status_code == 401
    assert c.post("/api/auth/refresh", headers=csrf(c)).status_code == 401
    assert c.get("/api/auth/me").status_code == 401  # access token's session is revoked too


def test_logout_and_sessions(client):
    c = verified_browser(client, "sessions@example.org")
    other = browser()
    assert other.post("/api/auth/login", json={"email": "sessions@example.org", "password": PW}).status_code == 200
    s = c.get("/api/auth/sessions").json()
    assert len(s) == 2 and sum(x["current"] for x in s) == 1
    sid = next(x["id"] for x in s if not x["current"])
    assert c.delete(f"/api/auth/sessions/{sid}", headers=csrf(c)).status_code == 204
    assert other.get("/api/auth/me").status_code == 401
    assert c.post("/api/auth/logout").status_code == 204
    assert c.get("/api/auth/me").status_code == 401


def test_bearer_token_flow(client):
    verified_browser(client, "api@example.org")
    r = client.post("/api/auth/token", json={"email": "api@example.org", "password": PW})
    assert r.status_code == 200
    t = r.json()
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {t['access_token']}"})
    assert me.status_code == 200
    r2 = client.post("/api/auth/refresh", json={"refresh_token": t["refresh_token"]})
    assert r2.status_code == 200 and r2.json()["refresh_token"] != t["refresh_token"]
    # bearer requests are not cookie-based, so no CSRF header is needed
    assert client.patch("/api/auth/me", json={"notify_digest": False},
                        headers={"Authorization": f"Bearer {r2.json()['access_token']}"}).json()["notify_digest"] is False


# ------------------------------------------------------------------ login alert, lockout
def test_signed_in_email_on_every_sign_in(client):
    first = verified_browser(client, "alert@example.org")
    assert first.get("/api/auth/me").json()["notify_login_alerts"] is True
    n = len(outbox("login_alert", "alert@example.org"))
    for _ in range(2):  # every sign-in, also from a known device
        assert browser().post("/api/auth/login", json={"email": "alert@example.org", "password": PW}).status_code == 200
    mails = outbox("login_alert", "alert@example.org")
    assert len(mails) == n + 2 and "successfully" in mails[-1]["subject"]
    # can be switched off in Settings -> Security
    assert first.patch("/api/auth/me", json={"notify_login_alerts": False}, headers=csrf(first)).status_code == 200
    assert browser().post("/api/auth/login", json={"email": "alert@example.org", "password": PW}).status_code == 200
    assert len(outbox("login_alert", "alert@example.org")) == n + 2


def test_reset_password_with_emailed_code(client):
    verified_browser(client, "code@example.org")
    assert client.post("/api/auth/forgot-password", json={"email": "code@example.org"}).status_code == 202
    mail = outbox("reset_password", "code@example.org")[-1]
    code = re.search(r"(\d{6}) is your", mail["subject"]).group(1)
    bad = client.post("/api/auth/reset-password", json={"email": "code@example.org", "code": "000000" if code != "000000" else "111111",
                                                        "password": "Brand-New-Pass-77"})
    assert bad.status_code == 400
    ok = client.post("/api/auth/reset-password", json={"email": "code@example.org", "code": code, "password": "Brand-New-Pass-77"})
    assert ok.status_code == 200, ok.text
    assert browser().post("/api/auth/login", json={"email": "code@example.org", "password": "Brand-New-Pass-77"}).status_code == 200
    again = client.post("/api/auth/reset-password", json={"email": "code@example.org", "code": code, "password": "Other-Pass-99x"})
    assert again.status_code == 400  # single use


def test_login_alert_has_no_dead_desktop_link():
    from datetime import datetime, timezone
    from config import settings
    from services import email_service
    old = settings.PUBLIC_URL
    try:
        settings.PUBLIC_URL = "http://127.0.0.1:37781"
        e = email_service.login_alert_email("a@example.org", "A", "Chrome on Linux", "10.0.0.2", datetime.now(timezone.utc))
        assert e.link is None and "127.0.0.1" not in e.html and "127.0.0.1" not in e.text
        r = email_service.reset_email("a@example.org", "A", "http://127.0.0.1:37781/reset-password?token=x", "123456")
        assert "123456" in r.subject and "123456" in r.html and "href" not in r.html
    finally:
        settings.PUBLIC_URL = old


def test_lockout_after_five_failures(client):
    verified_browser(client, "lock@example.org")
    codes = [client.post("/api/auth/login", json={"email": "lock@example.org", "password": "wrong1x"}).status_code
             for _ in range(5)]
    assert codes == [401, 401, 401, 401, 423]
    r = client.post("/api/auth/login", json={"email": "lock@example.org", "password": PW})
    assert r.status_code == 423 and r.json()["error"]["code"] == "account_locked" and "Retry-After" in r.headers
    assert outbox("account_locked", "lock@example.org")
    # an admin can unlock
    from database import SessionLocal
    from models.db_models import User
    with SessionLocal() as db:
        uid = db.query(User).filter_by(email="lock@example.org").one().id
    admin = client.post("/api/auth/token", json={"email": "admin@skinfair.ai", "password": "Admin@123"}).json()
    h = {"Authorization": f"Bearer {admin['access_token']}"}
    u = client.patch(f"/api/admin/users/{uid}", json={"unlock": True}, headers=h).json()
    assert u["locked"] is False
    assert client.post("/api/auth/login", json={"email": "lock@example.org", "password": PW}).status_code == 200


# ------------------------------------------------------------------ password reset
def test_password_reset_flow(client):
    c = verified_browser(client, "reset@example.org")
    unknown = client.post("/api/auth/forgot-password", json={"email": "ghost@example.org"})
    known = client.post("/api/auth/forgot-password", json={"email": "reset@example.org"})
    assert unknown.status_code == known.status_code == 202 and unknown.json() == known.json()  # no enumeration
    tok = token_from("reset_password", "reset@example.org")
    assert client.get("/api/auth/reset-password/validate", params={"token": tok}).json()["valid"] is True
    assert client.post("/api/auth/reset-password", json={"token": tok, "password": "weak"}).status_code == 422
    r = client.post("/api/auth/reset-password", json={"token": tok, "password": "BrandNew123"})
    assert r.status_code == 200, r.text
    again = client.post("/api/auth/reset-password", json={"token": tok, "password": "Another123"})
    assert again.status_code == 400 and again.json()["error"]["code"] == "token_used"
    assert c.get("/api/auth/me").status_code == 401  # other sessions were signed out
    assert client.post("/api/auth/login", json={"email": "reset@example.org", "password": PW}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "reset@example.org", "password": "BrandNew123"}).status_code == 200
    assert outbox("password_changed", "reset@example.org")


def test_reset_token_expires_after_15_minutes(client):
    verified_browser(client, "expire@example.org")
    client.post("/api/auth/forgot-password", json={"email": "expire@example.org"})
    tok = token_from("reset_password", "expire@example.org")
    from database import SessionLocal
    from models.db_models import AuthToken
    from services.auth_service import sha256
    with SessionLocal() as db:
        t = db.query(AuthToken).filter_by(token_hash=sha256(tok)).one()
        assert timedelta(minutes=14) < (t.expires_at.replace(tzinfo=timezone.utc) - datetime.now(timezone.utc)) <= timedelta(minutes=15)
        t.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    r = client.post("/api/auth/reset-password", json={"token": tok, "password": "BrandNew123"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "token_expired"


def test_new_reset_link_invalidates_previous(client):
    verified_browser(client, "twice@example.org")
    client.post("/api/auth/forgot-password", json={"email": "twice@example.org"})
    first = token_from("reset_password", "twice@example.org")
    client.post("/api/auth/forgot-password", json={"email": "twice@example.org"})
    r = client.post("/api/auth/reset-password", json={"token": first, "password": "BrandNew123"})
    assert r.status_code == 400


# ------------------------------------------------------------------ HTTP security
def test_security_headers_and_error_format(client):
    r = client.get("/api/health")
    for h in ("content-security-policy", "x-content-type-options", "x-frame-options", "referrer-policy",
              "permissions-policy", "x-request-id"):
        assert h in r.headers, h
    r = browser().get("/api/history")
    body = r.json()
    assert r.status_code == 401 and body["error"]["code"] == "not_authenticated" and body["error"]["request_id"]
    assert client.get("/api/health/ready").json()["checks"]["database"] == "ok"
    assert client.get("/health").json() == {"status": "ok"}


def test_auth_rate_limit(client):
    from limiter import limiter
    limiter.enabled = True
    limiter.reset()
    try:
        codes = [client.post("/api/auth/forgot-password", json={"email": f"rl{i}@example.org"}).status_code
                 for i in range(7)]
    finally:
        limiter.enabled = False
    assert codes[:5] == [202] * 5 and codes[-1] == 429


def test_admin_outbox(client, auth):
    r = client.get("/api/admin/outbox", headers=auth)
    assert r.status_code == 200 and r.json()["messages"]
    mid = r.json()["messages"][0]["id"]
    html = client.get(f"/api/admin/outbox/{mid}", headers=auth)
    assert html.status_code == 200 and "<html" in html.text
    assert client.get("/api/admin/outbox/..%2f..%2fetc", headers=auth).status_code == 404


def test_app_refresh_survives_a_lost_answer_and_slides(client):
    """Phone app: a refresh whose answer was lost can be retried; the sign-in is extended on every use."""
    from datetime import timedelta

    from database import SessionLocal
    from models.db_models import UserSession
    from services import auth_service
    verified_browser(client, "phone.slide@example.org")
    client = browser()   # the phone: no cookies
    t = client.post("/api/auth/token", json={"email": "phone.slide@example.org", "password": PW}).json()
    first = client.post("/api/auth/refresh", json={"refresh_token": t["refresh_token"]})
    assert first.status_code == 200
    # the phone never got `first`: it retries with the same token and still gets a working one
    again = client.post("/api/auth/refresh", json={"refresh_token": t["refresh_token"]})
    assert again.status_code == 200, again.text
    tok = again.json()["refresh_token"]
    assert client.post("/api/auth/refresh", json={"refresh_token": tok}).status_code == 200
    with SessionLocal() as db:
        s = db.query(UserSession).filter(UserSession.method != "x").order_by(UserSession.last_used_at.desc()).first()
        left = auth_service._aware(s.expires_at) - auth_service.now()
        assert left > timedelta(days=80)          # 90-day sliding sign-in for the app
    # an old token replayed after the grace time is still treated as theft
    old = again.json()["refresh_token"]
    with SessionLocal() as db:
        s = db.query(UserSession).filter(UserSession.previous_hash == auth_service.sha256(old)).first()
        s.last_used_at = auth_service.now() - timedelta(seconds=auth_service.REFRESH_GRACE_S + 5)
        db.commit()
    assert client.post("/api/auth/refresh", json={"refresh_token": old}).status_code == 401


def test_server_id_and_connect_info(client, monkeypatch):
    h = client.get("/api/health").json()
    assert len(h["server_id"]) == 16 and client.get("/api/health").json()["server_id"] == h["server_id"]
    c = verified_browser(client, "connect@example.org")
    monkeypatch.setenv("SKINFAIR_LAN", "1")
    monkeypatch.setenv("PORT", "8787")
    info = c.get("/api/connect-info").json()
    assert info["server_id"] == h["server_id"] and all(u.endswith(":8787") for u in info["urls"])
    assert browser().get("/api/connect-info").status_code == 401
