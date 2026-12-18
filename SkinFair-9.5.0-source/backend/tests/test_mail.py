"""Real e-mail delivery: admin mail settings (encrypted password), test send, friendly errors, e-mail log, retries."""
import re
import json
import socket

import pytest
from aiosmtpd.controller import Controller
from aiosmtpd.smtp import AuthResult, LoginPassword

from tests.test_auth import PW, browser


class Inbox:
    def __init__(self):
        self.messages = []

    async def handle_DATA(self, server, session, envelope):  # noqa: N802 - aiosmtpd hook name
        self.messages.append({"to": envelope.rcpt_tos, "data": envelope.content.decode("utf8", "replace")})
        return "250 OK"


def _auth(server, session, envelope, mechanism, auth_data):
    ok = isinstance(auth_data, LoginPassword) and auth_data.login == b"mailer" and auth_data.password == b"app-pass-123"
    return AuthResult(success=ok)


def _free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


@pytest.fixture
def smtp(client, auth):
    inbox = Inbox()
    port = _free_port()
    holder = {"ctl": Controller(inbox, hostname="127.0.0.1", port=port, authenticator=_auth, auth_require_tls=False)}
    holder["ctl"].start()
    cfg = {"host": "127.0.0.1", "port": port, "security": "none", "user": "mailer", "password": "app-pass-123",
           "from": "SkinFair <no-reply@example.org>"}
    yield inbox, cfg, holder
    try:
        holder["ctl"].stop()
    except Exception:  # noqa: BLE001
        pass
    client.put("/api/admin/mail", headers=auth, json={"host": "", "port": 587, "security": "starttls", "user": "",
                                                      "from": "", "clear_password": True})


def test_mail_settings_encrypted_and_test_send(client, auth, smtp):
    inbox, cfg, _ = smtp
    r = client.put("/api/admin/mail", headers=auth, json=cfg)
    assert r.status_code == 200 and r.json()["configured"] is True
    pub = client.get("/api/admin/mail", headers=auth).json()
    assert pub["settings"]["has_password"] is True and "password" not in json.dumps(pub["settings"]).replace("has_password", "")
    assert "gmail" in pub["presets"]
    from database import SessionLocal
    from models.db_models import AppSetting
    with SessionLocal() as db:
        assert "app-pass-123" not in json.dumps(db.get(AppSetting, "mail").value)  # stored encrypted
    # saving again without a password keeps the stored one
    client.put("/api/admin/mail", headers=auth, json={**cfg, "password": None})
    r = client.post("/api/admin/mail/test", headers=auth, json={**cfg, "password": None, "to": "boss@example.org"})
    assert r.json()["ok"] is True and inbox.messages and inbox.messages[-1]["to"] == ["boss@example.org"]


def test_friendly_errors(client, auth, smtp):
    _, cfg, _ = smtp
    bad = client.post("/api/admin/mail/test", headers=auth, json={**cfg, "password": "wrong", "to": "a@example.org"}).json()
    assert bad["ok"] is False and "Wrong user name or password" in bad["message"]
    closed = client.post("/api/admin/mail/test", headers=auth, json={**cfg, "port": _free_port(), "to": "a@example.org"}).json()
    assert closed["ok"] is False and "Cannot connect" in closed["message"]


def test_account_mail_goes_to_the_real_address_and_failures_retry(client, auth, smtp):
    inbox, cfg, holder = smtp
    client.put("/api/admin/mail", headers=auth, json=cfg)
    r = client.post("/api/auth/register", json={"email": "real@example.org", "full_name": "Real User", "password": PW})
    assert r.status_code == 201
    mail = [m for m in inbox.messages if m["to"] == ["real@example.org"]]
    assert mail and "verify-email?token=" in mail[0]["data"]
    log = client.get("/api/admin/email-log", headers=auth, params={"status": "sent"}).json()
    assert any(i["to"] == "real@example.org" and i["kind"] == "verify_email" for i in log["items"])

    # server down -> queued for retry with the body kept; server back -> retry job delivers and clears it
    holder["ctl"].stop()
    client.post("/api/auth/forgot-password", json={"email": "real@example.org"})
    q = client.get("/api/admin/email-log", headers=auth, params={"status": "retrying"}).json()["items"]
    item = next(i for i in q if i["to"] == "real@example.org")
    assert item["next_retry_at"] and "Cannot connect" in item["last_error"]
    holder["ctl"] = Controller(inbox, hostname="127.0.0.1", port=cfg["port"], authenticator=_auth, auth_require_tls=False)
    holder["ctl"].start()
    from datetime import datetime, timedelta, timezone

    from database import SessionLocal
    from models.db_models import EmailLog
    with SessionLocal() as db:
        db.get(EmailLog, __import__("uuid").UUID(item["id"])).next_retry_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    r = client.post("/api/automations/email_retry/run", headers=auth).json()
    assert r["status"] == "ok" and "re-sent 1" in r["summary"]
    with SessionLocal() as db:
        row = db.get(EmailLog, __import__("uuid").UUID(item["id"]))
        assert row.status == "sent" and row.payload is None
    assert any(re.search(r"\d{6} is your .* password reset code", m["data"]) for m in inbox.messages if m["to"] == ["real@example.org"])


def test_verification_auto_mode(client, auth, smtp, monkeypatch):
    from config import settings
    from services.auth_service import verification_required
    monkeypatch.setattr(settings, "EMAIL_VERIFICATION_MODE", "auto")
    client.put("/api/admin/mail", headers=auth, json={"host": "", "clear_password": True})
    assert verification_required() is False
    _, cfg, _ = smtp
    client.put("/api/admin/mail", headers=auth, json=cfg)
    assert verification_required() is True
    assert browser().get("/api/auth/providers").json()["email_delivery"] == "smtp"


def test_common_setup_mistakes_are_corrected():
    from services.email_service import normalize
    g = normalize({"host": "smtp.gmail.com", "port": 587, "security": "ssl", "user": "me@gmail.com",
                   "from": "SkinFair <no-reply@skinfair.local>"})
    assert g["security"] == "starttls" and g["from"] == "SkinFair <me@gmail.com>"
    assert normalize({"host": "smtp.resend.com", "port": 465, "security": "starttls"})["security"] == "ssl"
    keep = normalize({"host": "smtp-relay.brevo.com", "port": 587, "security": "starttls", "user": "x@brevo",
                      "from": "Clinic <hello@clinic.example>"})
    assert keep["from"] == "Clinic <hello@clinic.example>"  # a real sender address is left alone


def test_wrong_security_mode_falls_back(monkeypatch):
    import ssl

    from services import email_service
    tried = []

    class Fake:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def send_message(self, m):
            tried.append("sent")

    def fake_open(cfg):
        tried.append(cfg["security"])
        if cfg["security"] == "ssl":
            raise ssl.SSLError("wrong version number")
        return Fake()

    monkeypatch.setattr(email_service, "_open", fake_open)
    email_service._smtp_send(email_service._build(email_service.Email("a@example.org", "s", "<p>h</p>", "t"), {}),
                             {"host": "h", "port": 2525, "security": "ssl"})
    assert tried == ["ssl", "starttls", "sent"]


def test_saving_checks_the_connection(client, auth, smtp):
    inbox, cfg, _ = smtp
    ok = client.put("/api/admin/mail", headers=auth, json=cfg).json()
    assert ok["check"]["ok"] is True
    bad = client.put("/api/admin/mail", headers=auth, json={**cfg, "password": "wrong"}).json()
    assert bad["check"]["ok"] is False and "Wrong user name or password" in bad["check"]["message"]
    fixed = client.put("/api/admin/mail", headers=auth, json={**cfg, "port": 587, "security": "ssl",
                                                               "host": "127.0.0.1"}).json()
    assert fixed["settings"]["security"] == "starttls" and fixed["corrected"]


def test_tls_context_finds_certificates_without_system_openssl_paths(monkeypatch):
    """The desktop app's OpenSSL looks in /usr/lib/ssl, which Arch and Fedora do not have: the context must still
    hold trusted root certificates (certifi and the distribution's own CA files)."""
    from services import email_service
    import ssl
    # Count added roots because some hosts inject a CA even into a fresh context.
    fresh = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    before = fresh.cert_store_stats()["x509_ca"]
    monkeypatch.setattr(email_service, "_CA_FILES", ())
    monkeypatch.setattr(email_service.ssl, "create_default_context", lambda: fresh)
    ctx = email_service.tls_context()
    assert ctx.cert_store_stats()["x509_ca"] > before + 50
    assert ctx.check_hostname and ctx.verify_mode == ssl.CERT_REQUIRED
