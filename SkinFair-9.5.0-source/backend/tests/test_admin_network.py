"""Admin panel network lock."""
import netutil
from services import admin_network, settings_service


def test_rules():
    cfg = {"enabled": True, "allowed": ["192.168.1.0/24"]}
    assert admin_network.allowed("127.0.0.1", cfg) and admin_network.allowed("::1", cfg)      # this computer: always
    assert admin_network.allowed("192.168.1.40", cfg)
    assert not admin_network.allowed("203.0.113.9", cfg)
    assert admin_network.allowed("203.0.113.9", {"enabled": False, "allowed": []})
    assert admin_network.suggest("192.168.1.40") == "192.168.1.0/24" and admin_network.suggest("8.8.8.8") is None


def test_lock_blocks_outside_and_refuses_self_lockout(client, auth, monkeypatch):
    ip = {"v": "192.168.1.40"}
    monkeypatch.setattr(netutil, "real_ip", lambda request: ip["v"])
    import routers.superadmin as sa
    monkeypatch.setattr(sa, "real_ip", lambda request: ip["v"])
    # would lock me out: refused
    r = client.put("/api/admin/network", json={"enabled": True, "allowed": ["10.0.0.0/8"]}, headers=auth)
    assert r.status_code == 409
    assert client.put("/api/admin/network", json={"enabled": True, "allowed": ["nonsense"]}, headers=auth).status_code == 422
    r = client.put("/api/admin/network", json={"enabled": True, "allowed": ["192.168.1.0/24"]}, headers=auth)
    assert r.status_code == 200 and r.json()["allowed"] == ["192.168.1.0/24"]
    settings_service._cache.clear()
    assert client.get("/api/admin/network", headers=auth).status_code == 200
    ip["v"] = "203.0.113.9"                         # from outside the clinic network
    r = client.get("/api/admin/network", headers=auth)
    assert r.status_code == 403 and r.json()["error"]["code"] == "admin_network"
    assert client.get("/api/auth/me", headers=auth).status_code == 200     # the rest of the app still works
    ip["v"] = "127.0.0.1"                           # this computer can always switch it off again
    assert client.put("/api/admin/network", json={"enabled": False, "allowed": []}, headers=auth).status_code == 200
    settings_service._cache.clear()
