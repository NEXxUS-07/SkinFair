"""Two-factor authentication (TOTP) and the audit log."""
import time

from services import twofactor_service as tf
from tests.test_auth import PW, browser, csrf, outbox, verified_browser


def test_totp_matches_rfc6238_vector():
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # base32 of "12345678901234567890"
    assert tf.current_code(secret, at=59) == "287082"
    assert tf.current_code(secret, at=1111111109) == "081804"
    assert tf.verify_code(secret, "287082", None, at=59) == 1
    assert tf.verify_code(secret, "287082", 1, at=59) is None       # same step cannot be replayed
    assert tf.verify_code(secret, "123456", None, at=59) is None


def test_secret_encrypted_and_recovery_codes_hashed():
    s = tf.new_secret()
    enc = tf.encrypt(s)
    assert s not in enc and tf.decrypt(enc) == s
    codes, hashes = tf.new_recovery_codes()
    assert len(codes) == 10 and all(c not in hashes for c in codes)
    left = tf.use_recovery_code(hashes, codes[0].upper())
    assert len(left) == 9 and tf.use_recovery_code(left, codes[0]) is None


def _enable(client, c):
    r = c.post("/api/auth/2fa/setup", json={"password": "wrong"}, headers=csrf(c))
    assert r.status_code == 400
    r = c.post("/api/auth/2fa/setup", json={"password": PW}, headers=csrf(c))
    assert r.status_code == 200 and r.json()["qr_svg"].startswith("<svg") and r.json()["otpauth_uri"].startswith("otpauth://totp/")
    secret = r.json()["secret"].replace(" ", "")
    assert c.post("/api/auth/2fa/enable", json={"code": "000000"}, headers=csrf(c)).status_code == 400
    r = c.post("/api/auth/2fa/enable", json={"code": tf.current_code(secret)}, headers=csrf(c))
    assert r.status_code == 200 and len(r.json()["recovery_codes"]) == 10
    return secret, r.json()["recovery_codes"]


def test_two_factor_login_flow(client):
    c = verified_browser(client, "mfa@example.org")
    secret, codes = _enable(client, c)
    assert c.get("/api/auth/me").json()["totp_enabled"] is True
    assert outbox("security_notice", "mfa@example.org")

    b = browser()
    r = b.post("/api/auth/login", json={"email": "mfa@example.org", "password": PW})
    assert r.status_code == 200 and r.json()["mfa_required"] is True and "sf_access" not in b.cookies
    token = r.json()["mfa_token"]
    bad = b.post("/api/auth/2fa/verify", json={"mfa_token": token, "code": "000000"})
    assert bad.status_code == 401 and bad.json()["error"]["code"] == "invalid_2fa_code"
    # the code used to enable is already spent (replay protection); wait for a fresh step if needed
    code = tf.current_code(secret)
    r = b.post("/api/auth/2fa/verify", json={"mfa_token": token, "code": code})
    if r.status_code != 200:
        time.sleep(31 - time.time() % 30)
        r = b.post("/api/auth/2fa/verify", json={"mfa_token": token, "code": tf.current_code(secret)})
    assert r.status_code == 200 and b.get("/api/auth/me").status_code == 200

    # recovery code works once
    b2 = browser()
    t2 = b2.post("/api/auth/login", json={"email": "mfa@example.org", "password": PW}).json()["mfa_token"]
    assert b2.post("/api/auth/2fa/verify", json={"mfa_token": t2, "recovery_code": codes[0]}).status_code == 200
    t3 = browser().post("/api/auth/login", json={"email": "mfa@example.org", "password": PW}).json()["mfa_token"]
    assert browser().post("/api/auth/2fa/verify", json={"mfa_token": t3, "recovery_code": codes[0]}).status_code == 401

    # API clients must send otp; garbage tokens are rejected
    assert client.post("/api/auth/token", json={"email": "mfa@example.org", "password": PW}).json()["error"]["code"] == "mfa_required"
    assert browser().post("/api/auth/2fa/verify", json={"mfa_token": "x.y.z", "code": "123456"}).json()["error"]["code"] == "mfa_expired"

    # disable needs password + a valid code (recovery code accepted)
    assert c.post("/api/auth/2fa/disable", json={"password": PW, "code": "000000"}, headers=csrf(c)).status_code == 401
    assert c.post("/api/auth/2fa/disable", json={"password": PW, "code": codes[1]}, headers=csrf(c)).status_code == 200
    assert browser().post("/api/auth/login", json={"email": "mfa@example.org", "password": PW}).json().get("user")


def test_wrong_2fa_codes_lock_the_account(client):
    c = verified_browser(client, "mfalock@example.org")
    _enable(client, c)
    b = browser()
    token = b.post("/api/auth/login", json={"email": "mfalock@example.org", "password": PW}).json()["mfa_token"]
    codes = [b.post("/api/auth/2fa/verify", json={"mfa_token": token, "code": "000000"}).status_code for _ in range(5)]
    assert codes[-1] == 423


def test_admin_can_reset_2fa(client, auth):
    c = verified_browser(client, "lostphone@example.org")
    _enable(client, c)
    uid = c.get("/api/auth/me").json()["id"]
    r = client.patch(f"/api/admin/users/{uid}", json={"reset_2fa": True}, headers=auth)
    assert r.status_code == 200 and r.json()["totp_enabled"] is False
    assert browser().post("/api/auth/login", json={"email": "lostphone@example.org", "password": PW}).json().get("user")


def test_audit_log_records_patient_access(client, auth, sample_image):
    with open(sample_image, "rb") as f:
        pid = client.post("/api/predict", headers=auth, files={"file": ("l.jpg", f, "image/jpeg")},
                          data={"patient_ref": "AUD-1", "explain": "false"}).json()["id"]
    client.get(f"/api/history/{pid}", headers=auth)
    client.get("/api/history/timeline", headers=auth, params={"patient_ref": "AUD-1"})
    client.get("/api/history/export", headers=auth)
    client.delete(f"/api/history/{pid}", headers=auth)
    client.post("/api/auth/login", json={"email": "nobody@example.org", "password": "nope"})
    items = client.get("/api/admin/audit", headers=auth, params={"patient_ref": "AUD-1", "page_size": 50}).json()["items"]
    actions = {i["action"] for i in items}
    assert {"prediction.create", "prediction.view", "patient.view", "prediction.delete"} <= actions
    assert all(i["actor_email"] == "admin@skinfair.ai" and i["request_id"] for i in items)
    failed = client.get("/api/admin/audit", headers=auth, params={"action": "auth.login", "outcome": "failure"}).json()
    assert any(i["actor_email"] == "nobody@example.org" for i in failed["items"])
    assert client.get("/api/admin/audit", headers=auth, params={"action": "data.export"}).json()["total"] >= 1
    csv = client.get("/api/admin/audit/export", headers=auth)
    assert csv.status_code == 200 and "prediction.view" in csv.text
    # only admins can read the audit log; users see their own security activity
    u = verified_browser(client, "plainaudit@example.org")
    assert u.get("/api/admin/audit").status_code == 403
    mine = u.get("/api/auth/activity").json()
    assert mine and all(a["action"].startswith("auth.") for a in mine)
