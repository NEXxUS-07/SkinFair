"""Live updates: every signed-in device of a user gets events the moment something changes (Server-Sent Events).

Events are small JSON objects, e.g. {"type": "prediction.create", "id": ..., "by": "Dr. A", "title": ...}.
They are published from the audit hook (services/audit_service.py), so every recorded action can update the
screens of the people concerned:
  - the owner of an analysis (on all their devices: phone and computer),
  - clinicians and admins for new analyses (review queue) and new accounts.
Nothing is stored: a device that is offline simply reloads its data when it reconnects.
"""
from __future__ import annotations

import asyncio
import logging
import threading
import uuid
from datetime import datetime, timezone

log = logging.getLogger("skinfair.live")

STAFF = {"clinician", "admin", "super_admin"}
_lock = threading.Lock()
_subs: dict[str, dict[asyncio.Queue, tuple[str, asyncio.AbstractEventLoop]]] = {}


def _presence(user, online: bool) -> None:
    """Tell the care team (and the person's other devices) that someone came online or went offline, so the green
    "online" dots change at once instead of on the next reload."""
    # doctors' status also reaches the clinic's patients ("care team online" in their messages)
    publish({"type": "presence", "user": str(user.id), "online": online, "staff": user.role in STAFF}, staff=True,
            clinic=getattr(user, "clinic_id", None), exclude=user.id, everyone=user.role in STAFF)


def subscribe(user) -> asyncio.Queue:
    q: asyncio.Queue = asyncio.Queue(maxsize=200)
    with _lock:
        d = _subs.setdefault(str(user.id), {})
        first = not d
        d[q] = (user.role, asyncio.get_running_loop(), str(getattr(user, "clinic_id", None) or ""))
    if first:
        _presence(user, True)
    return q


def unsubscribe(user, q: asyncio.Queue) -> None:
    with _lock:
        d = _subs.get(str(user.id), {})
        d.pop(q, None)
        last = not d
        if last:
            _subs.pop(str(user.id), None)
    if last:
        _presence(user, False)


# ---- backup channel for links that hold back a stream (some internet relays deliver it in batches): the app asks
# again and again (long polling); each answer is complete, so it passes any proxy. A mailbox is a subscription
# like a stream's, kept while the device keeps asking and dropped after MAILBOX_IDLE_S of silence.
MAILBOX_IDLE_S = 45   # a poll waits up to 25 s; 45 s leaves room for a slow internet link before "offline"
_mail: dict[str, tuple] = {}   # client id -> (user, queue, last poll time)


def sweep(now: float | None = None) -> None:
    """Drop mailboxes of devices that stopped asking (called by every stream heartbeat and every poll)."""
    import time
    now = time.monotonic() if now is None else now
    with _lock:
        old = [(cid, u, q) for cid, (u, q, t) in _mail.items() if now - t > MAILBOX_IDLE_S]
        for cid, _, _ in old:
            _mail.pop(cid, None)
    for _, u, q in old:
        unsubscribe(u, q)


_sweeper = None


def _start_sweeper() -> None:
    """Every few seconds, mark devices on the backup channel that stopped asking as offline."""
    global _sweeper
    if _sweeper is not None:
        return
    import time

    def loop():
        while True:
            time.sleep(5)
            try:
                sweep()
            except Exception:  # never let the sweeper die
                log.exception("live sweep failed")
    _sweeper = threading.Thread(target=loop, name="live-sweeper", daemon=True)
    _sweeper.start()


async def poll(user, cid: str, wait: float) -> list[dict]:
    """Events for this device since its last poll; waits up to `wait` seconds for the first one."""
    import time
    now = time.monotonic()
    sweep(now)
    with _lock:
        box = _mail.get(cid)
        if box and box[0].id != user.id:     # a client id belongs to one person only
            box = None
            cid = f"{cid}-{user.id}"
            box = _mail.get(cid)
    if box is None:
        _start_sweeper()
        q = subscribe(user)
        with _lock:
            _mail[cid] = (user, q, now)
        return [{"type": "hello", "devices": connected(user.id), "mode": "poll"}]
    u, q, _ = box
    with _lock:   # the device is alive as of this ask (not as of the answer: a closed app's last ask still waits)
        if cid in _mail:
            _mail[cid] = (u, q, now)
    out: list[dict] = []
    try:
        out.append(await asyncio.wait_for(q.get(), timeout=wait))
        while not q.empty() and len(out) < 100:
            out.append(q.get_nowait())
    except asyncio.TimeoutError:
        pass
    return out


def drop_mailbox(user, cid: str) -> None:
    with _lock:
        box = _mail.pop(cid, None)
    if box and box[0].id == user.id:
        unsubscribe(box[0], box[1])


def connected(user_id) -> int:
    with _lock:
        return len(_subs.get(str(user_id), {}))


def online_ids() -> set[str]:
    """Users with at least one device connected for live updates right now."""
    with _lock:
        return {uid for uid, d in _subs.items() if d}


# ---- watchers: the phone app's background service listens for its person's events without counting as "online"
_watch: dict[str, dict[asyncio.Queue, asyncio.AbstractEventLoop]] = {}


def watch(user_id) -> asyncio.Queue:
    q: asyncio.Queue = asyncio.Queue(maxsize=50)
    with _lock:
        _watch.setdefault(str(user_id), {})[q] = asyncio.get_running_loop()
    return q


def unwatch(user_id, q: asyncio.Queue) -> None:
    with _lock:
        d = _watch.get(str(user_id), {})
        d.pop(q, None)
        if not d:
            _watch.pop(str(user_id), None)


def wake(user_ids) -> int:
    """Nudge only the phones' alert streams of these people (a notification was saved for them). Thread-safe."""
    ids = {str(u) for u in user_ids if u}
    with _lock:
        targets = [(q, loop) for uid in ids for q, loop in _watch.get(uid, {}).items()]
    for q, loop in targets:
        try:
            loop.call_soon_threadsafe(_deliver, q, {"type": "notify"})
        except RuntimeError:
            pass
    return len(targets)


def _deliver(q: asyncio.Queue, event: dict) -> None:
    try:
        q.put_nowait(event)
    except asyncio.QueueFull:  # a stuck client: drop rather than grow without bound
        pass


def publish(event: dict, user_ids=(), staff: bool = False, clinic=None, exclude=None, everyone: bool = False) -> int:
    """Send `event` to the given users and (optionally) every connected clinician/admin, of `clinic` when given
    (super admins always); `everyone`: also every other connected person of that clinic. Thread-safe."""
    event = {**event, "at": datetime.now(timezone.utc).isoformat()}
    ids = {str(u) for u in user_ids if u}
    cl = str(clinic) if clinic else ""
    skip = str(exclude) if exclude else None

    def staff_ok(role, sub_clinic):
        return (staff and role in STAFF and (not cl or role == "super_admin" or sub_clinic == cl)) or \
            (everyone and (not cl or sub_clinic == cl))
    with _lock:
        targets = [(q, loop) for uid, d in _subs.items() for q, (role, loop, sub_clinic) in d.items()
                   if uid != skip and (uid in ids or staff_ok(role, sub_clinic))]
        targets += [(q, loop) for uid in ids if uid != skip for q, loop in _watch.get(uid, {}).items()]
    for q, loop in targets:
        try:
            loop.call_soon_threadsafe(_deliver, q, event)
        except RuntimeError:  # loop closed
            pass
    return len(targets)


PREDICTION_EVENTS = {"prediction.create": "New analysis", "prediction.update": "Analysis updated",
                     "prediction.delete": "Analysis deleted", "prediction.review": "Doctor review"}


def on_event(db, action: str, outcome: str, user, target_type: str | None, target_id, details: dict | None) -> None:
    """Called for every audit record."""
    if outcome != "success":
        return
    details = details or {}
    if action in PREDICTION_EVENTS:
        owner = None
        if target_id and action != "prediction.delete":
            from models.db_models import Prediction
            try:
                p = db.get(Prediction, uuid.UUID(str(target_id)))
                owner = p.user_id if p else None
            except (ValueError, TypeError):
                owner = None
        ev = {"type": action, "title": PREDICTION_EVENTS[action], "id": str(target_id) if target_id else None,
              "by": getattr(user, "full_name", None), "by_id": str(user.id) if user else None,
              "class": details.get("predicted_class") or details.get("model"), "status": details.get("to")}
        publish(ev, user_ids=[owner, user.id if user else None], staff=action == "prediction.create",
                clinic=getattr(user, "clinic_id", None))
    elif action == "auth.register":
        publish({"type": "user.created", "title": "New account", "email": getattr(user, "email", None)}, staff=True,
                clinic=getattr(user, "clinic_id", None))
    elif action in ("admin.delete_patient_records",):
        publish({"type": "records.deleted", "title": "Patient records deleted"}, staff=True,
                user_ids=[user.id] if user else ())
