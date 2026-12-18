"""Doctor review + performance dashboard, secure share links, passkeys (with a software authenticator)."""
import base64
import hashlib
import json
import os
from datetime import datetime, timedelta, timezone

import cbor2
import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec

from tests.test_auth import PW, browser, csrf, verified_browser

ORIGIN = "http://localhost"


def _prediction(c, sample_image):
    with open(sample_image, "rb") as f:
        r = c.post("/api/predict", files={"file": ("x.jpg", f, "image/jpeg")},
                   data={"explain": "false", "force_dermoscopic": "true", "patient_ref": "PT-9"}, headers=csrf(c))
    assert r.status_code == 200, r.text
    return r.json()


def test_review_workflow_and_performance(client, sample_image):
    c = verified_browser(client, "reviewer@example.org")
    a = _prediction(c, sample_image)
    b = _prediction(c, sample_image)
    q = c.get("/api/reviews/queue").json()
    assert q["counts"]["pending"] >= 2 and any(i["id"] == a["id"] for i in q["items"])

    assert c.post(f"/api/history/{a['id']}/review", json={"status": "corrected"}, headers=csrf(c)).status_code == 422
    r = c.post(f"/api/history/{a['id']}/review", json={"status": "confirmed", "source": "histopathology", "note": "biopsy"},
               headers=csrf(c)).json()
    assert r["status"] == "confirmed" and r["reviewed_class"] == a["predicted_class"] and r["reviewer"]
    other = "bcc" if b["predicted_class"] != "bcc" else "df"
    c.post(f"/api/history/{b['id']}/review", json={"status": "corrected", "reviewed_class": other}, headers=csrf(c))

    perf = c.get("/api/reviews/performance").json()
    assert perf["reviewed"] == 2 and perf["agreement"] == 0.5
    assert perf["confusion"][other][b["predicted_class"]] == 1
    assert c.get(f"/api/history/{a['id']}").json()["review_status"] == "confirmed"

    # researchers cannot review
    res = verified_browser(client, "researcher-r@example.org")
    from database import SessionLocal
    from models.db_models import User
    with SessionLocal() as db:
        db.query(User).filter_by(email="researcher-r@example.org").update({"role": "researcher"})
        db.commit()
    assert res.get("/api/reviews/queue").status_code == 403


def test_share_links(client, sample_image):
    c = verified_browser(client, "sharer@example.org")
    p = _prediction(c, sample_image)
    r = c.post(f"/api/history/{p['id']}/shares", json={"expires_hours": 2, "password": "open-sesame"}, headers=csrf(c))
    assert r.status_code == 201
    link = r.json()
    assert link["url"].endswith(link["token"]) and link["password"]

    anon = browser()
    assert anon.post(f"/api/public/share/{link['token']}", json={}).status_code == 401
    assert anon.post(f"/api/public/share/{link['token']}", json={"password": "wrong"}).status_code == 401
    ok = anon.post(f"/api/public/share/{link['token']}", json={"password": "open-sesame"}).json()
    assert anon.get(p["image_url"]).status_code == 401
    assert c.get(p["image_url"]).status_code == 200
    assert "no-store" in anon.get(ok["image_url"]).headers["cache-control"]
    assert anon.get(ok["image_url"]).status_code == 200
    assert anon.get(ok["image_url"] + "x").status_code == 404
    ticket = c.post("/api/media/tickets", json={"paths": [p["image_url"]]}, headers=csrf(c)).json()
    assert anon.get(ticket[p["image_url"]]).status_code == 200
    assert ok["predicted_class"] == p["predicted_class"] and "patient_ref" not in ok and ok["shared_by"]

    # patient details only when included; expired and revoked links are gone
    t2 = c.post(f"/api/history/{p['id']}/shares", json={"expires_hours": 1, "include_patient": True}, headers=csrf(c)).json()
    assert anon.post(f"/api/public/share/{t2['token']}", json={}).json()["patient_ref"] == "PT-9"
    from database import SessionLocal
    from models.db_models import ShareLink
    with SessionLocal() as db:
        s = db.get(ShareLink, __import__("uuid").UUID(t2["id"]))
        s.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    assert anon.post(f"/api/public/share/{t2['token']}", json={}).status_code == 404
    assert c.delete(f"/api/shares/{link['id']}", headers=csrf(c)).status_code == 204
    assert anon.post(f"/api/public/share/{link['token']}", json={"password": "open-sesame"}).status_code == 404
    assert anon.get(ok["image_url"]).status_code == 404
    states = {s["id"]: s["state"] for s in c.get(f"/api/history/{p['id']}/shares").json()}
    assert states[link["id"]] == "revoked" and states[t2["id"]] == "expired"
    # someone else cannot revoke it
    other = verified_browser(client, "not-sharer@example.org")
    assert other.get(p["image_url"]).status_code == 404
    assert other.get("/api/predict/similar", params={"image":p["image_url"]}).status_code == 404
    assert other.delete(f"/api/shares/{t2['id']}", headers=csrf(other)).status_code == 404


# ------------------------------------------------------------------ passkeys
def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


class SoftAuthenticator:
    """Minimal 'none'-attestation authenticator (ES256), enough for the WebAuthn ceremonies."""

    def __init__(self):
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.cred_id = os.urandom(16)
        self.count = 0

    def _cose(self):
        n = self.key.public_key().public_numbers()
        return cbor2.dumps({1: 2, 3: -7, -1: 1, -2: n.x.to_bytes(32, "big"), -3: n.y.to_bytes(32, "big")})

    def _auth_data(self, rp_id, flags, attested=False):
        self.count += 1
        d = hashlib.sha256(rp_id.encode()).digest() + bytes([flags]) + self.count.to_bytes(4, "big")
        if attested:
            d += b"\0" * 16 + len(self.cred_id).to_bytes(2, "big") + self.cred_id + self._cose()
        return d

    def create(self, options, origin=ORIGIN):
        cd = json.dumps({"type": "webauthn.create", "challenge": options["challenge"], "origin": origin}).encode()
        att = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": self._auth_data(options["rp"]["id"], 0x45, True)})
        return {"id": b64u(self.cred_id), "rawId": b64u(self.cred_id), "type": "public-key",
                "response": {"clientDataJSON": b64u(cd), "attestationObject": b64u(att), "transports": ["internal"]}}

    def get(self, options, origin=ORIGIN):
        cd = json.dumps({"type": "webauthn.get", "challenge": options["challenge"], "origin": origin}).encode()
        ad = self._auth_data(options["rpId"], 0x05)
        sig = self.key.sign(ad + hashlib.sha256(cd).digest(), ec.ECDSA(hashes.SHA256()))
        return {"id": b64u(self.cred_id), "rawId": b64u(self.cred_id), "type": "public-key",
                "response": {"clientDataJSON": b64u(cd), "authenticatorData": b64u(ad), "signature": b64u(sig)}}


def test_passkey_register_and_sign_in(client):
    c = verified_browser(client, "passkey@example.org")
    dev = SoftAuthenticator()
    opts = c.post("/api/auth/passkeys/register/options", headers=csrf(c)).json()
    assert opts["rp"]["id"] == "localhost"
    r = c.post("/api/auth/passkeys/register/verify", json={"credential": dev.create(opts), "name": "Laptop"},
               headers=csrf(c))
    assert r.status_code == 201, r.text
    assert [k["name"] for k in c.get("/api/auth/passkeys").json()] == ["Laptop"]

    b = browser()
    opts = b.post("/api/auth/passkeys/login/options").json()
    ok = b.post("/api/auth/passkeys/login/verify", json={"credential": dev.get(opts)})
    assert ok.status_code == 200, ok.text
    assert ok.json()["user"]["email"] == "passkey@example.org" and b.get("/api/auth/me").status_code == 200

    # a replayed / forged assertion fails, and so does a wrong origin
    b2 = browser()
    opts2 = b2.post("/api/auth/passkeys/login/options").json()
    bad = dev.get(opts)  # signed over the old challenge
    assert b2.post("/api/auth/passkeys/login/verify", json={"credential": bad}).status_code == 401
    other = SoftAuthenticator()
    opts3 = b2.post("/api/auth/passkeys/login/options").json()
    assert b2.post("/api/auth/passkeys/login/verify", json={"credential": other.get(opts3)}).status_code == 401
    assert b2.post("/api/auth/passkeys/login/options", headers={"Origin": "https://evil.example"}).status_code in (400, 403)

    kid = c.get("/api/auth/passkeys").json()[0]["id"]
    assert c.delete(f"/api/auth/passkeys/{kid}", headers=csrf(c)).status_code == 204
    assert c.get("/api/auth/passkeys").json() == []
