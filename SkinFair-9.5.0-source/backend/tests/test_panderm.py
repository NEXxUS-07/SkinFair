"""PanDerm admin endpoints: status with licence credit; download refused when the model was not adopted."""
from services.ml_service import MLService


def test_panderm_status_and_guard(client, auth, monkeypatch):
    ms = MLService.instance()
    monkeypatch.setattr(ms, "panderm_cfg", None)
    d = client.get("/api/admin/panderm", headers=auth).json()
    assert "CC BY-NC-ND" in d["credit"] and d["adopted"] is False and d["download"]["running"] is False
    r = client.post("/api/admin/panderm/download", headers=auth)
    assert r.status_code == 409


def test_panderm_download_starts(client, auth, monkeypatch):
    from services import panderm_install
    ms = MLService.instance()
    monkeypatch.setattr(ms, "panderm_cfg", {"file": "panderm_head.npz", "weight": 0.2})
    started = []
    monkeypatch.setattr(panderm_install, "start", lambda: started.append(1) or {"running": True, "done": 0})
    r = client.post("/api/admin/panderm/download", headers=auth)
    assert r.status_code == 202 and r.json()["running"] and started
