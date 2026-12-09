"""Android app support: token sign-in (X-Auth-Mode: token), cross-origin calls from the app, phones-on-Wi-Fi guard."""
from fastapi.testclient import TestClient

from tests.test_auth import PW, browser, verified_browser

APP = {"Origin": "http://localhost", "X-Auth-Mode": "token"}


def test_token_mode_sign_in_refresh_logout(client):
    verified_browser(client, "phone@example.org")
    app = TestClient(client.app, base_url="http://192.168.1.20:8787")  # a phone talking to the PC
    r = app.post("/api/auth/login", json={"email": "phone@example.org", "password": PW}, headers=APP)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["access_token"] and d["refresh_token"] and r.headers["access-control-allow-origin"] == "http://localhost"
    bearer = {**APP, "Authorization": f"Bearer {d['access_token']}"}
    app.cookies.clear()  # the app does not rely on cookies
    assert app.get("/api/auth/me", headers=bearer).json()["email"] == "phone@example.org"
    # a write with a bearer token needs no CSRF token
    assert app.patch("/api/auth/me", json={"full_name": "Phone User"}, headers=bearer).status_code == 200
    ref = app.post("/api/auth/refresh", json={"refresh_token": d["refresh_token"]}, headers=APP).json()
    assert ref["access_token"] and ref["refresh_token"] != d["refresh_token"]
    assert app.post("/api/auth/logout", json={"refresh_token": ref["refresh_token"]}, headers=APP).status_code == 204
    assert app.post("/api/auth/refresh", json={"refresh_token": ref["refresh_token"]}, headers=APP).status_code == 401
    # browsers (no header) still get cookies only
    b = browser().post("/api/auth/login", json={"email": "phone@example.org", "password": PW}).json()
    assert b.get("access_token") is None


def test_preflight_from_the_app(client):
    r = client.options("/api/auth/login", headers={"Origin": "http://localhost", "Access-Control-Request-Method": "POST",
                                                   "Access-Control-Request-Headers": "content-type,x-auth-mode,authorization,x-device-id"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == "http://localhost"
    evil = client.options("/api/auth/login", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in evil.headers


def test_lan_only_guard(client, monkeypatch):
    from config import settings
    monkeypatch.setattr(settings, "LAN_ONLY", True)
    outside = TestClient(client.app, base_url="http://localhost", client=("8.8.8.8", 5000))
    assert outside.get("/api/health").status_code == 403
    home = TestClient(client.app, base_url="http://localhost", client=("192.168.1.30", 5000))
    assert home.get("/api/health").status_code == 200


def test_pictures_can_be_shown_by_the_app(client, auth):
    r = client.get("/api/conditions/psoriasis/images", headers=auth).json()["images"][0]["url"]
    assert client.get(r).headers["cross-origin-resource-policy"] == "cross-origin"
    assert client.get("/api/health").headers["cross-origin-resource-policy"] == "same-origin"
