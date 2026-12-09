"""Appointments (patient asks, doctor books) and the secure chat on a case, with photos."""
import io
from datetime import datetime, timedelta, timezone

from PIL import Image

from tests.test_auth import PW, browser, csrf, token_from
from tests.test_doctor_workflow import _clinician
from tests.test_review_share_passkeys import _prediction
from tests.test_superadmin import super_browser


def _patient(client, email):
    r = client.post("/api/auth/register", json={"email": email, "full_name": "Pat Chat", "password": PW, "role": "patient"})
    assert r.status_code == 201, r.text
    b = browser()
    assert b.post("/api/auth/verify-email", json={"token": token_from("verify_email", email)}).status_code == 200
    return b


def _photo_with_gps() -> bytes:
    img = Image.new("RGB", (64, 48), (180, 120, 100))
    exif = Image.Exif()
    exif[0x8825] = {1: "N", 2: (12.0, 58.0, 0.0)}   # GPS info
    out = io.BytesIO()
    img.save(out, "JPEG", exif=exif)
    return out.getvalue()


def test_appointment_and_case_chat(client, sample_image):
    sa = super_browser()
    doc = _clinician(sa, "chat.doc@example.org")
    other = _clinician(sa, "other.doc@example.org")
    pat = _patient(client, "pat.chat@example.org")
    p = _prediction(pat, sample_image)

    # patient asks for a check-up on the result, naming the doctor
    doctors = pat.get("/api/appointments/doctors").json()
    d = next(x for x in doctors if x["name"].startswith("Chat"))
    r = pat.post("/api/appointments", json={"prediction_id": p["id"], "doctor_id": d["id"], "reason": "It grew <b>fast</b>",
                                            "preferred": "weekday mornings", "mode": "video"}, headers=csrf(pat))
    assert r.status_code == 201, r.text
    a = r.json()
    assert a["status"] == "requested" and "<b>" not in a["reason"] and a["case"]["id"] == p["id"]
    assert [x["id"] for x in doc.get("/api/appointments", params={"scope": "requests"}).json()] == [a["id"]]
    assert other.get("/api/appointments").json() == []                      # named for another doctor
    assert pat.post(f"/api/appointments/{a['id']}/schedule", json={"scheduled_at": "2030-01-01T10:00:00Z"},
                    headers=csrf(pat)).status_code == 403                   # patients cannot book themselves
    past = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    assert doc.post(f"/api/appointments/{a['id']}/schedule", json={"scheduled_at": past},
                    headers=csrf(doc)).status_code == 422
    when = (datetime.now(timezone.utc) + timedelta(hours=5)).replace(microsecond=0)
    r = doc.post(f"/api/appointments/{a['id']}/schedule", json={"scheduled_at": when.isoformat(), "duration_min": 30,
                                                                 "location": "Room 4", "note": "Bring old photos"},
                 headers=csrf(doc))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "scheduled" and r.json()["doctor"]["name"].startswith("Chat")
    assert doc.get(f"/api/history/{p['id']}").status_code == 200          # the doctor now has the case
    up = pat.get("/api/appointments", params={"scope": "upcoming"}).json()
    assert up[0]["id"] == a["id"] and up[0]["location"] == "Room 4"
    ics = pat.get(f"/api/appointments/{a['id']}/calendar.ics")
    assert ics.status_code == 200 and "BEGIN:VEVENT" in ics.text and "DTSTART:" in ics.text

    # reminders: the job sends one (within 24 h), only once
    from database import SessionLocal
    from services import care_service
    with SessionLocal() as db:
        assert care_service.send_reminders(db)[1]["reminders"] >= 1
        assert care_service.send_reminders(db)[1]["reminders"] == 0

    # secure chat: text and a photo; location data removed; outsiders cannot read
    r = pat.post(f"/api/cases/{p['id']}/messages", data={"body": "Here is a new photo"}, headers=csrf(pat))
    assert r.status_code == 201, r.text
    r = pat.post(f"/api/cases/{p['id']}/messages", files={"photo": ("x.jpg", _photo_with_gps(), "image/jpeg")},
                 headers=csrf(pat))
    assert r.status_code == 201 and r.json()["has_photo"]
    mid = r.json()["id"]
    assert pat.post(f"/api/cases/{p['id']}/messages", data={"body": "  "}, headers=csrf(pat)).status_code == 422
    assert pat.post(f"/api/cases/{p['id']}/messages", files={"photo": ("x.jpg", b"not an image", "image/jpeg")},
                    headers=csrf(pat)).status_code == 400
    assert doc.get("/api/cases/unread").json()["unread"] == 2
    box = doc.get("/api/cases/inbox").json()
    assert box[0]["case"] == p["id"] and box[0]["unread"] == 2 and box[0]["patient"] == "Pat Chat"
    thread = doc.get(f"/api/cases/{p['id']}/messages").json()
    assert [m["body"] for m in thread["messages"]][0] == "Here is a new photo"
    assert {x["name"] for x in thread["people"]} >= {"Pat Chat"}
    assert doc.get("/api/cases/unread").json()["unread"] == 0              # opening the chat marks it read
    img = doc.get(f"/api/cases/{p['id']}/messages/{mid}/photo")
    assert img.status_code == 200 and not Image.open(io.BytesIO(img.content)).getexif().get(0x8825)
    assert other.get(f"/api/cases/{p['id']}/messages").status_code == 404
    assert other.get(f"/api/cases/{p['id']}/messages/{mid}/photo").status_code == 404
    assert browser().get(f"/api/cases/{p['id']}/messages").status_code == 401
    r = doc.post(f"/api/cases/{p['id']}/messages", data={"body": "Thanks, see you then"}, headers=csrf(doc))
    assert r.status_code == 201
    assert pat.get("/api/cases/unread").json()["unread"] == 1
    assert pat.delete(f"/api/cases/{p['id']}/messages/{r.json()['id']}", headers=csrf(pat)).status_code == 404  # not mine
    assert pat.delete(f"/api/cases/{p['id']}/messages/{mid}", headers=csrf(pat)).json()["deleted"]

    # finishing and cancelling
    assert doc.post(f"/api/appointments/{a['id']}/done", headers=csrf(doc)).json()["status"] == "done"
    assert pat.post(f"/api/appointments/{a['id']}/cancel", json={}, headers=csrf(pat)).status_code == 409
    b = pat.post("/api/appointments", json={"prediction_id": p["id"]}, headers=csrf(pat)).json()
    assert other.get("/api/appointments", params={"scope": "requests"}).json()[0]["id"] == b["id"]   # open to all doctors
    assert other.post(f"/api/appointments/{b['id']}/decline", json={"note": "Fully booked"},
                      headers=csrf(other)).json()["status"] == "declined"

    # deleting the analysis removes its chat but keeps the booking history
    assert pat.delete(f"/api/history/{p['id']}", headers=csrf(pat)).status_code == 204
    assert pat.get("/api/cases/inbox").json() == []
    assert pat.get("/api/appointments").json()[0]["case"] is None


def test_video_appointment_gets_private_link(client, sample_image):
    sa = super_browser()
    doc = _clinician(sa, "video.doc@example.org")
    pat = _patient(client, "video.pat@example.org")
    a = pat.post("/api/appointments", json={"mode": "video"}, headers=csrf(pat)).json()
    when = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    r = doc.post(f"/api/appointments/{a['id']}/schedule", json={"scheduled_at": when}, headers=csrf(doc)).json()
    assert r["location"].startswith("https://meet.jit.si/SkinFair-") and len(r["location"]) > 40


def test_download_my_data(client, sample_image):
    import zipfile
    pat = _patient(client, "export.pat@example.org")
    p = _prediction(pat, sample_image)
    pat.post(f"/api/cases/{p['id']}/messages", data={"body": "hello"}, headers=csrf(pat))
    r = pat.get("/api/me/export")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    z = zipfile.ZipFile(io.BytesIO(r.content))
    names = set(z.namelist())
    assert {"profile.json", "analyses.json", "appointments.json", "messages.json", f"photos/{p['id']}.jpg"} <= names
    import json
    assert json.loads(z.read("analyses.json"))[0]["id"] == p["id"]
    assert "password" not in z.read("profile.json").decode()
    assert browser().get("/api/me/export").status_code == 401
