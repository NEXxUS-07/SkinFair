"""Cloud server: address check/save, 'moved' signal for phones, and the password-protected move package."""
from tests.test_auth import csrf
from tests.test_superadmin import super_browser


def test_cloud_settings_and_move_package(client):
    sa = super_browser()
    assert sa.put("/api/admin/cloud", json={"url": "http://plain.example.org"}, headers=csrf(sa)).status_code == 422
    v = sa.put("/api/admin/cloud", json={"url": "https://skin.example.org/", "moved": True}, headers=csrf(sa)).json()
    assert v["url"] == "https://skin.example.org" and v["moved"] is True and v["built_in_database"] is True
    assert sa.get("/api/connect-info").json()["moved_to"] == "https://skin.example.org"
    sa.put("/api/admin/cloud", json={"url": "https://skin.example.org", "moved": False}, headers=csrf(sa))
    assert sa.get("/api/connect-info").json()["moved_to"] is None

    assert sa.post("/api/admin/cloud/export", json={"password": "short"}, headers=csrf(sa)).status_code == 422
    r = sa.post("/api/admin/cloud/export", json={"password": "correct horse battery"}, headers=csrf(sa))
    assert r.status_code == 200 and r.content.startswith(b"SFMOVE1\n")
    files = {"file": ("clinic.sfmove", r.content, "application/octet-stream")}
    bad = sa.post("/api/admin/cloud/import", params={"password": "wrong password!", "confirm": "MOVE"}, files=files, headers=csrf(sa))
    assert bad.status_code == 400 and "Wrong password" in bad.text
    ok = sa.post("/api/admin/cloud/import", params={"password": "correct horse battery", "confirm": "MOVE"}, files=files, headers=csrf(sa))
    assert ok.status_code == 200, ok.text
    assert ok.json()["restored"] is True
