"""Doctor workflow: assigning a case, annotations on the photo, and the verified (tamper-evident) report."""
from tests.test_auth import browser, csrf
from tests.test_review_share_passkeys import _prediction
from tests.test_superadmin import _login, super_browser


def _clinician(sa, email):
    r = sa.post("/api/admin/users", json={"email": email, "full_name": email.split("@")[0].title(), "role": "clinician",
                                          "password": "Clinic-Doc-2026x"}, headers=csrf(sa))
    assert r.status_code == 201, r.text
    return _login(email, "Clinic-Doc-2026x")


def test_assign_annotate_verify(client, sample_image):
    sa = super_browser()
    owner, doc = _clinician(sa, "owner.doc@example.org"), _clinician(sa, "second.doc@example.org")
    p = _prediction(owner, sample_image)
    assert doc.get(f"/api/history/{p['id']}").status_code == 404           # not theirs yet

    docs = owner.get("/api/reviewers").json()
    target = next(d for d in docs if d["name"].startswith("Second"))
    r = owner.post(f"/api/history/{p['id']}/assign", json={"user_id": target["id"]}, headers=csrf(owner))
    assert r.status_code == 200 and r.json()["assignee"].startswith("Second")
    assert doc.get(f"/api/history/{p['id']}").status_code == 200           # assigned: visible to that doctor
    mine = doc.get("/api/reviews/queue", params={"mine": True}).json()
    assert [i["id"] for i in mine["items"]] == [p["id"]]

    marks = {"items": [{"tool": "circle", "color": "#ef4444", "points": [[0.3, 0.3], [0.6, 0.6]]},
                       {"tool": "text", "color": "#2563eb", "points": [[0.5, 0.2]], "text": "irregular <b>border</b>"}]}
    r = doc.put(f"/api/history/{p['id']}/annotations", json=marks, headers=csrf(doc))
    assert r.status_code == 200 and len(r.json()["items"]) == 2 and "<b>" not in r.json()["items"][1]["text"]
    bad = {"items": [{"tool": "pen", "color": "#ef4444", "points": [[0.1, 0.1], [1.5, 0.2]]}]}
    assert doc.put(f"/api/history/{p['id']}/annotations", json=bad, headers=csrf(doc)).status_code == 422
    assert owner.get(f"/api/history/{p['id']}/annotations").json()["items"][0]["tool"] == "circle"

    v = owner.get(f"/api/history/{p['id']}/verification").json()
    pub = browser()                                                         # anyone, not signed in
    ok = pub.get(f"/api/public/verify/{p['id']}", params={"c": v["code"]}).json()
    assert ok["valid"] and ok["result"] and "patient_ref" not in ok
    assert pub.get(f"/api/public/verify/{p['id']}", params={"c": "AAAA-BBBB-CCCC-DDDD"}).json() == {"valid": False}
    # a later review changes the code: an old printout no longer verifies as the current report
    doc.post(f"/api/history/{p['id']}/review", json={"status": "confirmed", "source": "clinical"}, headers=csrf(doc))
    assert pub.get(f"/api/public/verify/{p['id']}", params={"c": v["code"]}).json() == {"valid": False}
    v2 = owner.get(f"/api/history/{p['id']}/verification").json()
    ok2 = pub.get(f"/api/public/verify/{p['id']}", params={"c": v2["code"]}).json()
    assert ok2["valid"] and ok2["review_status"] == "confirmed" and ok2["reviewer"].startswith("Second")


def test_skin_type_and_fairness(client, sample_image):
    sa = super_browser()
    doc = _clinician(sa, "fair.doc@example.org")
    p = _prediction(doc, sample_image)
    assert p["skin_type"] in range(1, 7) and p["skin_type_source"] == "estimated"
    r = doc.put(f"/api/history/{p['id']}/skin-type", json={"skin_type": 5}, headers=csrf(doc))
    assert r.json() == {"skin_type": 5, "skin_type_source": "entered"}
    assert doc.put(f"/api/history/{p['id']}/skin-type", json={"skin_type": 7}, headers=csrf(doc)).status_code == 422
    doc.post(f"/api/history/{p['id']}/review", json={"status": "confirmed", "source": "clinical"}, headers=csrf(doc))
    f = doc.get("/api/reviews/fairness").json()
    g5 = next(g for g in f["groups"] if g["skin_type"] == 5)
    assert g5["reviewed"] >= 1 and g5["agreement"] == 1.0 and not g5["enough_cases"] and f["warnings"] == []
    assert len(f["groups"]) == 6


def test_abcde_check(client, sample_image):
    sa = super_browser()
    doc = _clinician(sa, "abcde.doc@example.org")
    p = _prediction(doc, sample_image)
    r = doc.get(f"/api/history/{p['id']}/abcde").json()
    assert r["available"] and [i["key"] for i in r["items"]] == ["A", "B", "C", "D", "E"]
    assert 0 <= r["warning_signs"] <= 4
    assert browser().get(f"/api/history/{p['id']}/abcde").status_code == 401
