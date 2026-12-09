"""6.0: sign-in from a new country alert with "This wasn't me"."""
from tests.test_auth import PW, browser, csrf, verified_browser


def test_new_country_alert_and_not_me(client, monkeypatch):
    from services import geo_alert
    where = {"c": "India"}
    monkeypatch.setattr(geo_alert, "country_of", lambda ip: where["c"])
    sent = []
    from services import email_service
    real = email_service.send
    monkeypatch.setattr(email_service, "send", lambda e: (sent.append(e), real(e)))
    email = "geo.user@example.org"
    verified_browser(client, email)
    results = []
    orig = geo_alert.check
    monkeypatch.setattr(geo_alert, "check", lambda *a: results.append(orig(*a)) or results[-1])
    for c in ("India", "India", "Brazil"):
        where["c"] = c
        b = browser()
        assert b.post("/api/auth/login", json={"email": email, "password": PW}).status_code == 200
    assert [r and r["alert"] for r in results] == [False, False, True]          # known country quiet, new one alerts
    alert = [e for e in sent if e.kind == "new_country"]
    assert alert and "Brazil" in alert[-1].subject + alert[-1].text
    token = alert[-1].link.split("t=")[1]
    pub = browser()
    r = pub.post("/api/auth/not-me", json={"token": token}, headers=csrf(pub))
    assert r.status_code == 200 and r.json()["signed_out"] >= 3 and r.json()["reset_sent"]
    assert b.get("/api/auth/me").status_code == 401                              # signed out everywhere
    assert pub.post("/api/auth/not-me", json={"token": "nonsense"}, headers=csrf(pub)).status_code == 400


def test_data_retention(client, sample_image):
    from datetime import timedelta
    from database import SessionLocal
    from models.db_models import CaseMessage, Prediction
    from services.auth_service import now
    from tests.test_doctor_workflow import _clinician
    from tests.test_review_share_passkeys import _prediction
    from tests.test_superadmin import super_browser
    sa = super_browser()
    doc = _clinician(sa, "retention.doc@example.org")
    old, new = _prediction(doc, sample_image), _prediction(doc, sample_image)
    doc.post(f"/api/cases/{old['id']}/messages", data={"body": "old message"}, headers=csrf(doc))
    import uuid
    with SessionLocal() as db:   # make one analysis and its message 13 months old
        p = db.get(Prediction, uuid.UUID(old["id"]))
        p.created_at = now() - timedelta(days=400)
        for m in db.query(CaseMessage).filter(CaseMessage.prediction_id == p.id):
            m.created_at = now() - timedelta(days=400)
        db.commit()
    assert sa.post("/api/admin/retention/run", headers=csrf(sa)).json()["skipped"]          # off by default
    assert sa.put("/api/admin/retention", json={"photos_months": 12, "chats_months": 12}, headers=csrf(sa)).json()["photos_months"] == 12
    r = sa.post("/api/admin/retention/run", headers=csrf(sa)).json()
    assert r["photos"] >= 1 and r["messages"] >= 1 and r["safety_backup"]
    assert doc.get(f"/api/history/{old['id']}").json()["image_url"] == "/photo-removed.svg"   # record kept, photo gone
    assert doc.get(f"/api/history/{new['id']}").json()["image_url"].startswith("/static/uploads/")
    assert doc.get(f"/api/cases/{old['id']}/messages").json()["messages"] == []
    assert sa.get("/api/admin/retention").json()["last_result"]["photos"] >= 1
    assert doc.put("/api/admin/retention", json={"photos_months": 1}, headers=csrf(doc)).status_code in (401, 403)


def test_analytics_fhir_selftest(client, sample_image):
    from tests.test_doctor_workflow import _clinician
    from tests.test_review_share_passkeys import _prediction
    from tests.test_superadmin import super_browser
    sa = super_browser()
    doc = _clinician(sa, "analytics.doc@example.org")
    p = _prediction(doc, sample_image)
    doc.post(f"/api/history/{p['id']}/review", json={"status": "confirmed", "source": "clinical"}, headers=csrf(doc))
    a = doc.get("/api/analytics", params={"days": 30}).json()
    assert a["total"] >= 1 and len(a["series"]) == 31 and len(a["busiest_hours"]) == 24 and a["reviews"]["reviewed"] >= 1
    assert sum(a["risk_mix"].values()) == a["total"]
    csv_r = doc.get("/api/analytics/export.csv")
    assert csv_r.status_code == 200 and csv_r.text.startswith("date,analyses")
    f = doc.get(f"/api/history/{p['id']}/fhir")
    assert f.status_code == 200 and f.headers["content-type"].startswith("application/fhir+json")
    b = f.json()
    kinds = [e["resource"]["resourceType"] for e in b["entry"]]
    assert b["resourceType"] == "Bundle" and kinds == ["Patient", "Media", "Observation", "DiagnosticReport"]
    obs = b["entry"][2]["resource"]
    assert obs["valueCodeableConcept"]["coding"][0]["system"] == "http://snomed.info/sct" and obs["status"] == "final"
    pat = browser()
    assert pat.get("/api/analytics").status_code == 401
    from database import SessionLocal
    from services import self_test
    with SessionLocal() as db:
        r = self_test.run(db)
    assert r["checked"] == 14 and r["ok"], r.get("error")
    assert sa.get("/api/self-test").json()["checked"] == 14


def test_clinics_are_separate(client, sample_image):
    from tests.test_superadmin import _login, super_browser
    from tests.test_review_share_passkeys import _prediction
    sa = super_browser()
    clinics = sa.get("/api/admin/clinics").json()
    assert clinics and clinics[0]["name"]                                   # "Main clinic" exists
    north = sa.post("/api/admin/clinics", json={"name": "North Skin Centre"}, headers=csrf(sa))
    assert north.status_code == 201, north.text
    nid = north.json()["id"]
    assert sa.post("/api/admin/clinics", json={"name": "north skin centre"}, headers=csrf(sa)).status_code == 409
    mk = lambda email, role, cid=None: sa.post("/api/admin/users", json={"email": email, "full_name": email.split("@")[0].title(),
                                                                       "role": role, "password": "Clinic-Sep-2026x", **({"clinic_id": cid} if cid else {})},
                                              headers=csrf(sa))
    for e, r, c in [("main.admin@example.org", "admin", None), ("main.doc@example.org", "clinician", None),
                    ("north.admin@example.org", "admin", nid), ("north.doc@example.org", "clinician", nid)]:
        assert mk(e, r, c).status_code == 201
    main_admin, main_doc = _login("main.admin@example.org", "Clinic-Sep-2026x"), _login("main.doc@example.org", "Clinic-Sep-2026x")
    north_admin, north_doc = _login("north.admin@example.org", "Clinic-Sep-2026x"), _login("north.doc@example.org", "Clinic-Sep-2026x")
    p_north = _prediction(north_doc, sample_image)
    p_main = _prediction(main_doc, sample_image)
    # admins see their own clinic's cases only
    assert north_admin.get(f"/api/history/{p_north['id']}").status_code == 200
    assert north_admin.get(f"/api/history/{p_main['id']}").status_code == 404
    assert main_admin.get(f"/api/history/{p_north['id']}").status_code == 404
    assert sa.get(f"/api/history/{p_north['id']}").status_code == 200       # super admin sees everything
    # doctor lists and account lists stay inside the clinic
    names = {d["name"] for d in north_doc.get("/api/reviewers").json()}
    assert "North.Doc" in names and "Main.Doc" not in names
    emails = {u["email"] for u in north_admin.get("/api/admin/users").json()}
    assert "north.doc@example.org" in emails and "main.doc@example.org" not in emails
    main_doc_id = next(u["id"] for u in main_admin.get("/api/admin/users").json() if u["email"] == "main.doc@example.org")
    assert north_admin.patch(f"/api/admin/users/{main_doc_id}", json={"is_active": False}, headers=csrf(north_admin)).status_code == 404
    assert [c["name"] for c in north_admin.get("/api/admin/clinics").json()] == ["North Skin Centre"]
    # the super admin can move an account between clinics
    assert sa.put(f"/api/admin/users/{main_doc_id}/clinic", json={"clinic_id": nid}, headers=csrf(sa)).json()["clinic"] == "North Skin Centre"
    assert north_admin.get(f"/api/history/{p_main['id']}").status_code == 200


def test_google_drive_backup(client, monkeypatch):
    import base64
    import json
    import httpx
    from services import crypto, google_drive, settings_service
    from database import SessionLocal
    from tests.test_superadmin import super_browser
    sa = super_browser()
    assert sa.get("/api/admin/gdrive").json()["connected"] is False
    assert sa.post("/api/admin/gdrive/backup", headers=csrf(sa)).status_code == 400          # not connected yet
    with SessionLocal() as db:   # the Google OAuth client from the mail page
        m = settings_service.get("mail")
        settings_service.set_value(db, "mail", {**m, "google_client_id": "cid.apps.googleusercontent.com",
                                                "google_client_secret_enc": crypto.encrypt("secret")}, "test")
    url = sa.post("/api/admin/gdrive/connect", headers=csrf(sa)).json()["url"]
    assert "drive.file" in url and "accounts.google.com" in url
    state = url.split("state=")[1].split("&")[0]
    idt = "x." + base64.urlsafe_b64encode(json.dumps({"email": "clinic@gmail.com"}).encode()).decode().rstrip("=") + ".y"
    uploads, deleted = [], []

    class R:
        def __init__(self, code, data): self.status_code, self._d, self.headers = code, data, {"content-type": "application/json"}
        def json(self): return self._d

    def post(u, **k):
        if u == google_drive.TOKEN_URL:
            if k["data"]["grant_type"] == "authorization_code":
                return R(200, {"refresh_token": "rt", "access_token": "at", "scope": google_drive.SCOPE, "id_token": idt})
            return R(200, {"access_token": "at2", "expires_in": 3600})
        if u.endswith("/files") and "json" in k:
            return R(200, {"id": "folder1"})
        uploads.append(len(k["content"]))
        return R(200, {"id": f"file{len(uploads)}", "name": "b"})

    def get(u, **k):
        if "'folder1' in parents" in k["params"]["q"]:
            return R(200, {"files": [{"id": f"f{i}", "name": f"b{i}"} for i in range(12)]})
        return R(200, {"files": []})
    monkeypatch.setattr(httpx, "post", post)
    monkeypatch.setattr(httpx, "get", get)
    monkeypatch.setattr(httpx, "delete", lambda u, **k: deleted.append(u) or R(204, {}))
    page = browser().get("/", params={"code": "abc", "state": state})
    assert page.status_code == 200 and "Google Drive connected" in page.text
    st = sa.get("/api/admin/gdrive").json()
    assert st["connected"] and st["email"] == "clinic@gmail.com"
    r = sa.post("/api/admin/gdrive/backup", headers=csrf(sa)).json()
    assert r["uploaded"] and uploads and uploads[0] > 1000
    assert len(deleted) == 2                                   # 12 in the folder -> the 2 oldest removed (keep 10)
    assert sa.get("/api/admin/gdrive").json()["last_file"] == r["file"]
    assert sa.delete("/api/admin/gdrive", headers=csrf(sa)).json()["connected"] is False
