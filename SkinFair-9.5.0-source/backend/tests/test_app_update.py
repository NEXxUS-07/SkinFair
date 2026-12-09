"""9.5: the newer phone app is announced to every user, once by itself and again in one click by an admin."""
import json

from database import SessionLocal
from models.db_models import Notification
from services import app_update, settings_service


def _apk(tmp_path, version):
    f = tmp_path / "SkinFair-AI.apk"
    f.write_bytes(b"PK" + b"0" * 100)
    f.with_suffix(".json").write_text(json.dumps({"version": version, "versionCode": 1}))
    return f


def test_auto_announce_once_per_new_version(client, tmp_path):
    with SessionLocal() as db:
        settings_service.set_value(db, app_update.KEY, {}, "test")
        assert app_update.auto_announce(db, _apk(tmp_path, "9.9.0")) is None          # first start: only remembered
        assert settings_service.get(app_update.KEY)["announced"] == "9.9.0"
        before = db.query(Notification).filter(Notification.kind == "app.update").count()
        out = app_update.auto_announce(db, _apk(tmp_path, "9.9.1"))                  # desktop updated: everyone told
        assert out["version"] == "9.9.1" and out["sent_to"] >= 1
        assert db.query(Notification).filter(Notification.kind == "app.update").count() > before
        assert app_update.auto_announce(db, _apk(tmp_path, "9.9.1")) is None         # not twice


def test_admin_status_and_one_click(client, auth):
    r = client.get("/api/admin/app-update", headers=auth)
    assert r.status_code == 200 and "announced" in r.json()
    r = client.post("/api/admin/app-update/announce", headers=auth)
    assert r.status_code in (200, 404)


def test_patients_cannot_announce(client):
    assert client.post("/api/admin/app-update/announce").status_code == 401
