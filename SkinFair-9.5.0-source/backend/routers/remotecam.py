"""Phone as a live camera for the desktop.

The desktop starts a session; the user's signed-in phones get a live event and open the camera. The phone sends
small preview frames (a few per second) that the desktop shows live, and the captured photo goes through the normal
analysis (POST /api/predict with remote_session=<id>), whose result is announced to the desktop.
Sessions live in memory for 30 minutes; frames are never stored on disk.
"""
from __future__ import annotations

import secrets
import threading
import time

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.responses import Response, StreamingResponse

from limiter import limiter
from models.db_models import User
from services import live_service
from services.auth_service import get_current_user

router = APIRouter(prefix="/remotecam", tags=["remote camera"])
TTL_S = 30 * 60
MAX_FRAME = 600 * 1024
_lock = threading.Lock()
_sessions: dict[str, dict] = {}


def _gc() -> None:
    now = time.time()
    for sid in [s for s, v in _sessions.items() if now - v["touched"] > TTL_S]:
        _sessions.pop(sid, None)


def get_session(sid: str, user: User) -> dict:
    with _lock:
        _gc()
        s = _sessions.get(sid)
    if s is None or s["user_id"] != str(user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This camera session has ended. Start a new one on the computer.")
    s["touched"] = time.time()
    return s


@router.post("/sessions", status_code=201)
def start(user: User = Depends(get_current_user)) -> dict:
    sid = secrets.token_urlsafe(9)
    with _lock:
        _gc()
        # one active session per user: a new one replaces the old
        for old in [k for k, v in _sessions.items() if v["user_id"] == str(user.id)]:
            _sessions.pop(old, None)
        _sessions[sid] = {"id": sid, "user_id": str(user.id), "created": time.time(), "touched": time.time(),
                          "frame": None, "n": 0, "phone": None}
    n = live_service.publish({"type": "remotecam.request", "title": "Use this phone as the camera", "session": sid}, user_ids=[user.id])
    # screens of this account with the app open right now (this computer is one of them)
    return {"id": sid, "ttl_s": TTL_S, "other_screens": max(0, n - 1)}


@router.get("/sessions/active")
def active(user: User = Depends(get_current_user)) -> dict:
    with _lock:
        _gc()
        mine = [v for v in _sessions.values() if v["user_id"] == str(user.id)]
    s = max(mine, key=lambda v: v["created"]) if mine else None
    return {"id": s["id"] if s else None}


@router.delete("/sessions/{sid}")
def stop(sid: str, user: User = Depends(get_current_user)) -> dict:
    get_session(sid, user)
    with _lock:
        _sessions.pop(sid, None)
    live_service.publish({"type": "remotecam.ended", "session": sid}, user_ids=[user.id])
    return {"ended": True}


@router.post("/{sid}/join")
def join(sid: str, request: Request, user: User = Depends(get_current_user)) -> dict:
    s = get_session(sid, user)
    s["phone"] = (request.headers.get("user-agent") or "phone")[:120]
    live_service.publish({"type": "remotecam.joined", "session": sid}, user_ids=[user.id])
    return {"joined": True}


@router.post("/{sid}/frame")
@limiter.limit("1500/minute")
async def frame(sid: str, request: Request, file: UploadFile = File(...), user: User = Depends(get_current_user)) -> dict:
    s = get_session(sid, user)
    data = await file.read(MAX_FRAME + 1)
    if len(data) > MAX_FRAME or not data.startswith(b"\xff\xd8"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Preview frames must be JPEG images under 600 KB")
    s["frame"], s["n"] = data, s["n"] + 1
    if s["n"] == 1:   # the first picture switches the computer to "live"; the video itself goes through /stream
        live_service.publish({"type": "remotecam.frame", "session": sid, "n": 1}, user_ids=[user.id])
    return {"n": s["n"]}


@router.get("/{sid}/stream")
async def stream(sid: str, request: Request, user: User = Depends(get_current_user)) -> StreamingResponse:
    """The phone's picture as a continuous MJPEG video stream (shown directly in an <img>): every new frame is
    pushed the moment it arrives, so the computer shows the phone camera smoothly instead of one picture at a time."""
    import asyncio
    s = get_session(sid, user)

    async def frames():
        last, started = -1, time.time()
        while time.time() - started < TTL_S:
            if await request.is_disconnected() or _sessions.get(sid) is not s:
                break
            n, data = s["n"], s["frame"]
            if data and n != last:
                last = n
                s["touched"] = time.time()
                yield b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(data)).encode() + b"\r\n\r\n" + data + b"\r\n"
            await asyncio.sleep(0.02)

    return StreamingResponse(frames(), media_type="multipart/x-mixed-replace; boundary=frame",
                             headers={"Cache-Control": "no-cache, no-store, no-transform", "X-Accel-Buffering": "no",
                                      "Content-Encoding": "identity"})


@router.get("/{sid}/frame.jpg")
def latest(sid: str, user: User = Depends(get_current_user)) -> Response:
    s = get_session(sid, user)
    if not s["frame"]:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No picture yet")
    return Response(s["frame"], media_type="image/jpeg", headers={"Cache-Control": "no-store", "X-Frame-Number": str(s["n"])})


@router.post("/{sid}/capture-request")
def capture_request(sid: str, user: User = Depends(get_current_user)) -> dict:
    """The desktop asks the phone to take the photo (the phone captures its sharpest frame)."""
    get_session(sid, user)
    live_service.publish({"type": "remotecam.capture", "session": sid}, user_ids=[user.id])
    return {"requested": True}


def announce_result(sid: str | None, user: User, prediction_id, predicted_class: str | None, screening: dict | None = None) -> None:
    """Called by /predict when a photo came from a phone-camera session."""
    if not sid:
        return
    with _lock:
        s = _sessions.get(sid)
    if s is None or s["user_id"] != str(user.id):
        return
    ev = {"type": "remotecam.result", "session": sid, "id": str(prediction_id) if prediction_id else None, "class": predicted_class}
    if screening:   # everyday skin photo (24-condition check) or not skin: not saved, so the result travels in the event
        ev["screening"] = {k: screening.get(k) for k in ("analysis_type", "image_type", "message", "skin_conditions",
                                                         "malignancy_risk", "image_url")}
    live_service.publish(ev, user_ids=[user.id])
