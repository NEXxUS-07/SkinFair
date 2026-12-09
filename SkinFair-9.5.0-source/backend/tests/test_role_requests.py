"""New accounts are patients; clinician / researcher accounts are requests that only a super admin decides."""
from tests.test_auth import PW, browser, csrf, token_from
from tests.test_superadmin import super_browser


def _register(client, email, role=None):
    body = {"email": email, "full_name": "New Person", "password": PW, **({"role": role} if role else {})}
    assert client.post("/api/auth/register", json=body).status_code == 201
    b = browser()
    assert b.post("/api/auth/verify-email", json={"token": token_from("verify_email", email)}).status_code == 200
    return b


def test_signup_is_patient_and_super_admin_decides(client):
    sa = super_browser()
    plain = _register(client, "plain.new@example.org")
    assert plain.get("/api/auth/me").json()["role"] == "patient"

    doc = _register(client, "wants.doctor@example.org", "clinician")
    me = doc.get("/api/auth/me").json()
    assert me["role"] == "patient" and me["requested_role"] == "clinician"      # a patient until approved
    assert doc.get("/api/reviews/queue").status_code in (401, 403, 404)

    # only a super admin sees and decides requests
    admin = browser()
    sa.post("/api/admin/users", json={"email": "plain.admin@example.org", "full_name": "Plain Admin", "role": "admin",
                                      "password": PW}, headers=csrf(sa))
    assert admin.post("/api/auth/login", json={"email": "plain.admin@example.org", "password": PW}).status_code == 200
    assert admin.get("/api/admin/role-requests").status_code == 403
    reqs = sa.get("/api/admin/role-requests").json()
    r = next(x for x in reqs if x["email"] == "wants.doctor@example.org")
    assert r["requested_role"] == "clinician" and r["role"] == "patient"
    ok = sa.post(f"/api/admin/role-requests/{r['id']}", json={"accept": True}, headers=csrf(sa)).json()
    assert ok["role"] == "clinician"
    me = doc.get("/api/auth/me").json()
    assert me["role"] == "clinician" and me["requested_role"] is None

    # rejected: stays a patient; can ask again later from Settings, and withdraw
    res = _register(client, "wants.research@example.org", "researcher")
    rid = next(x["id"] for x in sa.get("/api/admin/role-requests").json() if x["email"] == "wants.research@example.org")
    assert sa.post(f"/api/admin/role-requests/{rid}", json={"accept": False}, headers=csrf(sa)).json()["role"] == "patient"
    assert res.get("/api/auth/me").json()["requested_role"] is None
    assert res.post("/api/auth/me/role-request", json={"role": "researcher"}, headers=csrf(res)).json()["requested_role"] == "researcher"
    assert res.post("/api/auth/me/role-request", json={"role": None}, headers=csrf(res)).json()["requested_role"] is None
    assert doc.post("/api/auth/me/role-request", json={"role": "researcher"}, headers=csrf(doc)).status_code == 409
    hist = sa.get("/api/admin/role-requests/history").json()
    assert [h["accepted"] for h in hist[:2]] == [False, True] and hist[1]["user"]["role"] == "clinician"
    # nobody can sign themselves up as an admin
    assert client.post("/api/auth/register", json={"email": "evil@example.org", "full_name": "E Vil", "password": PW,
                                                   "role": "admin"}).status_code == 422
