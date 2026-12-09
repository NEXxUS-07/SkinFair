"""Live updates over the backup channel (long polling, for links that hold back the event stream) and the
online / offline events that keep the green dots in Messages and the admin panel up to date."""
import asyncio
import uuid
from types import SimpleNamespace


def _poll(client, auth, cid, wait=0):
    r = client.get("/api/events/poll", headers=auth, params={"cid": cid, "wait": wait})
    assert r.status_code == 200, r.text
    return r.json()["events"]


def test_poll_needs_sign_in(client):
    from tests.test_auth import browser
    assert browser().get("/api/events/poll", params={"cid": "abcdefgh1"}).status_code == 401


def test_poll_delivers_events_and_counts_as_online(client, auth):
    from services import live_service
    me = client.get("/api/auth/me", headers=auth).json()["id"]
    cid = f"t{uuid.uuid4().hex[:12]}"
    first = _poll(client, auth, cid)
    assert first[0]["type"] == "hello" and first[0]["mode"] == "poll"
    assert live_service.connected(me) >= 1 and me in live_service.online_ids()
    live_service.publish({"type": "dm.message", "thread": me, "id": "1"}, user_ids=[me])
    live_service.publish({"type": "dm.message", "thread": me, "id": "2"}, user_ids=[me])
    got = _poll(client, auth, cid, wait=3)
    assert [e["id"] for e in got if e["type"] == "dm.message"] == ["1", "2"]
    assert _poll(client, auth, cid, wait=0) == []          # nothing new
    client.delete("/api/events/poll", headers=auth, params={"cid": cid})
    assert cid not in live_service._mail


def test_presence_reaches_the_care_team(client, auth):
    """A patient opening and closing the app: staff hear "online" then "offline" at once."""
    from services import live_service
    cid = f"t{uuid.uuid4().hex[:12]}"
    _poll(client, auth, cid)                               # the admin is listening
    patient = SimpleNamespace(id=uuid.uuid4(), role="patient", clinic_id=None)
    pcid = f"p{uuid.uuid4().hex[:12]}"
    asyncio.run(live_service.poll(patient, pcid, 0))       # the patient's phone connects
    assert live_service.connected(patient.id) == 1
    ev = [e for e in _poll(client, auth, cid, wait=3) if e["type"] == "presence"]
    assert ev and ev[-1]["user"] == str(patient.id) and ev[-1]["online"] is True
    live_service.drop_mailbox(patient, pcid)               # the phone app closes
    assert live_service.connected(patient.id) == 0
    ev = [e for e in _poll(client, auth, cid, wait=3) if e["type"] == "presence"]
    assert ev and ev[-1]["user"] == str(patient.id) and ev[-1]["online"] is False
    client.delete("/api/events/poll", headers=auth, params={"cid": cid})


def test_silent_device_goes_offline_and_mailboxes_are_private(client, auth):
    import time
    from services import live_service
    a = SimpleNamespace(id=uuid.uuid4(), role="patient", clinic_id=None)
    b = SimpleNamespace(id=uuid.uuid4(), role="patient", clinic_id=None)
    asyncio.run(live_service.poll(a, "sharedcid123", 0))
    asyncio.run(live_service.poll(b, "sharedcid123", 0))   # same id from another person: their own mailbox
    assert live_service.connected(a.id) == 1 and live_service.connected(b.id) == 1
    live_service.publish({"type": "x", "secret": 1}, user_ids=[a.id])
    assert asyncio.run(live_service.poll(b, "sharedcid123", 0)) == []
    live_service.sweep(time.monotonic() + live_service.MAILBOX_IDLE_S + 1)   # both stop asking
    assert live_service.connected(a.id) == 0 and live_service.connected(b.id) == 0
