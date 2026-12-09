"""Teledermatology: a specialist (no account) opens a consult link, sees the case and its history, and answers once."""
from tests.test_auth import browser, csrf, signup, token_from
from tests.test_review_share_passkeys import _prediction
from tests.test_superadmin import super_browser


def test_specialist_consult(client, sample_image):
    sa = super_browser()
    older = _prediction(sa, sample_image)
    p = _prediction(sa, sample_image)
    r = sa.post(f"/api/history/{p['id']}/shares", json={
        "purpose": "consult", "expires_hours": 48, "specialist_name": "Dr Rao", "specialist_email": "rao@example.org",
        "question": "Excise or watch?", "link_base": "https://clinic.example.org"}, headers=csrf(sa))
    assert r.status_code == 201, r.text
    link = r.json()
    assert link["url"] == f"https://clinic.example.org/s/{link['token']}" and link["purpose"] == "consult"

    anon = browser()
    case = anon.post(f"/api/public/share/{link['token']}", json={}).json()
    assert case["purpose"] == "consult" and case["question"] == "Excise or watch?" and case["opinion"] is None
    assert any(h["predicted_class"] == older["predicted_class"] for h in case["history"])

    assert anon.post(f"/api/public/share/{link['token']}/opinion", json={"name": "R", "diagnosis": "zzz"}).status_code == 422
    ok = anon.post(f"/api/public/share/{link['token']}/opinion", json={
        "name": "Dr Rao", "diagnosis": "mel", "urgency": "urgent", "advice": "Excise with 2 mm margins."})
    assert ok.status_code == 200, ok.text
    assert anon.post(f"/api/public/share/{link['token']}/opinion", json={"name": "Dr Rao", "diagnosis": "nv"}).status_code == 409

    mine = next(x for x in sa.get(f"/api/history/{p['id']}/shares").json() if x["id"] == link["id"])
    assert mine["opinion"]["diagnosis"] == "mel" and mine["opinion"]["urgency"] == "urgent" and mine["answered_at"]

    view = sa.post(f"/api/history/{p['id']}/shares", json={"expires_hours": 1}, headers=csrf(sa)).json()
    assert anon.post(f"/api/public/share/{view['token']}/opinion", json={"name": "X Y", "diagnosis": "nv"}).status_code == 404
    signup(client, "consult.patient@example.org", role="patient")
    pat = browser()
    pat.post("/api/auth/verify-email", json={"token": token_from("verify_email", "consult.patient@example.org")})
    pp = _prediction(pat, sample_image)
    assert pat.post(f"/api/history/{pp['id']}/shares", json={"purpose": "consult"}, headers=csrf(pat)).status_code == 403
    assert sa.post(f"/api/history/{p['id']}/shares", json={"purpose": "consult", "link_base": "javascript:alert(1)"},
                   headers=csrf(sa)).status_code == 422
