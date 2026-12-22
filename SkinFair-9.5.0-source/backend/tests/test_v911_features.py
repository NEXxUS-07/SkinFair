"""9.11: video call now, booking a free slot, skin diary, OTA bundle, review priority, e-mail avatar, analytics weeks."""
from datetime import datetime, timedelta, timezone

from tests.test_v910_features import _patient


def _me(b):
    return b.get("/api/auth/me").json()


def test_video_call_now_both_ways(client, auth):
    b, csrf = _patient(client, auth, "call.v911@example.org")
    me = _me(b)
    # staff (the admin) calls the patient
    r = client.post("/api/appointments/call", headers=auth, json={"user_id": me["id"]})
    assert r.status_code == 201, r.text
    a = r.json()
    assert a["mode"] == "video" and a["status"] == "scheduled" and a["location"].startswith("https://meet.jit.si/SkinFair-")
    assert b.get(f"/api/appointments/{a['id']}").status_code == 200          # the patient can open the consult
    # the patient calls their care team (no id): goes to a doctor or admin of the clinic
    r2 = b.post("/api/appointments/call", headers=csrf, json={})
    assert r2.status_code == 201, r2.text
    assert r2.json()["patient"]["id"] == me["id"] and r2.json()["doctor"]
    # a patient cannot call another patient by id
    other, _ = _patient(client, auth, "call2.v911@example.org")
    assert b.post("/api/appointments/call", headers=csrf, json={"user_id": _me(other)["id"]}).json()["patient"]["id"] == me["id"]


def test_book_a_free_slot(client, auth):
    made = client.post("/api/admin/users", headers=auth, json={"email": "doc.slot.v911@example.org", "full_name": "Dr. Slot",
                                                               "role": "clinician", "password": "Doc-Slot-2026!"})
    assert made.status_code in (201, 409), made.text
    b, csrf = _patient(client, auth, "slot.v911@example.org")
    docs = b.get("/api/appointments/doctors").json()
    assert docs
    s = b.get("/api/appointments/slots", params={"doctor_id": docs[0]["id"], "days": 14}).json()
    assert s["slots"], s
    first = s["slots"][0]
    assert datetime.fromisoformat(first) > datetime.now(timezone.utc)
    r = b.post("/api/appointments/book-slot", headers=csrf, json={"doctor_id": docs[0]["id"], "at": first, "mode": "video"})
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "scheduled" and r.json()["location"].startswith("https://meet.jit.si/")
    # the same slot is now taken
    again = b.post("/api/appointments/book-slot", headers=csrf, json={"doctor_id": docs[0]["id"], "at": first})
    assert again.status_code == 409
    assert first not in b.get("/api/appointments/slots", params={"doctor_id": docs[0]["id"], "days": 14}).json()["slots"]
    # a time outside the slots is refused
    odd = (datetime.now(timezone.utc) + timedelta(days=2)).replace(hour=3, minute=17).isoformat()
    assert b.post("/api/appointments/book-slot", headers=csrf, json={"doctor_id": docs[0]["id"], "at": odd}).status_code == 409


def test_skin_diary(client, auth):
    b, csrf = _patient(client, auth, "diary.v911@example.org")
    r = b.post("/api/diary", headers=csrf, json={"itch": 6, "pain": 2, "symptoms": ["itching", "redness", "nonsense"],
                                                 "treatments": "Hydrocortisone 1%", "note": "Worse at night"})
    assert r.status_code == 201, r.text
    e = r.json()
    assert e["symptoms"] == ["itching", "redness"] and e["itch"] == 6
    assert b.post("/api/diary", headers=csrf, json={"itch": 11}).status_code == 422
    assert b.post("/api/diary", headers=csrf, json={"day": (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()}).status_code == 422
    assert [x["id"] for x in b.get("/api/diary").json()] == [e["id"]]
    me = _me(b)
    assert client.get("/api/diary", headers=auth, params={"user_id": me["id"]}).json()[0]["note"] == "Worse at night"   # staff read
    other, ocsrf = _patient(client, auth, "diary2.v911@example.org")
    assert other.get("/api/diary", params={"user_id": me["id"]}).status_code == 403                                 # not another patient
    assert other.delete(f"/api/diary/{e['id']}", headers=ocsrf).status_code == 404
    assert b.delete(f"/api/diary/{e['id']}", headers=csrf).status_code == 204
    assert b.get("/api/diary").json() == []


def test_ota_bundle(client, tmp_path, monkeypatch):
    from config import settings
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>SkinFair</title>")
    (dist / "assets" / "a.js").write_text("console.log(1)")
    (dist / "build.json").write_text('{"build": "9.11.0-test1", "min_native": 91100}')
    monkeypatch.setattr(settings, "FRONTEND_DIST", dist)
    import time
    r = client.get("/api/app/web-update").json()
    assert r["build"] == "9.11.0-test1"
    for _ in range(100):                     # packed in the background first
        if not r.get("preparing"):
            break
        time.sleep(0.05)
        r = client.get("/api/app/web-update").json()
    assert r["build"] == "9.11.0-test1" and r["min_native"] == 91100 and len(r["sha256"]) == 64
    z = client.get("/api/app/web-bundle.zip")
    assert z.status_code == 200
    import hashlib, io, zipfile
    assert hashlib.sha256(z.content).hexdigest() == r["sha256"]
    assert sorted(zipfile.ZipFile(io.BytesIO(z.content)).namelist()) == ["assets/a.js", "build.json", "index.html"]


def test_review_priority_puts_cancer_risk_first():
    from types import SimpleNamespace as N
    from routers.review import priority
    mole = N(all_class_scores={"nv": 0.9, "mel": 0.05}, predicted_class="nv", uncertainty={"status": "confident"})
    unsure = N(all_class_scores={"nv": 0.5, "mel": 0.2}, predicted_class="nv", uncertainty={"status": "uncertain"})
    mel = N(all_class_scores={"mel": 0.7, "nv": 0.3}, predicted_class="mel", uncertainty=None)
    assert sorted([mole, unsure, mel], key=lambda p: -priority(p)) == [mel, unsure, mole]


def test_email_has_small_profile_photo_when_the_sender_has_one():
    import io
    from PIL import Image
    from services import email_cards, email_service as es
    buf = io.BytesIO()
    Image.new("RGB", (400, 300), (200, 120, 90)).save(buf, "JPEG")
    c = email_cards.Card("sender", "Dr. Asha Rao", "Doctor", "SF-ABC123", "Main clinic", [], buf.getvalue(), "jpeg")
    imgs = es._avatar_image(c)
    assert len(imgs) == 1 and imgs[0][0] == es.AVATAR_CID and len(imgs[0][1]) < 20000
    line = es._sender_line(c, photo=True)
    assert f"cid:{es.AVATAR_CID}" in line and "sf-av" in line
    assert "cid:" not in es._sender_line(email_cards.Card("sender", "No Photo"))     # initials, no image
    page = es._layout("t", "hi", cards=(line, ""))
    assert "@keyframes sf-pop" in page and "prefers-reduced-motion" in page


def test_analytics_has_accuracy_weeks(client, auth):
    d = client.get("/api/analytics", headers=auth, params={"days": 30}).json()
    assert "accuracy_weeks" in d and "not_sure" in d
    for w in d["accuracy_weeks"]:
        assert set(w) >= {"week", "reviewed", "agreement", "not_sure_share", "analyses"}


def test_dashboard_shows_new_model_numbers(client, auth):
    d = client.get("/api/dashboard/stats", headers=auth).json()
    assert d["model_accuracy"] > 0.85 and d["accuracy_when_sure"] > 0.92 and d["melanoma_recall"] > 0.8
