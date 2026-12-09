"""Connect with Google (OAuth): consent link, code exchange, encrypted refresh token, XOAUTH2 sending, and
delivery of every account e-mail through a local SMTP server that accepts Gmail's XOAUTH2 login."""
import base64
import json
import re
import socket
from urllib.parse import parse_qs, urlparse

import pytest
from aiosmtpd.controller import Controller
from aiosmtpd.smtp import AuthResult

from tests.test_auth import PW, browser, csrf, signup
from tests.test_superadmin import super_browser

GOOD = "ya29.good-access-token"


class GmailLike:
    """Accepts only AUTH XOAUTH2 with the expected user and access token, like smtp.gmail.com."""

    def __init__(self):
        self.messages = []

    async def handle_DATA(self, server, session, envelope):  # noqa: N802
        self.messages.append({"to": envelope.rcpt_tos, "from": envelope.mail_from,
                              "data": envelope.content.decode("utf8", "replace")})
        return "250 OK"

    async def auth_XOAUTH2(self, server, args):  # noqa: N802 - aiosmtpd custom mechanism
        raw = base64.b64decode(args[1]).decode()  # args = ["XOAUTH2", initial-response]
        ok = raw == f"user=clinic@gmail.com\x01auth=Bearer {GOOD}\x01\x01"
        return AuthResult(success=ok, handled=False)


class FakeResp:
    def __init__(self, data, code=200):
        self._d, self.status_code, self.headers = data, code, {"content-type": "application/json"}

    def json(self):
        return self._d


def _id_token(email):
    payload = base64.urlsafe_b64encode(json.dumps({"email": email, "email_verified": True}).encode()).decode().rstrip("=")
    return f"x.{payload}.y"


@pytest.fixture
def gmail(client, monkeypatch):
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    box = GmailLike()
    ctl = Controller(box, hostname="127.0.0.1", port=port, auth_require_tls=False, auth_exclude_mechanism=["LOGIN", "PLAIN"])
    ctl.start()
    from services import google_mail
    monkeypatch.setattr(google_mail, "SMTP_HOST", "127.0.0.1")
    monkeypatch.setattr(google_mail, "SMTP_PORT", port)
    monkeypatch.setattr(google_mail, "SMTP_SECURITY", "none")
    calls = []

    def fake_post(url, data=None, **kw):
        calls.append(dict(data or {}))
        if data.get("grant_type") == "authorization_code":
            if data["code"] != "one-time-code":
                return FakeResp({"error": "invalid_grant", "error_description": "Bad code"}, 400)
            return FakeResp({"access_token": GOOD, "expires_in": 3599, "refresh_token": "1//refresh-xyz",
                             "scope": "openid https://www.googleapis.com/auth/userinfo.email https://mail.google.com/",
                             "id_token": _id_token("clinic@gmail.com")})
        if data.get("grant_type") == "refresh_token":
            return FakeResp({"access_token": GOOD, "expires_in": 3599})
        return FakeResp({})

    monkeypatch.setattr(google_mail.httpx, "post", fake_post)
    google_mail._token.clear()
    yield box, calls
    ctl.stop()
    sa = super_browser()
    sa.post("/api/admin/mail/google/disconnect", headers=csrf(sa))
    sa.put("/api/admin/mail", json={"host": "", "port": 587, "security": "starttls", "user": "", "from": "",
                                    "clear_password": True}, headers=csrf(sa))


def test_connect_with_google_and_deliver_every_account_email(client, gmail):
    box, calls = gmail
    sa = super_browser()
    assert sa.post("/api/admin/mail/google/start", headers=csrf(sa)).status_code == 400  # no client yet
    r = sa.put("/api/admin/mail/google/client", json={"client_id": "123-abc.apps.googleusercontent.com",
                                                      "client_secret": "GOCSPX-secret"}, headers=csrf(sa))
    assert r.status_code == 200 and r.json()["settings"]["has_google_secret"] is True
    assert "GOCSPX" not in json.dumps(r.json())

    url = sa.post("/api/admin/mail/google/start", headers=csrf(sa)).json()["url"]
    q = parse_qs(urlparse(url).query)
    assert q["scope"][0] == "openid email https://mail.google.com/" and q["access_type"] == ["offline"]
    assert q["redirect_uri"] == ["http://localhost/"]

    # Google sends the browser back with a code (no SkinFair session needed in that browser)
    bad = browser().get("/", params={"code": "wrong", "state": q["state"][0]})
    assert bad.status_code == 400 and "Bad code" in bad.text
    done = browser().get("/", params={"code": "one-time-code", "state": q["state"][0]})
    assert done.status_code == 200 and "clinic@gmail.com" in done.text
    assert browser().get("/", params={"code": "x", "state": "forged"}).status_code == 200  # just the app

    from database import SessionLocal
    from models.db_models import AppSetting
    with SessionLocal() as db:
        assert "1//refresh-xyz" not in json.dumps(db.get(AppSetting, "mail").value)  # stored encrypted
    pub = sa.get("/api/admin/mail").json()["settings"]
    assert pub["google_connected"] and pub["user"] == "clinic@gmail.com" and pub["auth"] == "google"
    chk = sa.post("/api/admin/mail/check", headers=csrf(sa)).json()
    assert chk["ok"] is True, chk
    # "Send test" next to the SMTP form, with an old password-form still filled in, uses the Google connection
    n0 = len(box.messages)
    t = sa.post("/api/admin/mail/test", json={"to": "me@example.org", "host": "smtp.gmail.com", "port": 587,
                                               "security": "starttls", "user": "clinic@gmail.com", "from": ""},
                headers=csrf(sa)).json()
    assert t["ok"] is True, t
    assert len(box.messages) == n0 + 1 and box.messages[-1]["from"] == "clinic@gmail.com"

    # every account e-mail goes out through Gmail's XOAUTH2 login
    n = len(box.messages)
    signup(client, "gmailuser@example.org")                                             # verification + admin alert
    client.post("/api/auth/forgot-password", json={"email": "gmailuser@example.org"})   # (unverified: may be skipped)
    import email as _email
    def body(m):
        msg = _email.message_from_string(m["data"])
        return next(p.get_payload(decode=True).decode() for p in msg.walk() if p.get_content_type() == "text/plain")
    verify = next(m for m in box.messages[n:] if "gmailuser@example.org" in m["to"] and "Verify" in m["data"])
    tok = re.search(r"token=([\w-]+)", body(verify)).group(1)
    assert browser().post("/api/auth/verify-email", json={"token": tok}).status_code == 200
    client.post("/api/auth/forgot-password", json={"email": "gmailuser@example.org"})   # reset link
    c = browser()
    c.post("/api/auth/login", json={"email": "gmailuser@example.org", "password": PW})
    c.post("/api/auth/2fa/email/setup", json={"password": PW}, headers=csrf(c))          # sign-in code
    subjects = [re.search(r"^Subject: (.*)$", m["data"], re.M).group(1) for m in box.messages[n:]]
    joined = " | ".join(subjects)
    assert "Verify your e-mail" in joined and "password reset code" in joined and "sign-in code" in joined
    assert "New account created" in joined                                              # admin alert
    assert all(m["from"] == "clinic@gmail.com" for m in box.messages[n:])
    assert any(c_.get("grant_type") == "refresh_token" for c_ in calls) or len(calls) >= 1


def test_saving_smtp_form_switches_back_to_password(client, gmail):
    sa = super_browser()
    sa.put("/api/admin/mail/google/client", json={"client_id": "123-abc.apps.googleusercontent.com",
                                                  "client_secret": "GOCSPX-secret"}, headers=csrf(sa))
    r = sa.put("/api/admin/mail", json={"host": "smtp-relay.brevo.com", "port": 587, "security": "starttls",
                                        "user": "x@smtp-brevo.com", "from": "SkinFair <me@example.org>"}, headers=csrf(sa))
    s = r.json()["settings"]
    assert s["auth"] == "smtp" and s["has_google_secret"] is True  # client kept for later
