"""9.7: biopsy-confirmed accuracy, the training export, usage stats, drift and self-check reminders."""
from tests.test_auth import csrf, verified_browser
from tests.test_review_share_passkeys import _prediction


def test_biopsy_confirmed_performance_and_training_export(client, sample_image):
    c = verified_browser(client, "biopsy-doc@example.org")
    a = _prediction(c, sample_image)
    b = _prediction(c, sample_image)
    c.post(f"/api/history/{a['id']}/review", json={"status": "confirmed", "source": "histopathology"}, headers=csrf(c))
    other = "bcc" if b["predicted_class"] != "bcc" else "df"
    c.post(f"/api/history/{b['id']}/review", json={"status": "corrected", "reviewed_class": other, "source": "clinical"},
           headers=csrf(c))

    allp = c.get("/api/reviews/performance").json()
    bio = c.get("/api/reviews/performance", params={"source": "histopathology"}).json()
    assert allp["reviewed"] == 2 and allp["biopsy_confirmed"] == 1
    assert bio["reviewed"] == 1 and bio["agreement"] == 1.0 and bio["source"] == "histopathology"
    assert c.get("/api/reviews/performance", params={"source": "nonsense"}).status_code == 422

    r = c.get("/api/reviews/training-export.csv")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    lines = r.text.strip().splitlines()
    assert lines[0].startswith("analysis_id,image_file,label,model_prediction")
    assert len(lines) == 2 and a["id"] in lines[1] and ",histopathology," in lines[1]
    assert "PT-9" not in r.text   # no patient references in the export
    everything = c.get("/api/reviews/training-export.csv", params={"source": "all"}).text.strip().splitlines()
    assert len(everything) == 3


def test_usage_stats(client, auth, sample_image):
    with open(sample_image, "rb") as f:
        assert client.post("/api/predict", files={"file": ("x.jpg", f, "image/jpeg")},
                           data={"explain": "false", "force_dermoscopic": "true"}, headers=auth).status_code == 200
    r = client.get("/api/admin/usage", params={"days": 7}, headers=auth)
    assert r.status_code == 200, r.text
    d = r.json()
    assert len(d["per_day"]) >= 7 and d["totals"]["lesion"] >= 1
    assert d["totals"]["analyses"] == sum(x["lesion"] + x["skin"] for x in d["per_day"])
    assert d["people"]["total"] >= 1 and d["speed_ms"]["median"] > 0
    assert d["top_users"] and d["top_users"][0]["analyses"] >= 1
    assert client.get("/api/admin/usage", params={"days": 3}, headers=auth).status_code == 422


def test_usage_needs_admin(client):
    from tests.test_auth import browser
    assert browser().get("/api/admin/usage").status_code in (401, 403)


def test_drift_alert_when_many_photos_are_not_sure(client):
    from database import SessionLocal
    from models.db_models import Notification, Prediction, User
    from services.automation_service import run_job
    from tests.test_automation import _pred, _user

    verified_browser(client, "drift-doc@example.org")
    uid = _user("drift-doc@example.org").id
    mix = ["nv"] * 7 + ["mel", "bkl", "bcc"]
    with SessionLocal() as db:
        for i in range(300):   # a normal class mix, but the model was "not sure" about every photo
            _pred(db, uid, mix[i % len(mix)], 1, ref=f"U-{i}")
        db.flush()
        db.query(Prediction).filter(Prediction.patient_ref.like("U-%")).update(
            {"uncertainty": {"status": "uncertain", "reasons": ["out_of_distribution"]}}, synchronize_session=False)
        db.commit()
    run = run_job("drift_monitor", "manual")
    assert run.details.get("alerted") is True, run.details
    assert any("not sure" in r for r in run.details["reasons"]) and run.details["uncertain_rate"] > 0.35
    with SessionLocal() as db:
        admin = db.query(User).filter_by(email="admin@skinfair.ai").one()
        assert db.query(Notification).filter_by(user_id=admin.id, kind="model.drift").count() >= 1


def test_monthly_self_check_reminder_once(client):
    from datetime import datetime, timedelta, timezone

    from database import SessionLocal
    from models.db_models import Notification, User
    from services.automation_service import run_job

    verified_browser(client, "selfcheck-patient@example.org")
    verified_browser(client, "selfcheck-optout@example.org")
    old = datetime.now(timezone.utc) - timedelta(days=60)
    with SessionLocal() as db:
        db.query(User).filter(User.email.in_(["selfcheck-patient@example.org", "selfcheck-optout@example.org"])).update(
            {"role": "patient", "created_at": old}, synchronize_session=False)
        db.query(User).filter_by(email="selfcheck-optout@example.org").update({"notify_reminders": False})
        db.commit()
        pid = db.query(User).filter_by(email="selfcheck-patient@example.org").one().id
        oid = db.query(User).filter_by(email="selfcheck-optout@example.org").one().id

    run_job("self_check_reminders", "manual")
    run_job("self_check_reminders", "manual")   # a second run the same month reminds nobody again
    with SessionLocal() as db:
        assert db.query(Notification).filter_by(user_id=pid, kind="self_check").count() == 1
        assert db.query(Notification).filter_by(user_id=oid, kind="self_check").count() == 0


def test_skin_photos_private_to_owner_and_admins(client, auth):
    """9.7: a clinician sees only their own skin-photo analyses; an admin sees everyone's."""
    from pathlib import Path

    from tests.test_auth import browser
    assets = Path(__file__).parent / "assets"
    email, pw = "skin.patient.v97@example.org", "Skin-Patient-2026"
    client.post("/api/admin/users", headers=auth, json={"email": email, "full_name": "Skin Patient", "role": "patient", "password": pw})
    doc_email, doc_pw = "skin.doctor.v97@example.org", "Skin-Doctor-2026"
    client.post("/api/admin/users", headers=auth, json={"email": doc_email, "full_name": "Skin Doctor", "role": "clinician", "password": doc_pw})
    pat, doc = browser(), browser()
    assert pat.post("/api/auth/login", json={"email": email, "password": pw}).status_code == 200
    assert doc.post("/api/auth/login", json={"email": doc_email, "password": doc_pw}).status_code == 200
    with open(assets / "clinical_sample.jpg", "rb") as f:
        r = pat.post("/api/predict", headers={"X-CSRF-Token": pat.cookies.get("sf_csrf") or ""},
                     files={"file": ("rash.jpg", f, "image/jpeg")})
    aid = r.json()["id"]
    assert pat.get(f"/api/skin-analyses/{aid}").status_code == 200
    assert doc.get(f"/api/skin-analyses/{aid}").status_code == 404
    assert all(x["id"] != aid for x in doc.get("/api/skin-analyses").json())
    assert client.get(f"/api/skin-analyses/{aid}", headers=auth).status_code == 200
    assert any(x["id"] == aid for x in client.get("/api/skin-analyses", headers=auth).json())
    # the doctor is not told about it either; the admin is
    assert not [n for n in doc.get("/api/notifications").json()["items"] if n["ref"] == aid]
    assert [n for n in client.get("/api/notifications", headers=auth).json()["items"] if n["ref"] == aid]


def test_admin_books_a_check_up_and_the_patient_is_told(client, auth):
    from datetime import datetime, timedelta, timezone

    from tests.test_auth import browser
    pe, pp = "booked.patient.v97@example.org", "Booked-Patient-2026"
    de, dp = "booked.doctor.v97@example.org", "Booked-Doctor-2026"
    pat = client.post("/api/admin/users", headers=auth, json={"email": pe, "full_name": "Booked Patient", "role": "patient", "password": pp}).json()
    doc = client.post("/api/admin/users", headers=auth, json={"email": de, "full_name": "Booked Doctor", "role": "clinician", "password": dp}).json()
    when = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    r = client.post("/api/appointments/book", headers=auth, json={"patient_id": pat["id"], "doctor_id": doc["id"],
                                                                 "scheduled_at": when, "mode": "video", "reason": "mole check"})
    assert r.status_code == 201, r.text
    a = r.json()
    assert a["status"] == "scheduled" and a["doctor"]["name"] == "Booked Doctor" and a["location"].startswith("https://meet.jit.si/")
    b = browser()
    assert b.post("/api/auth/login", json={"email": pe, "password": pp}).status_code == 200
    assert any(n["kind"] == "appointment.scheduled" for n in b.get("/api/notifications").json()["items"])
    assert any(x["id"] == a["id"] for x in b.get("/api/appointments").json())
    # a patient cannot book; a time in the past is refused
    assert b.post("/api/appointments/book", headers={"X-CSRF-Token": b.cookies.get("sf_csrf") or ""},
                  json={"patient_id": pat["id"], "scheduled_at": when}).status_code == 403
    past = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    assert client.post("/api/appointments/book", headers=auth, json={"patient_id": pat["id"], "doctor_id": doc["id"],
                                                                    "scheduled_at": past}).status_code == 422


def test_admin_sends_an_alert(client, auth):
    from tests.test_auth import browser
    pe, pp = "alerted.patient.v97@example.org", "Alerted-Patient-2026"
    pat = client.post("/api/admin/users", headers=auth, json={"email": pe, "full_name": "Alerted Patient", "role": "patient", "password": pp}).json()
    r = client.post("/api/admin/announce", headers=auth, json={"title": "Screening day", "text": "Free mole checks on Saturday.",
                                                              "to": "people", "user_ids": [pat["id"]], "link": "/appointments"})
    assert r.status_code == 200 and r.json()["sent_to"] == 1
    b = browser()
    assert b.post("/api/auth/login", json={"email": pe, "password": pp}).status_code == 200
    got = [n for n in b.get("/api/notifications").json()["items"] if n["kind"] == "admin.message"]
    assert got and got[0]["title"] == "Screening day" and got[0]["link"] == "/appointments"
    assert client.post("/api/admin/announce", headers=auth, json={"title": "x", "text": "y"}).status_code == 422
    assert client.post("/api/admin/announce", headers=auth, json={"title": "Hello", "text": "Everyone", "to": "patients",
                                                                 "link": "//evil.example"}).json()["sent_to"] >= 1
    assert b.post("/api/admin/announce", headers={"X-CSRF-Token": b.cookies.get("sf_csrf") or ""},
                  json={"title": "Hello", "text": "Everyone"}).status_code in (401, 403)


def test_patient_messages_reach_admins_first_then_the_assigned_doctor(client, auth):
    from tests.test_auth import browser
    pe, pp = "dm.first.patient@example.org", "Dm-First-Patient-2026"
    de, dp = "dm.first.doctor@example.org", "Dm-First-Doctor-2026"
    pat = client.post("/api/admin/users", headers=auth, json={"email": pe, "full_name": "Dm Patient", "role": "patient", "password": pp}).json()
    doc = client.post("/api/admin/users", headers=auth, json={"email": de, "full_name": "Dm Doctor", "role": "clinician", "password": dp}).json()
    p, d = browser(), browser()
    assert p.post("/api/auth/login", json={"email": pe, "password": pp}).status_code == 200
    assert d.post("/api/auth/login", json={"email": de, "password": dp}).status_code == 200
    h = {"X-CSRF-Token": p.cookies.get("sf_csrf") or ""}
    assert p.post(f"/api/messages/{pat['id']}", data={"body": "Is my mole OK?"}, headers=h).status_code == 201
    # the admin hears about it and sees it; the doctor does not, yet
    assert any(t["user"]["id"] == pat["id"] for t in client.get("/api/messages/threads", headers=auth).json())
    assert not any(t["user"]["id"] == pat["id"] for t in d.get("/api/messages/threads").json())
    assert not [n for n in d.get("/api/notifications").json()["items"] if n["kind"] == "dm.message"]
    # only an admin can pass it on, and only to a doctor
    dh = {"X-CSRF-Token": d.cookies.get("sf_csrf") or ""}
    assert d.post(f"/api/messages/{pat['id']}/assign", headers=dh, json={"doctor_id": doc["id"]}).status_code == 403
    assert client.post(f"/api/messages/{pat['id']}/assign", headers=auth, json={"doctor_id": pat["id"]}).status_code == 404
    assert any(x["id"] == doc["id"] for x in client.get(f"/api/messages/{pat['id']}/doctors", headers=auth).json())
    r = client.post(f"/api/messages/{pat['id']}/assign", headers=auth, json={"doctor_id": doc["id"]})
    assert r.status_code == 200 and r.json()["assigned"]["name"] == "Dm Doctor"
    assert any(n["kind"] == "dm.assigned" for n in d.get("/api/notifications").json()["items"])
    assert any(n["kind"] == "dm.assigned" for n in p.get("/api/notifications").json()["items"])
    t = next(t for t in d.get("/api/messages/threads").json() if t["user"]["id"] == pat["id"])
    assert t["assigned"]["id"] == doc["id"]
    assert p.get(f"/api/messages/{pat['id']}").json()["assigned"]["name"] == "Dm Doctor"
    # the next message reaches the doctor too
    assert p.post(f"/api/messages/{pat['id']}", data={"body": "Thanks"}, headers=h).status_code == 201
    assert [n for n in d.get("/api/notifications").json()["items"] if n["kind"] == "dm.message"]
    # taking it back
    assert client.post(f"/api/messages/{pat['id']}/assign", headers=auth, json={"doctor_id": None}).json()["assigned"] is None


def test_maintenance_switch(client, auth):
    from tests.test_auth import browser
    anon = browser()
    assert anon.get("/api/maintenance").json()["on"] is False
    r = client.put("/api/admin/maintenance", headers=auth, json={"on": True, "scope": "phones", "message": "Back at <b>5</b>",
                                                                 "until": "2030-01-01T17:00:00Z"})
    assert r.status_code == 200, r.text
    m = anon.get("/api/maintenance").json()
    assert m["on"] and m["scope"] == "phones" and "<b>" not in m["message"] and m["title"] and m["started_at"]
    # only admins switch it
    pe, pp = "maint.patient@example.org", "Maint-Patient-2026"
    client.post("/api/admin/users", headers=auth, json={"email": pe, "full_name": "Maint Patient", "role": "patient", "password": pp})
    b = browser()
    assert b.post("/api/auth/login", json={"email": pe, "password": pp}).status_code == 200
    assert b.put("/api/admin/maintenance", headers={"X-CSRF-Token": b.cookies.get("sf_csrf") or ""}, json={"on": False}).status_code == 403
    assert client.put("/api/admin/maintenance", headers=auth, json={"on": False}).json()["on"] is False
    assert anon.get("/api/maintenance").json()["on"] is False


def test_emails_are_compact():
    """9.10: slim header, no large images, small size."""
    from services import email_service as es
    e = es.verification_email("anim@example.org", "Anim", "https://example.org/verify?t=1")
    assert "cid:sf-header@skinfair" not in e.html and "Verify" in e.html and len(e.html) < 8000
    m = es._build(e, {"from": "no-reply@example.org"})
    imgs = [p for p in m.walk() if p.get_content_type().startswith("image/")]
    # 9.12: only the small app logo in the header (under 8 KB)
    assert len(imgs) <= 1 and all(len(p.get_payload(decode=True)) < 8000 for p in imgs)


def test_deep_analysis_gives_skin_conditions_for_a_lesion(client, auth):
    """9.7.1: a dermoscopic result also says which everyday skin conditions the photo resembles, with the heat map."""
    from pathlib import Path
    img = Path(__file__).parent / "assets" / "mel_sample.jpg"
    with open(img, "rb") as f:
        r = client.post("/api/predict", files={"file": ("m.jpg", f, "image/jpeg")}, data={"force_dermoscopic": "true"}, headers=auth)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["gradcam_image_url"] and d["predicted_class"]
    assert d["skin_conditions"] and 1 <= len(d["skin_conditions"]) <= 5
    assert {"name", "probability"} <= set(d["skin_conditions"][0])
    assert abs(sum(c["probability"] for c in d["skin_conditions"])) <= 1.0001
