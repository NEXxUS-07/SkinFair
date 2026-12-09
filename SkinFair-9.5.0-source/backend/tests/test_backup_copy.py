"""Automatic backups are also copied to a folder chosen by the super admin (e.g. a Google Drive sync folder)."""
from tests.test_auth import csrf
from tests.test_superadmin import super_browser


def test_backup_copied_to_folder(client, tmp_path):
    sa = super_browser()
    folder = tmp_path / "Google Drive" / "SkinFair backups"
    bad = sa.put("/api/admin/backups-copy", json={"dir": "relative/folder", "keep": 5}, headers=csrf(sa))
    assert bad.status_code == 422 and "full folder path" in bad.json()["error"]["message"]
    r = sa.put("/api/admin/backups-copy", json={"dir": str(folder), "keep": 2}, headers=csrf(sa))
    assert r.status_code == 200 and r.json()["settings"]["dir"] == str(folder)
    for _ in range(3):
        b = sa.post("/api/admin/backups", headers=csrf(sa)).json()
        assert b["copy"]["copied"] is True
    files = sorted(p.name for p in folder.iterdir())
    assert len(files) == 2 and all(f.endswith(".db.enc") for f in files)    # only the newest `keep` copies
    listed = sa.get("/api/admin/backups-copy").json()["copies"]
    assert {c["name"] for c in listed} == set(files)
    assert sa.post("/api/admin/backups-copy/nope.db/restore", json={"confirm": "RESTORE"}, headers=csrf(sa)).status_code == 400
    sa.put("/api/admin/backups-copy", json={"dir": "", "keep": 14}, headers=csrf(sa))   # switch it off again
    assert sa.post("/api/admin/backups", headers=csrf(sa)).json()["copy"] == {"copied": False}
