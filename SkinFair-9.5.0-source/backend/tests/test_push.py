"""Push notifications: service-account key handling, device registration, and sending through FCM (mocked)."""
import json

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from tests.test_auth import csrf
from tests.test_review_share_passkeys import _prediction
from tests.test_superadmin import _login, super_browser


def _service_account():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    return json.dumps({"type": "service_account", "project_id": "skinfair-test", "private_key": pem,
                       "client_email": "fcm@skinfair-test.iam.gserviceaccount.com"})


def test_push_flow(client, sample_image, monkeypatch):
    from services import push_service
    sent = []

    def fake_post(url, **kw):
        if url == push_service.TOKEN_URL:
            assert kw["data"]["assertion"].count(".") == 2          # a signed JWT
            return httpx.Response(200, json={"access_token": "ya29.test", "expires_in": 3600})
        assert url.endswith("/projects/skinfair-test/messages:send") and kw["headers"]["Authorization"] == "Bearer ya29.test"
        tok = kw["json"]["message"]["token"]
        sent.append(kw["json"]["message"])
        return httpx.Response(404, json={"error": {"status": "NOT_FOUND", "details": ["UNREGISTERED"]}}) if tok.startswith("gone") \
            else httpx.Response(200, json={"name": "projects/x/messages/1"})
    monkeypatch.setattr(push_service.httpx, "post", fake_post)

    sa = super_browser()
    assert sa.put("/api/admin/push", json={"service_account": '{"type": "user", "x": "' + "y" * 60 + '"}'}, headers=csrf(sa)).status_code == 422
    r = sa.put("/api/admin/push", json={"service_account": _service_account()}, headers=csrf(sa))
    assert r.status_code == 200 and r.json()["configured"] and r.json()["project_id"] == "skinfair-test"
    assert "private_key" not in json.dumps(sa.get("/api/admin/push").json())

    # a clinician's phone registers, then a doctor reviews the clinician's analysis -> push "review ready"
    r = sa.post("/api/admin/users", json={"email": "push.doc@example.org", "full_name": "Push Doc", "role": "clinician",
                                          "password": "Clinic-Doc-2026x"}, headers=csrf(sa))
    doc = _login("push.doc@example.org", "Clinic-Doc-2026x")
    assert doc.post("/api/auth/push/register", json={"token": "fcm-token-" + "a" * 30}, headers=csrf(doc)).json()["registered"]
    assert doc.post("/api/auth/push/register", json={"token": "gone-token-" + "b" * 30}, headers=csrf(doc)).json()["registered"]
    p = _prediction(doc, sample_image)
    sa.post(f"/api/history/{p['id']}/review", json={"status": "confirmed", "source": "clinical"}, headers=csrf(sa))
    titles = [m["notification"]["title"] for m in sent]
    assert "Your doctor review is ready" in titles
    from database import SessionLocal
    from models.db_models import PushDevice
    with SessionLocal() as db:   # the uninstalled phone's token was removed
        assert [d.token[:4] for d in db.query(PushDevice).all()] == ["fcm-"]
    assert sa.delete("/api/admin/push", headers=csrf(sa)).json()["configured"] is False
