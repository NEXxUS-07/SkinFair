"""Every everyday skin-photo analysis is saved and the care team hears about it; an "Analyze as dermoscopic"
override is reported to the administrators."""
from pathlib import Path

ASSETS = Path(__file__).resolve().parent / "assets"


def test_skin_photo_saved_and_staff_told(client, auth, monkeypatch):
    from services import care_service
    told = []
    orig = care_service.tell
    monkeypatch.setattr(care_service, "tell", lambda db, ids, event, *a, **k: (told.append((list(ids), event)), orig(db, ids, event, *a, **k))[1])
    with open(ASSETS / "clinical_sample.jpg", "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("rash.jpg", f, "image/jpeg")})
    d = r.json()
    assert r.status_code == 200 and d["analysis_type"] == "clinical" and d["id"]
    ev = [e for ids, e in told if e.get("type") == "analysis.skin"]
    assert ev and ev[0]["link"] == f"/skin-analysis/{d['id']}"
    again = client.get(f"/api/skin-analyses/{d['id']}", headers=auth).json()
    assert again["skin_conditions"][0]["name"] == d["skin_conditions"][0]["name"] and again["location"] == d["location"]
    assert any(x["id"] == d["id"] for x in client.get("/api/skin-analyses", headers=auth).json())


def test_every_analysis_by_a_patient_reaches_the_admin_bell(client, auth):
    """A patient analyses a mole and a rash: the administrator's notifications (kept on the server) list both, with
    links to the reports, and can be marked read."""
    from tests.test_auth import browser
    email, pw = "bell.patient.v9@example.org", "Bell-Patient-2026"
    made = client.post("/api/admin/users", headers=auth, json={"email": email, "full_name": "Bell Patient", "role": "patient", "password": pw})
    assert made.status_code in (201, 409), made.text
    b = browser()
    assert b.post("/api/auth/login", json={"email": email, "password": pw}).status_code == 200
    csrf = {"X-CSRF-Token": b.cookies.get("sf_csrf") or ""}
    ids = []
    for name in ("mel_sample.jpg", "clinical_sample.jpg"):
        with open(ASSETS / name, "rb") as f:
            r = b.post("/api/predict", headers=csrf, files={"file": (name, f, "image/jpeg")})
        assert r.status_code == 200, r.text
        ids.append(r.json()["id"])
    got = client.get("/api/notifications", headers=auth).json()
    by_ref = {n["ref"]: n for n in got["items"]}
    assert by_ref[str(ids[0])]["link"] == f"/report/{ids[0]}" and by_ref[str(ids[0])]["kind"] == "analysis.lesion"
    assert by_ref[str(ids[1])]["link"] == f"/skin-analysis/{ids[1]}" and "Bell Patient" in by_ref[str(ids[1])]["title"]
    assert got["unread"] >= 2
    assert client.post("/api/notifications/read", headers=auth, json={"refs": [str(ids[0])]}).json()["marked"] == 1
    assert client.get("/api/notifications", headers=auth, params={"unread": True}).json()["unread"] == got["unread"] - 1
    # the patient does not get the staff alerts
    assert not [n for n in b.get("/api/notifications").json()["items"] if n["kind"].startswith("analysis.")]


def test_other_patients_cannot_open_it(client, auth):
    from tests.test_auth import browser
    with open(ASSETS / "clinical_sample.jpg", "rb") as f:
        d = client.post("/api/predict", headers=auth, files={"file": ("rash.jpg", f, "image/jpeg")}).json()
    email, pw = "other.patient.v8@example.org", "Other-Patient-2026"
    made = client.post("/api/admin/users", headers=auth, json={"email": email, "full_name": "Other Patient", "role": "patient", "password": pw})
    assert made.status_code in (201, 409), made.text
    b = browser()
    assert b.post("/api/auth/login", json={"email": email, "password": pw}).status_code == 200
    assert b.get(f"/api/skin-analyses/{d['id']}").status_code == 404
    assert b.get("/api/skin-analyses").json() == []


def test_dermoscopic_override_tells_admins(client, auth, monkeypatch):
    from services import care_service
    told = []
    monkeypatch.setattr(care_service, "tell", lambda db, ids, event, title, text, *a, **k: told.append((event, title, text)))
    with open(ASSETS / "clinical_sample.jpg", "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("rash.jpg", f, "image/jpeg")}, data={"force_dermoscopic": "true"})
    assert r.status_code == 200 and r.json()["predicted_class"]
    assert told and told[0][0]["type"] == "analysis.override" and "skin photo" in told[0][2]
    audit = client.get("/api/admin/audit", headers=auth, params={"action": "prediction.override"})
    assert audit.status_code == 200 and "prediction.override" in audit.text


def test_skin_photo_report_pdf(client, auth):
    with open(ASSETS / "clinical_sample.jpg", "rb") as f:
        d = client.post("/api/predict", headers=auth, files={"file": ("rash.jpg", f, "image/jpeg")}).json()
    r = client.get(f"/api/skin-analyses/{d['id']}/pdf", headers=auth)
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and r.content[:4] == b"%PDF"
    assert "SkinFair-skin-report-" in r.headers["content-disposition"]
    from pypdf import PdfReader
    import io
    pdf = PdfReader(io.BytesIO(r.content))
    assert len(pdf.pages) == 1 and d["skin_conditions"][0]["name"][:20] in pdf.pages[0].extract_text()


def test_phone_background_check_key(client, auth):
    """The phone's background check: a key that only reads unread notification titles, stopped by signing out."""
    from tests.test_auth import browser
    email, pw = "poll.admin.v9@example.org", "Poll-Admin-2026!"
    made = client.post("/api/admin/users", headers=auth, json={"email": email, "full_name": "Poll Admin", "role": "admin", "password": pw})
    assert made.status_code in (201, 409), made.text
    b = browser()
    tok = b.post("/api/auth/login", json={"email": email, "password": pw}, headers={"X-Auth-Mode": "token"}).json()
    h = {"Authorization": f"Bearer {tok['access_token']}", "X-Auth-Mode": "token"}
    key = b.post("/api/notifications/device-token", headers=h).json()["token"]
    with open(ASSETS / "clinical_sample.jpg", "rb") as f:
        assert client.post("/api/predict", headers=auth, files={"file": ("rash.jpg", f, "image/jpeg")}).status_code == 200
    got = b.get("/api/notifications/poll", headers={"Authorization": f"Bearer {key}"}).json()
    assert got["items"] and "Skin photo analysed" in got["items"][0]["title"]
    later = b.get("/api/notifications/poll", headers={"Authorization": f"Bearer {key}"}, params={"since": got["now"]}).json()
    assert later["items"] == []
    assert b.get("/api/notifications/poll", headers={"Authorization": f"Bearer {tok['access_token']}"}).status_code == 401
    assert b.get("/api/notifications", headers={"Authorization": f"Bearer {key}"}).status_code == 401
    b.post("/api/auth/logout", headers=h, json={"refresh_token": tok.get("refresh_token")})
    assert b.get("/api/notifications/poll", headers={"Authorization": f"Bearer {key}"}).status_code == 401


def test_doctor_review_reaches_the_patients_phone(client, auth):
    """A doctor's review of a patient's analysis is kept on the server, so the patient's phone (background check)
    and bell get it even when the app was closed."""
    from tests.test_auth import browser
    email, pw = "review.patient.v9@example.org", "Review-Patient-2026"
    made = client.post("/api/admin/users", headers=auth, json={"email": email, "full_name": "Review Patient", "role": "patient", "password": pw})
    assert made.status_code in (201, 409), made.text
    b = browser()
    assert b.post("/api/auth/login", json={"email": email, "password": pw}).status_code == 200
    csrf = {"X-CSRF-Token": b.cookies.get("sf_csrf") or ""}
    with open(ASSETS / "mel_sample.jpg", "rb") as f:
        pid = b.post("/api/predict", headers=csrf, files={"file": ("mole.jpg", f, "image/jpeg")}).json()["id"]
    r = client.post(f"/api/history/{pid}/review", headers=auth, json={"status": "confirmed", "source": "clinical"})
    assert r.status_code == 200, r.text
    mine = b.get("/api/notifications").json()["items"]
    rev = [n for n in mine if n["kind"] == "prediction.review"]
    assert rev and rev[0]["link"] == f"/report/{pid}" and rev[0]["title"] == "Your doctor review is ready"


def test_skin_photo_reaches_the_owners_history_at_once(client, auth, monkeypatch):
    """The person who took the photo gets a live event (their other devices refresh Patient history) and the
    analysis is in their list straight away."""
    from services import live_service
    sent = []
    orig = live_service.publish
    monkeypatch.setattr(live_service, "publish", lambda ev, *a, **k: (sent.append((ev, k)), orig(ev, *a, **k))[1])
    with open(ASSETS / "clinical_sample.jpg", "rb") as f:
        d = client.post("/api/predict", headers=auth, files={"file": ("rash.jpg", f, "image/jpeg")}).json()
    me = client.get("/api/auth/me", headers=auth).json()
    ev = [(e, k) for e, k in sent if e.get("type") == "skin.create"]
    assert ev and ev[0][0]["id"] == d["id"] and str(me["id"]) in [str(u) for u in ev[0][1]["user_ids"]]
    assert client.get("/api/skin-analyses", headers=auth, params={"limit": 12}).json()[0]["id"] == d["id"]


def test_phone_alert_stream_is_instant(client, auth):
    """The phone app's background service: one open connection that sends a new notification the moment it is saved,
    without the person counting as online."""
    import json
    import threading
    import time

    from services import live_service
    from tests.test_auth import browser
    email, pw = "stream.patient.v92@example.org", "Stream-Patient-2026!"
    made = client.post("/api/admin/users", headers=auth, json={"email": email, "full_name": "Stream Patient", "role": "patient", "password": pw})
    assert made.status_code in (201, 409), made.text
    b = browser()
    tok = b.post("/api/auth/login", json={"email": email, "password": pw}, headers={"X-Auth-Mode": "token"}).json()
    h = {"Authorization": f"Bearer {tok['access_token']}", "X-Auth-Mode": "token"}
    me = b.get("/api/auth/me", headers=h).json()["id"]
    key = b.post("/api/notifications/device-token", headers=h).json()["token"]
    assert b.get("/api/notifications/stream", headers={"Authorization": f"Bearer {tok['access_token']}"}).status_code == 401
    got, started = [], threading.Event()
    # a real server: the test client holds a streamed answer back until it ends
    import socket

    import httpx
    import uvicorn

    import main
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    srv = uvicorn.Server(uvicorn.Config(main.app, host="127.0.0.1", port=port, log_level="warning", lifespan="off"))
    threading.Thread(target=srv.run, daemon=True).start()
    for _ in range(100):
        if srv.started:
            break
        time.sleep(0.1)

    def listen():
        with httpx.stream("GET", f"http://127.0.0.1:{port}/api/notifications/stream", headers={"Authorization": f"Bearer {key}"},
                          params={"since": "2100-01-01T00:00:00Z"}, timeout=30) as r:
            assert r.status_code == 200
            for line in r.iter_lines():
                if line.startswith("data:"):
                    got.append(json.loads(line[5:]))
                    started.set()
                    if len(got) >= 2:
                        return
    t = threading.Thread(target=listen, daemon=True)
    t.start()
    assert started.wait(15), "the stream did not open"
    assert me not in live_service.online_ids()       # listening for alerts is not "online"
    t0 = time.monotonic()
    import uuid as _u
    from database import SessionLocal
    from services import care_service
    with SessionLocal() as db:
        care_service.tell(db, [_u.UUID(me)], {"type": "dm.message", "id": "x1"}, "New message from Dr. Admin",
                          "You have a new message in SkinFair.", "/messages", "Read")
    t.join(15)
    assert len(got) == 2 and got[1]["items"][0]["title"] == "New message from Dr. Admin", got
    assert time.monotonic() - t0 < 5
    srv.should_exit = True


def test_saved_notification_wakes_the_phone_stream():
    """Alerts saved without a live event (doctor review, case assigned) still reach the phone's stream at once."""
    import asyncio
    from services import live_service

    async def run():
        q = live_service.watch("u-wake")
        try:
            assert live_service.wake(["u-wake"]) == 1
            ev = await asyncio.wait_for(q.get(), timeout=2)
            assert ev["type"] == "notify"
            assert "u-wake" not in live_service.online_ids()
        finally:
            live_service.unwatch("u-wake", q)
    asyncio.run(run())
