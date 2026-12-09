"""Notifications kept on the server: the bell on every device, and the phone app's background check."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import Notification, User
from services.auth_service import get_current_user

router = APIRouter(prefix="/notifications", tags=["notifications"])


def _out(n: Notification) -> dict:
    return {"id": str(n.id), "kind": n.kind, "title": n.title, "text": n.text, "link": n.link, "ref": n.ref,
            "created_at": n.created_at, "read": n.read_at is not None}


@router.get("")
def mine(since: datetime | None = None, unread: bool = False, limit: int = Query(60, ge=1, le=200),
         db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    """Newest first. since: only newer ones (the phone's background check asks with the time of its last check)."""
    q = db.query(Notification).filter(Notification.user_id == me.id)
    if since:
        q = q.filter(Notification.created_at > (since if since.tzinfo else since.replace(tzinfo=timezone.utc)))
    if unread:
        q = q.filter(Notification.read_at.is_(None))
    items = q.order_by(Notification.created_at.desc()).limit(limit).all()
    count = db.query(Notification).filter(Notification.user_id == me.id, Notification.read_at.is_(None)).count()
    return {"items": [_out(n) for n in items], "unread": count, "now": datetime.now(timezone.utc)}


class ReadIn(BaseModel):
    ids: list[uuid.UUID] | None = None      # none: all of them
    refs: list[str] | None = None           # or by the event id (a live alert read on this device)


@router.post("/read")
def mark_read(body: ReadIn, db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    q = db.query(Notification).filter(Notification.user_id == me.id, Notification.read_at.is_(None))
    if body.ids is not None:
        q = q.filter(Notification.id.in_(body.ids))
    elif body.refs is not None:
        q = q.filter(Notification.ref.in_([r[:64] for r in body.refs]))
    n = q.update({Notification.read_at: datetime.now(timezone.utc)}, synchronize_session=False)
    db.commit()
    return {"marked": n}


@router.delete("")
def clear(db: Session = Depends(get_db), me: User = Depends(get_current_user)) -> dict:
    """Clear the list (the person's own notifications only)."""
    n = db.query(Notification).filter(Notification.user_id == me.id).delete(synchronize_session=False)
    db.commit()
    return {"deleted": n}


# ------------------------------------------------------------------ the phone's background check (app closed)
POLL_DAYS = 90


@router.post("/device-token")
def device_token(request: Request, me: User = Depends(get_current_user)) -> dict:
    """A key that can only read this person's notification titles, for the phone app's background check. It is tied
    to the sign-in on that phone: signing out (or an administrator ending the session) stops it at once."""
    import secrets
    from datetime import timedelta

    import jwt

    from config import settings
    from services.auth_service import ALGORITHM, current_session_id
    sid = current_session_id(request)
    if sid is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No sign-in session")
    t = datetime.now(timezone.utc)
    tok = jwt.encode({"sub": str(me.id), "sid": str(sid), "typ": "notif", "iat": int(t.timestamp()),
                      "exp": t + timedelta(days=POLL_DAYS), "jti": secrets.token_hex(8)}, settings.SECRET_KEY, algorithm=ALGORITHM)
    return {"token": tok, "days": POLL_DAYS}


def _key_user(db: Session, authorization: str) -> User:
    """The person a background key (from /device-token) belongs to; 401 when signed out or the key is wrong."""
    import jwt
    from jwt import PyJWTError as JWTError

    from config import settings
    from models.db_models import UserSession
    from services.auth_service import ALGORITHM
    try:
        data = jwt.decode(authorization.removeprefix("Bearer ").strip(), settings.SECRET_KEY, algorithms=[ALGORITHM])
        if data.get("typ") != "notif":
            raise JWTError("wrong token type")
        user = db.get(User, uuid.UUID(data["sub"]))
        sess = db.get(UserSession, uuid.UUID(data["sid"]))
    except (JWTError, ValueError, TypeError, KeyError):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated") from None
    if user is None or not user.is_active or sess is None or sess.revoked_at is not None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Signed out")
    return user


def _newer(db: Session, user: User, since: datetime | None) -> dict:
    now = datetime.now(timezone.utc)   # taken first: a row saved during the query is still "newer" next time
    q = db.query(Notification).filter(Notification.user_id == user.id, Notification.read_at.is_(None))
    if since:
        q = q.filter(Notification.created_at > (since if since.tzinfo else since.replace(tzinfo=timezone.utc)))
    items = q.order_by(Notification.created_at.desc()).limit(10).all()
    return {"items": [{"id": str(n.id), "title": n.title, "text": n.text, "link": n.link,
                       "created_at": n.created_at} for n in items], "now": now}


@router.get("/poll")
def poll(since: datetime | None = None, authorization: str = Header(""), db: Session = Depends(get_db)) -> dict:
    """For the background check only (key from /device-token): unread notifications newer than `since`."""
    return _newer(db, _key_user(db, authorization), since)


STREAM_PING_S = 25   # keeps mobile networks and the internet link from closing the idle connection


@router.get("/stream")
async def stream(request: Request, since: datetime | None = None, authorization: str = Header("")):
    """The phone app's background service: one connection that stays open and sends new notifications the moment
    they are saved (Server-Sent Events), so alerts arrive at once with the app closed. One long connection also
    costs a single request on metered internet links. The person does not show as online because of it."""
    import asyncio
    import json

    from fastapi.responses import StreamingResponse

    from database import SessionLocal
    from services import live_service

    def check():
        with SessionLocal() as db:
            u = _key_user(db, authorization)
            return u.id
    uid = await asyncio.to_thread(check)

    def newer(after):
        with SessionLocal() as db:
            u = db.get(User, uid)
            if u is None or not u.is_active:
                return None
            return _newer(db, u, after)

    q = live_service.watch(uid)

    async def gen():
        mark, first = since, True
        try:
            yield ":" + " " * 2048 + "\n\n"   # some relays hold back the first kilobytes of a stream
            while True:
                out = await asyncio.to_thread(newer, mark)
                if out is None:            # the account was switched off
                    break
                mark = out["now"]
                if out["items"] or first:
                    yield f"data: {json.dumps(out, default=lambda o: o.isoformat())}\n\n"
                    first = False
                while True:                # wait for anything sent to this person; ping while quiet
                    try:
                        await asyncio.wait_for(q.get(), timeout=STREAM_PING_S)
                        break
                    except asyncio.TimeoutError:
                        if await request.is_disconnected():
                            return
                        yield ": ping\n\n"
                await asyncio.sleep(0.3)   # the notification rows of the same action are saved by then
                while not q.empty():
                    q.get_nowait()
        finally:
            live_service.unwatch(uid, q)

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})
