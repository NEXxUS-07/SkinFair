"""Messages: a user's conversation with the care team, the staff inbox and diagnosis cards."""
import json

from tests.test_appointments_chat import _patient, _photo_with_gps
from tests.test_auth import csrf
from tests.test_doctor_workflow import _clinician
from tests.test_review_share_passkeys import _prediction
from tests.test_superadmin import super_browser


def test_messages_between_user_and_care_team(client, sample_image):
    sa = super_browser()
    doc = _clinician(sa, "dm.doc@example.org")
    pat = _patient(client, "dm.pat@example.org")
    other = _patient(client, "dm.other@example.org")
    me = pat.get("/api/auth/me").json()
    p = _prediction(pat, sample_image)

    # the user writes to the care team (their own conversation only)
    r = pat.post(f"/api/messages/{me['id']}", data={"body": "Is this <b>spot</b> OK?"}, headers=csrf(pat))
    assert r.status_code == 201, r.text
    assert "<b>" not in r.json()["body"] and r.json()["mine"]
    assert other.get(f"/api/messages/{me['id']}").status_code == 404          # nobody else's conversation
    assert other.post(f"/api/messages/{me['id']}", data={"body": "hi"}, headers=csrf(other)).status_code == 404
    assert pat.get("/api/messages/contacts").status_code == 403                  # only staff start conversations

    # 9.7: it reaches the admins first; an admin passes it to the doctor
    assert not any(x["user"]["id"] == me["id"] for x in doc.get("/api/messages/threads").json())
    docme = doc.get("/api/auth/me").json()
    assert sa.post(f"/api/messages/{me['id']}/assign", json={"doctor_id": docme["id"]}, headers=csrf(sa)).status_code == 200

    # the doctor sees it unread in the inbox, opens it with the user's analyses
    inbox = doc.get("/api/messages/threads").json()
    t = next(x for x in inbox if x["user"]["id"] == me["id"])
    assert t["unread"] == 1 and "spot" in t["preview"]
    conv = doc.get(f"/api/messages/{me['id']}").json()
    assert conv["staff"] and [a["id"] for a in conv["analyses"]] == [p["id"]]
    assert doc.get("/api/messages/threads").json()[0]["unread"] == 0             # read now

    # the doctor replies with a diagnosis on the analysis, and a photo (location data removed)
    diag = {"condition": "Benign mole", "urgency": "routine", "advice": "Check again in 3 months"}
    r = doc.post(f"/api/messages/{me['id']}", data={"body": "Looks fine", "prediction_id": p["id"], "diagnosis": json.dumps(diag)},
                 headers=csrf(doc))
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["diagnosis"]["condition"] == "Benign mole" and out["prediction"]["id"] == p["id"] and out["sender"]["staff"]
    r = doc.post(f"/api/messages/{me['id']}", files={"photo": ("x.jpg", _photo_with_gps(), "image/jpeg")}, headers=csrf(doc))
    assert r.status_code == 201
    ph = pat.get(f"/api/messages/{me['id']}/{r.json()['id']}/photo")
    assert ph.status_code == 200 and b"GPS" not in ph.content

    # patients cannot send a diagnosis, nor attach someone else's analysis
    assert pat.post(f"/api/messages/{me['id']}", data={"diagnosis": json.dumps(diag)}, headers=csrf(pat)).status_code == 403
    q = _prediction(other, sample_image)
    assert doc.post(f"/api/messages/{me['id']}", data={"prediction_id": q["id"]}, headers=csrf(doc)).status_code == 404
    assert pat.get("/api/messages/unread").json()["unread"] == 2
    msgs = pat.get(f"/api/messages/{me['id']}").json()["messages"]
    assert [m["mine"] for m in msgs] == [True, False, False] and msgs[1]["diagnosis"]["urgency"] == "routine"
    assert pat.get("/api/messages/unread").json()["unread"] == 0

    # the doctor can start a conversation with anyone of the clinic, and withdraw a message
    found = doc.get("/api/messages/contacts", params={"q": "dm.other"}).json()
    assert found and found[0]["email"] == "dm.other@example.org"
    r = doc.post(f"/api/messages/{found[0]['id']}", data={"body": "Hello"}, headers=csrf(doc))
    assert r.status_code == 201
    assert doc.delete(f"/api/messages/{found[0]['id']}/{r.json()['id']}", headers=csrf(doc)).json()["deleted"]
    assert other.get("/api/messages/threads").json() == []


def test_alerts_with_acknowledgement(client, sample_image):
    sa = super_browser()
    doc = _clinician(sa, "alert.doc@example.org")
    pat = _patient(client, "alert.pat@example.org")
    me = pat.get("/api/auth/me").json()
    p = _prediction(pat, sample_image)

    assert pat.post(f"/api/messages/{me['id']}/alert", json={"title": "Hi"}, headers=csrf(pat)).status_code == 403
    r = doc.post(f"/api/messages/{me['id']}/alert", json={"level": "urgent", "title": "Rare case: please call us <b>today</b>",
                                                         "body": "Your last photo needs a doctor.", "prediction_id": p["id"]},
                 headers=csrf(doc))
    assert r.status_code == 201, r.text
    a = r.json()
    assert a["alert"]["level"] == "urgent" and "<b>" not in a["alert"]["title"] and a["alert"]["ack_at"] is None
    assert doc.post(f"/api/messages/{me['id']}/alert", json={"level": "loud", "title": "x y"}, headers=csrf(doc)).status_code == 422

    # the patient's app shows it until acknowledged
    pend = pat.get("/api/messages/alerts/pending").json()
    assert [x["id"] for x in pend] == [a["id"]] and pend[0]["prediction"]["id"] == p["id"]
    assert doc.post(f"/api/messages/{me['id']}/{a['id']}/ack", headers=csrf(doc)).status_code == 404   # only the person alerted
    ack = pat.post(f"/api/messages/{me['id']}/{a['id']}/ack", headers=csrf(pat)).json()
    assert ack["ack_at"]
    assert pat.get("/api/messages/alerts/pending").json() == []
    msgs = doc.get(f"/api/messages/{me['id']}").json()["messages"]
    assert msgs[-1]["alert"]["ack_at"] == ack["ack_at"]
    assert "Alert" in doc.get("/api/messages/threads").json()[0]["preview"]


def test_super_admin_edits_and_deletes_any_message(client):
    sa = super_browser()
    doc = _clinician(sa, "edit.doc@example.org")
    pat = _patient(client, "edit.pat@example.org")
    me = pat.get("/api/auth/me").json()
    m = pat.post(f"/api/messages/{me['id']}", data={"body": "call me at 12345"}, headers=csrf(pat)).json()
    assert m["can_edit"] and m["can_delete"]                          # own message, just sent
    # a clinician cannot change the patient's message; the super admin can
    assert doc.patch(f"/api/messages/{me['id']}/{m['id']}", json={"body": "x"}, headers=csrf(doc)).status_code == 403
    r = sa.patch(f"/api/messages/{me['id']}/{m['id']}", json={"body": "call the clinic"}, headers=csrf(sa))
    assert r.status_code == 200 and r.json()["body"] == "call the clinic" and r.json()["edited_at"]
    msgs = pat.get(f"/api/messages/{me['id']}").json()["messages"]
    assert msgs[-1]["body"] == "call the clinic" and msgs[-1]["edited_at"]
    assert doc.delete(f"/api/messages/{me['id']}/{m['id']}", headers=csrf(doc)).status_code == 404
    assert sa.delete(f"/api/messages/{me['id']}/{m['id']}", headers=csrf(sa)).json()["deleted"]
    assert pat.get(f"/api/messages/{me['id']}").json()["messages"] == []
