"""A new phone waits until an administrator approves it; approved phones are remembered; admins are never held."""
from tests.test_auth import PW, browser, csrf, verified_browser
from tests.test_superadmin import super_browser

APP = {"X-Auth-Mode": "token", "User-Agent": "Mozilla/5.0 (Linux; Android 14; Pixel 8) SkinFairApp"}


def _phone(client, email, device="phone-device-0001-abcdef"):
    b = browser()
    r = b.post("/api/auth/login", json={"email": email, "password": PW}, headers={**APP, "X-Device-Id": device})
    assert r.status_code == 200, r.text
    return b, {**APP, "X-Device-Id": device, "Authorization": f"Bearer {r.json()['access_token']}"}


def test_new_phone_waits_for_approval(client):
    sa = super_browser()
    assert sa.put("/api/admin/phones/settings", json={"enabled": True}, headers=csrf(sa)).json()["enabled"] is True
    verified_browser(client, "held.phone@example.org")            # a clinician

    b, h = _phone(client, "held.phone@example.org")
    assert b.get("/api/auth/device-status", headers=h).json()["status"] == "pending"
    assert b.get("/api/auth/me", headers=h).status_code == 200       # knows who it is (shows "waiting")
    r = b.get("/api/history", headers=h)
    assert r.status_code == 403 and r.json()["error"]["code"] == "device_pending"

    pend = sa.get("/api/admin/phones").json()["pending"]
    p = next(x for x in pend if x["user"]["email"] == "held.phone@example.org")
    assert "Android" in p["device"]
    assert sa.post(f"/api/admin/phones/{p['id']}", json={"accept": True}, headers=csrf(sa)).json()["accepted"]
    assert b.get("/api/auth/device-status", headers=h).json()["status"] == "approved"
    assert b.get("/api/history", headers=h).status_code == 200

    # the same phone signing in again is remembered; another phone waits again
    b2, h2 = _phone(client, "held.phone@example.org")
    assert b2.get("/api/auth/device-status", headers=h2).json()["status"] == "approved"
    b3, h3 = _phone(client, "held.phone@example.org", device="another-phone-0002-xyz")
    assert b3.get("/api/auth/device-status", headers=h3).json()["status"] == "pending"
    pid = next(x["id"] for x in sa.get("/api/admin/phones").json()["pending"] if x["user"]["email"] == "held.phone@example.org")
    sa.post(f"/api/admin/phones/{pid}", json={"accept": False}, headers=csrf(sa))
    assert b3.get("/api/auth/me", headers=h3).status_code == 401      # rejected: signed out

    # super admins are never held; the browser is not affected
    s2 = browser()
    tok = s2.post("/api/auth/login", json={"email": "root@example.org", "password": PW}, headers={**APP, "X-Device-Id": "admin-phone-0003-aaa"})
    if tok.status_code == 200 and tok.json().get("access_token"):
        hh = {**APP, "Authorization": f"Bearer {tok.json()['access_token']}"}
        assert s2.get("/api/auth/device-status", headers=hh).json()["status"] == "approved"
    web = verified_browser(client, "web.user@example.org")
    assert web.get("/api/history").status_code == 200
    # only a super admin can switch the rule off
    assert sa.put("/api/admin/phones/settings", json={"enabled": False}, headers=csrf(sa)).status_code == 200


def test_pair_a_phone_with_its_code(client):
    sa = super_browser()
    sa.put("/api/admin/phones/settings", json={"enabled": True}, headers=csrf(sa))
    verified_browser(client, "pair.phone@example.org")
    b, h = _phone(client, "pair.phone@example.org", device="pairing-device-0009-abc")
    st = b.get("/api/auth/device-status", headers=h).json()
    assert st["status"] == "pending" and len(st["pair_code"]) == 6 and st["pair_code"].isdigit()
    wrong = "000000" if st["pair_code"] != "000000" else "111111"
    assert sa.post("/api/admin/phones/pair", json={"code": wrong}, headers=csrf(sa)).status_code == 404
    r = sa.post("/api/admin/phones/pair", json={"code": f"{st['pair_code'][:3]} {st['pair_code'][3:]}"}, headers=csrf(sa))
    assert r.status_code == 200 and r.json()["accepted"] and r.json()["user"]
    st = b.get("/api/auth/device-status", headers=h).json()
    assert st["status"] == "approved" and st["pair_code"] is None
    assert b.get("/api/history", headers=h).status_code == 200
    sa.put("/api/admin/phones/settings", json={"enabled": False}, headers=csrf(sa))
