"""9.10: the Results page shows only your own analyses (admins see everyone's in the admin panel), skin-photo
analyses can be deleted, and the monitoring alert is a proper system e-mail."""
from pathlib import Path

ASSETS = Path(__file__).resolve().parent / "assets"


def _patient(client, auth, email, pw="Mine-Only-2026"):
    from tests.test_auth import browser
    made = client.post("/api/admin/users", headers=auth, json={"email": email, "full_name": "Mine Patient", "role": "patient", "password": pw})
    assert made.status_code in (201, 409), made.text
    b = browser()
    assert b.post("/api/auth/login", json={"email": email, "password": pw}).status_code == 200
    return b, {"X-CSRF-Token": b.cookies.get("sf_csrf") or ""}


def test_mine_lists_only_own_and_admin_sees_all(client, auth):
    b, csrf = _patient(client, auth, "mine.only.v910@example.org")
    with open(ASSETS / "clinical_sample.jpg", "rb") as f:
        skin = b.post("/api/predict", headers=csrf, files={"file": ("r.jpg", f, "image/jpeg")}).json()
    with open(ASSETS / "mel_sample.jpg", "rb") as f:
        les = b.post("/api/predict", headers=csrf, files={"file": ("m.jpg", f, "image/jpeg")}).json()
    # the admin's own Results page: not the patient's analyses
    assert all(x["id"] != skin["id"] for x in client.get("/api/skin-analyses", headers=auth, params={"mine": True}).json())
    mine = client.get("/api/history", headers=auth, params={"mine": True, "page_size": 100}).json()["items"]
    assert all(x["id"] != les["id"] for x in mine)
    # the admin panel: everyone's
    assert any(x["id"] == skin["id"] for x in client.get("/api/skin-analyses", headers=auth, params={"limit": 100}).json())
    assert any(x["id"] == les["id"] for x in client.get("/api/history", headers=auth, params={"page_size": 100}).json()["items"])
    # the patient's own page still lists them
    assert any(x["id"] == skin["id"] for x in b.get("/api/skin-analyses", params={"mine": True}).json())


def test_skin_analysis_delete_rules(client, auth):
    from config import settings
    b, csrf = _patient(client, auth, "delete.owner.v910@example.org")
    other, ocsrf = _patient(client, auth, "delete.other.v910@example.org")
    ids = []
    for _ in range(2):
        with open(ASSETS / "clinical_sample.jpg", "rb") as f:
            ids.append(b.post("/api/predict", headers=csrf, files={"file": ("r.jpg", f, "image/jpeg")}).json()["id"])
    photo = b.get(f"/api/skin-analyses/{ids[0]}").json()["image_url"]
    assert (settings.STATIC_DIR / photo.removeprefix("/static/")).exists()
    assert other.delete(f"/api/skin-analyses/{ids[0]}", headers=ocsrf).status_code == 404      # not theirs
    assert b.delete(f"/api/skin-analyses/{ids[0]}", headers=csrf).status_code == 204            # the owner
    assert not (settings.STATIC_DIR / photo.removeprefix("/static/")).exists()
    assert b.get(f"/api/skin-analyses/{ids[0]}").status_code == 404
    assert client.delete(f"/api/skin-analyses/{ids[1]}", headers=auth).status_code == 204       # an admin
    assert client.delete(f"/api/skin-analyses/{ids[1]}", headers=auth).status_code == 404


def test_system_alert_email():
    from services import email_service
    m = email_service.system_alert_email("a@example.org", "Ada", {"model": "AI model not loaded"},
                                         {"uptime_s": 60, "checks": {"database": {"status": "ok", "detail": "Database answers"}}})
    assert m.subject == "System alert: 1 check failing" and m.kind == "system_alert"
    assert "AI model" in m.html and "Not working" in m.html and "Database answers" in m.html
    assert "reset your password" not in m.html and "super admin" in m.html


def test_mole_pins_on_3d_body(client, auth):
    b, csrf = _patient(client, auth, "mole.pins.v910@example.org")
    other, ocsrf = _patient(client, auth, "mole.other.v910@example.org")
    with open(ASSETS / "mel_sample.jpg", "rb") as f:
        p1 = b.post("/api/predict", headers=csrf, files={"file": ("m.jpg", f, "image/jpeg")}).json()["id"]
    with open(ASSETS / "mel_sample.jpg", "rb") as f:
        p2 = b.post("/api/predict", headers=csrf, files={"file": ("m.jpg", f, "image/jpeg")}).json()["id"]
    r = b.post("/api/moles", headers=csrf, json={"label": "Left shoulder mole", "site": "back", "pos": [0.1, 1.3, -0.1], "prediction_id": p1})
    assert r.status_code == 201, r.text
    mid = r.json()["id"]
    assert r.json()["count"] == 1 and r.json()["pos"] == [0.1, 1.3, -0.1]
    assert other.post("/api/moles", headers=ocsrf, json={"label": "x", "pos": [0, 1, 0], "prediction_id": p1}).status_code == 404
    assert other.get(f"/api/moles/{mid}").status_code == 404
    got = b.patch(f"/api/moles/{mid}", headers=csrf, json={"link": p2, "note": "itchy"}).json()
    assert got["count"] == 2 and [h["id"] for h in got["history"]] == [p1, p2] and got["trend"] == "same" and got["note"] == "itchy"
    assert [m["id"] for m in b.get("/api/moles").json()] == [mid] and other.get("/api/moles").json() == []
    assert b.post("/api/moles", headers=csrf, json={"label": "far", "pos": [9, 0, 0]}).status_code == 422
    assert b.delete(f"/api/moles/{mid}", headers=csrf).status_code == 204
    assert b.get("/api/moles").json() == []


def test_model_store_updates_and_crop(client, auth, monkeypatch, tmp_path):
    import hashlib, json, shutil
    from PIL import Image
    from config import settings
    from routers import plugins
    # a store with a newer version of a built-in catalogue model, read from a fake web address
    cat = json.loads((plugins.builtin_catalog_dir() / "catalog.json").read_text())
    e = dict(next(x for x in cat["entries"] if x["key"] == "effnet-2"))
    f = plugins.builtin_catalog_dir() / e.pop("file")
    e.update(key="effnet-3", version="9.0", url="https://store.example.org/effnet_v3.onnx", resize="crop",
             sha256=hashlib.sha256(f.read_bytes()).hexdigest())
    store = "https://store.example.org/catalog.json"
    monkeypatch.setattr(settings, "MODEL_STORE_URL", store)
    plugins._cache.clear()

    class R:
        def __init__(self, data): self.data = data
        def raise_for_status(self): pass
        def json(self): return self.data
    import httpx
    monkeypatch.setattr(httpx, "get", lambda url, **k: R({"entries": [e]}))
    got = client.get("/api/plugins/catalog", headers=auth).json()
    assert any(s["url"] == store and s["store"] and s["ok"] for s in got["sources"])
    entry = next(x for x in got["entries"] if x["key"] == "effnet-3")
    assert entry["resize"] == "crop"
    # installed older version -> the daily job announces the newer one once (own plugin folder: nothing installed)
    monkeypatch.setattr(plugins, "plugin_dir", lambda: tmp_path)
    monkeypatch.setattr(plugins, "all_plugins", lambda: [{"name": e["name"], "version": "2.0", "sha256": "0" * 64}])
    from database import SessionLocal
    with SessionLocal() as db:
        msg, d = plugins.store_updates(db)
        assert d["new"] == 1, msg
        assert plugins.store_updates(db)[1]["new"] == 0
    # crop mode: a wide photo is centre-cropped, not squashed
    m = {"input_size": 32, "mean": [0, 0, 0], "std": [1, 1, 1], "labels": ["a"], "output": "probabilities", "resize": "crop"}
    seen = {}

    class S:
        def get_inputs(self):
            class I: name, shape = "x", [1, 3, 32, 32]
            return [I()]
        def run(self, _, feed):
            seen["x"] = feed["x"]
            return [[[0.5]]]
    monkeypatch.setattr(plugins, "_session", lambda pid: S())
    img = Image.new("RGB", (300, 100), (255, 0, 0))
    img.paste((0, 0, 255), (100, 0, 200, 100))       # blue centre square, red sides
    plugins.run("x", m, img)
    assert seen["x"][0, 2].mean() > 0.95 and seen["x"][0, 0].mean() < 0.05


def test_mole_pins_per_patient(client, auth):
    with open(ASSETS / "mel_sample.jpg", "rb") as f:
        p = client.post("/api/predict", headers=auth, files={"file": ("m.jpg", f, "image/jpeg")}, data={"patient_ref": "PIN-PT-1"}).json()
    assert p.get("patient_ref") in ("PIN-PT-1", None)
    r = client.post("/api/moles", headers=auth, json={"patient_ref": "PIN-PT-1", "label": "Arm", "pos": [0.3, 1.2, 0.05], "prediction_id": p["id"]})
    assert r.status_code == 201, r.text
    assert [m["id"] for m in client.get("/api/moles", headers=auth, params={"patient_ref": "PIN-PT-1"}).json()] == [r.json()["id"]]
    assert all(m["id"] != r.json()["id"] for m in client.get("/api/moles", headers=auth).json())      # own body: not listed
    assert client.post("/api/moles", headers=auth, json={"patient_ref": "NOBODY-X", "label": "x", "pos": [0, 1, 0]}).status_code == 404


def test_message_email_carries_the_text(client, auth):
    """9.10: a doctor's message is quoted in the e-mail, in the compact layout."""
    from services import email_service
    e = email_service.care_email("p@example.org", "Ravi", "New message from Dr. Asha", "You have a new message.", "/messages",
                                 "Reply in SkinFair", quote="Please take a new photo in 3 months.\nCall us if it bleeds.")
    assert "Please take a new photo in 3 months." in e.html and "Call us if it bleeds." in e.html
    assert "Please take a new photo in 3 months." in e.text and "sf-header" not in e.html and e.images == []
    b, csrf = _patient(client, auth, "dm.mail.v910@example.org")
    me = b.get("/api/auth/me").json()
    from services import email_service as es
    r = client.post(f"/api/messages/{me['id']}", headers=auth, data={"body": "Your mole looks normal, check again in 3 months."})
    assert r.status_code in (200, 201), r.text
    mails = es.outbox(200)
    mine = [m for m in mails if m["to"] == "dm.mail.v910@example.org"]
    assert mine and "check again in 3 months" in (es.outbox_html(mine[0]["id"]) or "")
