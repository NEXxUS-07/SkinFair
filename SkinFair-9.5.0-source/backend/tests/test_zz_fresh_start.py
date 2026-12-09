"""Runs last: factory reset, then a brand-new installation creates its first account (no demo account)."""
from tests.test_auth import PW, browser, csrf
from tests.test_superadmin import super_browser


def test_no_demo_account_hint(client):
    assert client.get("/api/auth/providers").json()["demo_account"] is False


def test_delete_patient_records_keeps_accounts(client):
    sa = super_browser()
    from database import SessionLocal
    from models.db_models import Prediction, User
    with SessionLocal() as db:
        users_before = db.query(User).count()
    assert sa.post("/api/admin/delete-patient-records", json={"confirm": "yes"}, headers=csrf(sa)).status_code == 400
    r = sa.post("/api/admin/delete-patient-records", json={"confirm": "DELETE PATIENT RECORDS"}, headers=csrf(sa))
    assert r.status_code == 200, r.text
    assert r.json()["safety_backup"].endswith("-safety.db.enc")
    with SessionLocal() as db:
        assert db.query(Prediction).count() == 0 and db.query(User).count() == users_before
    assert sa.get("/api/auth/me").status_code == 200                               # still signed in
    assert sa.get("/api/history").json()["total"] == 0


def test_factory_reset_then_first_account(client):
    sa = super_browser()
    assert sa.post("/api/admin/factory-reset", json={"confirm": "yes"}, headers=csrf(sa)).status_code == 400
    r = sa.post("/api/admin/factory-reset", json={"confirm": "DELETE EVERYTHING"}, headers=csrf(sa))
    assert r.status_code == 200, r.text
    assert r.json()["safety_backup"].endswith("-safety.db.enc")
    assert client.get("/api/auth/providers").json()["setup_required"] is True
    assert sa.get("/api/auth/me").status_code == 401                               # everyone is signed out
    assert browser().post("/api/auth/register", json={"email": "x@example.org", "full_name": "Some One",
                                                      "password": PW}).json()["error"]["code"] == "setup_required"
    b = browser()
    r = b.post("/api/auth/setup", json={"email": "Owner@Example.org", "full_name": "Clinic Owner", "password": PW})
    assert r.status_code == 201, r.text
    me = b.get("/api/auth/me").json()
    assert me["email"] == "owner@example.org" and me["role"] == "super_admin" and me["email_verified"]
    assert client.get("/api/auth/providers").json()["setup_required"] is False
    again = browser().post("/api/auth/setup", json={"email": "late@example.org", "full_name": "Late Comer", "password": PW})
    assert again.status_code == 409
