def test_crash_report_notifies_admins(client, auth, monkeypatch):
    from services import care_service
    told = []
    monkeypatch.setattr(care_service, "tell", lambda db, ids, event, title, text, *a, **k: told.append((list(ids), event, title, text)))
    body = {"message": "TypeError: x is null", "path": "/predict", "platform": "android", "stack": "at Results"}
    assert client.post("/api/me/crash", json=body, headers=auth).status_code == 204
    assert told and told[0][0] and told[0][1]["type"] == "app.crash" and "x is null" in told[0][3]
    assert client.post("/api/me/crash", json=body, headers=auth).status_code == 204   # same crash again soon: one alert
    assert len(told) == 1
    assert client.post("/api/me/crash", json=body).status_code in (401, 403)          # signed-in users only
