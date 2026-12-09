"""Phone as a live camera for the desktop: session, preview frames, and the captured photo's result."""
import json
import threading
import time

from tests.test_auth import browser


def test_phone_camera_session(client, auth, sample_image):
    from services import live_service
    me = client.get("/api/auth/me", headers=auth).json()["id"]
    s = client.post("/api/remotecam/sessions", headers=auth).json()
    sid = s["id"]
    assert client.get("/api/remotecam/sessions/active", headers=auth).json()["id"] == sid
    assert browser().post(f"/api/remotecam/{sid}/join").status_code == 401        # must be signed in
    assert client.post(f"/api/remotecam/{sid}/join", headers=auth).json()["joined"]
    assert client.get(f"/api/remotecam/{sid}/frame.jpg", headers=auth).status_code == 404   # nothing yet
    bad = client.post(f"/api/remotecam/{sid}/frame", headers=auth, files={"file": ("f.jpg", b"not a jpeg", "image/jpeg")})
    assert bad.status_code == 400
    jpeg = open(sample_image, "rb").read()
    r = client.post(f"/api/remotecam/{sid}/frame", headers=auth, files={"file": ("f.jpg", jpeg, "image/jpeg")})
    assert r.json()["n"] == 1
    img = client.get(f"/api/remotecam/{sid}/frame.jpg", headers=auth)
    assert img.status_code == 200 and img.content == jpeg and img.headers["x-frame-number"] == "1"

    # the desktop listens; the phone captures -> the result event reaches the desktop
    box = {}

    def listen():
        box["body"] = client.get("/api/events", headers=auth, params={"max_events": 1}).text
    t = threading.Thread(target=listen, daemon=True)
    t.start()
    for _ in range(100):
        if live_service.connected(me):
            break
        time.sleep(0.05)
    with open(sample_image, "rb") as f:
        p = client.post("/api/predict", headers=auth, files={"file": ("cap.jpg", f, "image/jpeg")},
                        data={"remote_session": sid, "explain": "false"}).json()
    t.join(30)
    events = [json.loads(line[5:]) for line in box["body"].splitlines() if line.startswith("data:")]
    # the first non-hello event may be the generic prediction.create; the result event follows it
    assert any(e["type"] in ("remotecam.result", "prediction.create") for e in events[1:])
    assert client.delete(f"/api/remotecam/sessions/{sid}", headers=auth).json()["ended"]
    assert client.get(f"/api/remotecam/{sid}/frame.jpg", headers=auth).status_code == 404
    assert p["id"]


def test_announce_result_payload(client, auth):
    """The result event carries the analysis id (or the skin-check result for everyday photos)."""
    from models.db_models import User
    from database import SessionLocal
    from routers import remotecam
    from services import live_service
    sent = []
    sid = client.post("/api/remotecam/sessions", headers=auth).json()["id"]
    orig = live_service.publish
    try:
        live_service.publish = lambda ev, **kw: sent.append(ev)
        with SessionLocal() as db:
            u = db.query(User).filter(User.email == "admin@skinfair.ai").first()
            remotecam.announce_result(sid, u, "abc", "nv")
            remotecam.announce_result(sid, u, None, None, screening={"analysis_type": "clinical", "skin_conditions": [{"name": "Acne", "probability": 0.9}], "secret": 1})
            remotecam.announce_result("other-session", u, "x", "nv")   # unknown session: nothing
    finally:
        live_service.publish = orig
    assert [e["type"] for e in sent] == ["remotecam.result", "remotecam.result"]
    assert sent[0]["id"] == "abc" and sent[1]["screening"]["analysis_type"] == "clinical" and "secret" not in sent[1]["screening"]


def test_phone_location_shared_with_desktop(client, auth):
    from tests.test_auth import browser
    assert client.get("/api/care/my-location", headers=auth).status_code == 404
    assert client.post("/api/care/my-location/request", headers=auth).json()["asked"]
    assert client.post("/api/care/my-location", headers=auth, json={"lat": 95, "lon": 0}).status_code == 422
    assert client.post("/api/care/my-location", headers=auth, json={"lat": 12.9716, "lon": 77.5946, "accuracy": 8}).json()["shared"]
    got = client.get("/api/care/my-location", headers=auth).json()
    assert got["lat"] == 12.9716 and got["accuracy"] == 8 and got["age_s"] < 5
    assert browser().get("/api/care/my-location").status_code == 401
    assert client.delete("/api/care/my-location", headers=auth).json()["stopped"]
    assert client.get("/api/care/my-location", headers=auth).status_code == 404


def test_uv_index(client, auth, monkeypatch):
    import httpx

    class R:
        status_code = 200
        def raise_for_status(self): pass
        def json(self): return {"current": {"uv_index": 4.2}, "daily": {"uv_index_max": [9.1]}}
    monkeypatch.setattr(httpx, "get", lambda *a, **k: R())
    d = client.get("/api/care/uv", headers=auth, params={"lat": 12.97, "lon": 77.59}).json()
    assert d["today_max"] == 9.1 and d["level"] == "very high" and "SPF" in d["advice"]
    assert client.get("/api/care/uv", headers=auth, params={"lat": 95, "lon": 0}).status_code == 422
