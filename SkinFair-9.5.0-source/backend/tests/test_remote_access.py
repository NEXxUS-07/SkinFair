"""Desktop "connect from anywhere": requests through the local cloudflared carry CF-Connecting-IP."""
from tests.test_auth import PW, browser


def test_real_ip_only_trusted_from_the_local_tunnel(monkeypatch):
    from starlette.requests import Request
    from config import settings
    from netutil import real_ip, via_tunnel

    def req(peer, cf=None):
        headers = [(b"cf-connecting-ip", cf.encode())] if cf else []
        return Request({"type": "http", "client": (peer, 5000), "headers": headers, "method": "GET", "path": "/"})

    monkeypatch.setattr(settings, "REMOTE_ACCESS", False)
    assert real_ip(req("127.0.0.1", "203.0.113.9")) == "127.0.0.1"        # mode off: header ignored
    monkeypatch.setattr(settings, "REMOTE_ACCESS", True)
    assert real_ip(req("127.0.0.1", "203.0.113.9")) == "203.0.113.9"      # through cloudflared
    assert via_tunnel(req("127.0.0.1", "203.0.113.9"))
    assert real_ip(req("192.168.1.20", "203.0.113.9")) == "192.168.1.20"  # a LAN device cannot forge it
    assert real_ip(req("127.0.0.1")) == "127.0.0.1" and not via_tunnel(req("127.0.0.1"))  # the desktop window


def test_first_account_cannot_be_created_from_the_internet(client, monkeypatch):
    from fastapi.testclient import TestClient
    from config import settings
    from main import app
    monkeypatch.setattr(settings, "REMOTE_ACCESS", True)
    tunnel = TestClient(app, client=("127.0.0.1", 50000))          # cloudflared on the same computer
    body = {"email": "x@example.org", "full_name": "X Y", "password": PW}
    r = tunnel.post("/api/auth/setup", json=body, headers={"cf-connecting-ip": "203.0.113.9"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "setup_local_only"
    # the desktop window itself (loopback, no Cloudflare header) is not blocked by this rule
    r = tunnel.post("/api/auth/setup", json=body)
    assert r.json()["error"]["code"] != "setup_local_only"
