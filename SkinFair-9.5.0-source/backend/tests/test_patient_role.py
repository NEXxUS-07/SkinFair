"""Patients: sign up as a patient, get the simple feature set, and cannot reach doctor or research tools."""
from tests.test_auth import PW, browser, csrf, token_from


def test_patient_account(client):
    r = client.post("/api/auth/register", json={"email": "pat.one@example.org", "full_name": "Pat One", "password": PW,
                                                "role": "patient"})
    assert r.status_code == 201, r.text
    b = browser()
    assert b.post("/api/auth/verify-email", json={"token": token_from("verify_email", "pat.one@example.org")}).status_code == 200
    me = b.get("/api/auth/me").json()
    assert me["role"] == "patient"
    f = b.get("/api/auth/features").json()["features"]
    assert f["live_camera"] and f["care_finder"] and f["assistant"]
    assert not f["batch"] and not f["generator"]
    assert b.get("/api/reviews/queue").status_code == 403          # doctor tools
    assert b.get("/api/reviewers").status_code == 403
    assert b.get("/api/admin/users").status_code in (401, 403)     # admin tools
    bad = client.post("/api/auth/register", json={"email": "x@example.org", "full_name": "X Y", "password": PW, "role": "admin"})
    assert bad.status_code == 422                                   # nobody can sign themselves up as admin
