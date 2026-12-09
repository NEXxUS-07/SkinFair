"""GET /api/events: live updates for the signed-in user (Server-Sent Events, see services/live_service.py)."""
from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse
from fastapi.security.utils import get_authorization_scheme_param

from database import SessionLocal
from services import live_service
from services.auth_service import get_current_user

router = APIRouter(tags=["live"])
HEARTBEAT_S = 15   # keeps mobile networks and the internet link from closing an idle stream


def _user(request: Request):
    """Authenticate with a short-lived DB session (a stream may stay open for hours)."""
    from fastapi.security import HTTPAuthorizationCredentials
    scheme, token = get_authorization_scheme_param(request.headers.get("authorization"))
    cred = HTTPAuthorizationCredentials(scheme=scheme, credentials=token) if scheme.lower() == "bearer" and token else None
    with SessionLocal() as db:
        user = get_current_user(request, cred, db)
        db.expunge(user)
        return user


@router.get("/events")
async def events(request: Request, max_events: int = Query(0, ge=0, le=1000)):
    user = await asyncio.to_thread(_user, request)
    q = live_service.subscribe(user)

    async def stream():
        try:
            # some relays hold back the first few kilobytes of a stream: a padding comment pushes them through
            yield ":" + " " * 2048 + "\n\n"
            yield f"event: hello\ndata: {json.dumps({'type': 'hello', 'devices': live_service.connected(user.id)})}\n\n"
            sent = 0
            while True:
                try:
                    ev = await asyncio.wait_for(q.get(), timeout=HEARTBEAT_S)
                except asyncio.TimeoutError:
                    if await request.is_disconnected():
                        break
                    live_service.sweep()   # devices on the backup channel that went away: mark them offline
                    yield ": ping\n\n"
                    continue
                yield f"data: {json.dumps(ev)}\n\n"
                sent += 1
                if max_events and sent >= max_events:
                    break
        finally:
            live_service.unsubscribe(user, q)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"})


@router.get("/events/poll")
async def events_poll(request: Request, cid: str = Query(..., min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$"),
                      wait: float = Query(20, ge=0, le=25)):
    """Backup for links that hold back the event stream: answers with the events since the last call (long polling)."""
    user = await asyncio.to_thread(_user, request)
    return {"events": await live_service.poll(user, cid, wait)}


@router.delete("/events/poll", status_code=204)
async def events_poll_stop(request: Request, cid: str = Query(..., min_length=8, max_length=64)):
    user = await asyncio.to_thread(_user, request)
    live_service.drop_mailbox(user, cid)
