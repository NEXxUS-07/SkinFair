"""Second factor by e-mail code: expiry, single use, attempt limit, resend cooldown, policy, trusted devices."""
import re
from datetime import datetime, timedelta, timezone

from tests.test_auth import PW, browser, csrf, outbox, verified_browser


def last_code(email):
    msgs = [m for m in outbox("login_code", email)]
    assert msgs, "no code e-mail"
    return re.search(r"code: (\d{6})", msgs[0]["subject"]).group(1)


def enable_email_2fa(c, email):
    r = c.post("/api/auth/2fa/email/setup", json={"password": PW}, headers=csrf(c))
    assert r.status_code == 200 and r.json()["sent"] is True
    r = c.post("/api/auth/2fa/email/enable", json={"code": last_code(email)}, headers=csrf(c))
    assert r.status_code == 200 and len(r.json()["recovery_codes"]) == 10
    return r.json()["recovery_codes"]


def _age_codes(email, seconds=61):
    from database import SessionLocal
    from models.db_models import EmailOtp, User
    with SessionLocal() as db:
        uid = db.query(User).filter_by(email=email).one().id
        for o in db.query(EmailOtp).filter_by(user_id=uid).all():
            o.created_at = o.created_at - timedelta(seconds=seconds)
        db.commit()


def test_email_code_sign_in_flow(client):
    c = verified_browser(client, "mail2fa@example.org")
    enable_email_2fa(c, "mail2fa@example.org")
    assert c.get("/api/auth/me").json()["email_2fa_enabled"] is True
    _age_codes("mail2fa@example.org")

    b = browser()
    r = b.post("/api/auth/login", json={"email": "mail2fa@example.org", "password": PW}).json()
    assert r["mfa_required"] and r["email_sent"] and r["methods"][0] == "email" and "@example.org" in r["email_hint"]
    code = last_code("mail2fa@example.org")
    assert b.post("/api/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": "000000" if code != "000000" else "111111"}).status_code == 401
    ok = b.post("/api/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": code})
    assert ok.status_code == 200 and b.get("/api/auth/me").status_code == 200
    # single use
    b2 = browser()
    t2 = b2.post("/api/auth/login", json={"email": "mail2fa@example.org", "password": PW}).json()["mfa_token"]
    again = b2.post("/api/auth/2fa/verify", json={"mfa_token": t2, "code": code})
    assert again.status_code in (400, 401)


def test_resend_cooldown_and_expiry(client):
    c = verified_browser(client, "cool@example.org")
    enable_email_2fa(c, "cool@example.org")
    _age_codes("cool@example.org")
    b = browser()
    r = b.post("/api/auth/login", json={"email": "cool@example.org", "password": PW}).json()
    resend = b.post("/api/auth/2fa/email/send", json={"mfa_token": r["mfa_token"]})
    assert resend.status_code == 429 and resend.json()["error"]["code"] == "resend_wait" and "Retry-After" in resend.headers
    _age_codes("cool@example.org")
    assert b.post("/api/auth/2fa/email/send", json={"mfa_token": r["mfa_token"]}).status_code == 200
    # expire the code
    from database import SessionLocal
    from models.db_models import EmailOtp
    with SessionLocal() as db:
        for o in db.query(EmailOtp).filter(EmailOtp.used_at.is_(None)).all():
            o.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    exp = b.post("/api/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": last_code("cool@example.org")})
    assert exp.status_code == 400 and exp.json()["error"]["code"] == "code_expired"


def test_five_wrong_codes_cancel_the_code(client):
    c = verified_browser(client, "five@example.org")
    enable_email_2fa(c, "five@example.org")
    _age_codes("five@example.org")
    b = browser()
    r = b.post("/api/auth/login", json={"email": "five@example.org", "password": PW}).json()
    good = last_code("five@example.org")
    wrong = "123456" if good != "123456" else "654321"
    codes = [b.post("/api/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": wrong}).json()["error"]["code"] for _ in range(5)]
    assert codes[-1] in ("code_cancelled", "account_locked")
    from services.auth_service import now  # noqa: F401
    # even the right code no longer works: a new one must be requested
    from database import SessionLocal
    from models.db_models import User
    with SessionLocal() as db:
        u = db.query(User).filter_by(email="five@example.org").one()
        u.locked_until, u.failed_login_count = None, 0
        db.commit()
    assert b.post("/api/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": good}).status_code in (400, 401)


def test_policy_requires_2fa_and_trusted_device(client, auth):
    from database import SessionLocal
    from services.settings_service import get, set_value
    with SessionLocal() as db:
        set_value(db, "security_policy", {**get("security_policy"), "require_2fa": "all"})
    try:
        verified_browser(client, "policy@example.org")
        b = browser()
        r = b.post("/api/auth/login", json={"email": "policy@example.org", "password": PW}).json()
        assert r["mfa_required"] and r["methods"] == ["email"] and r["email_sent"]
        ok = b.post("/api/auth/2fa/verify", json={"mfa_token": r["mfa_token"], "code": last_code("policy@example.org"),
                                                  "trust_device": True})
        assert ok.status_code == 200 and "sf_trust" in b.cookies
        # trusted browser: no code next time
        assert "user" in b.post("/api/auth/login", json={"email": "policy@example.org", "password": PW}).json()
        st = b.get("/api/auth/2fa").json()
        assert st["policy_required"] is True and len(st["trusted_devices"]) == 1
        assert b.delete("/api/auth/2fa/trusted", headers=csrf(b)).status_code == 204
        _age_codes("policy@example.org")
        assert b.post("/api/auth/login", json={"email": "policy@example.org", "password": PW}).json().get("mfa_required")
        # admins-only policy does not affect clinicians
        with SessionLocal() as db:
            set_value(db, "security_policy", {**get("security_policy"), "require_2fa": "admins"})
        assert "user" in browser().post("/api/auth/login", json={"email": "policy@example.org", "password": PW}).json()
    finally:
        with SessionLocal() as db:
            set_value(db, "security_policy", {**get("security_policy"), "require_2fa": "none"})


def test_api_client_gets_code_by_email(client):
    c = verified_browser(client, "apimail@example.org")
    enable_email_2fa(c, "apimail@example.org")
    _age_codes("apimail@example.org")
    r = client.post("/api/auth/token", json={"email": "apimail@example.org", "password": PW})
    assert r.status_code == 401 and r.json()["error"]["code"] == "mfa_required"
    ok = client.post("/api/auth/token", json={"email": "apimail@example.org", "password": PW, "otp": last_code("apimail@example.org")})
    assert ok.status_code == 200


def test_code_sent_right_after_setup(client):
    """Enabling e-mail codes uses a code; signing in straight away must still e-mail a new one."""
    c = verified_browser(client, "quick@example.org")
    enable_email_2fa(c, "quick@example.org")
    r = browser().post("/api/auth/login", json={"email": "quick@example.org", "password": PW}).json()
    assert r["mfa_required"] and r["email_sent"] is True
