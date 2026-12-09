def test_admin_overview(client, auth):
    r = client.get("/api/admin/overview", headers=auth)
    assert r.status_code == 200, r.text
    d = r.json()
    assert {"users", "analyses", "waiting", "problems", "engine", "disk", "version", "recent"} <= set(d)
    assert d["users"]["total"] >= 1 and isinstance(d["recent"], list)


def test_admin_overview_needs_admin(client):
    from tests.test_auth import browser
    assert browser().get("/api/admin/overview").status_code in (401, 403)
