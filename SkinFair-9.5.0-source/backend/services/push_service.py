"""Push notifications to the phone app through Firebase Cloud Messaging (HTTP v1 API).

Set-up (once): a free Firebase project, an Android app with package name ai.skinfair.app whose google-services.json
is built into the APK, and a service-account key (JSON) pasted into Admin panel -> Push notifications. The key is
stored encrypted; an OAuth access token is made from it with a signed JWT (RS256) and cached for about an hour.
Without set-up every call is a no-op, so nothing else in the app depends on it.
"""
from __future__ import annotations

import base64
import json
import logging
import time
import uuid

import httpx

from services import crypto

log = logging.getLogger("skinfair.push")
TOKEN_URL = "https://oauth2.googleapis.com/token"
SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
SEND_URL = "https://fcm.googleapis.com/v1/projects/{project}/messages:send"
_token: dict = {"value": None, "exp": 0.0, "key": None}


class PushError(ValueError):
    pass


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def parse_service_account(text: str) -> dict:
    try:
        sa = json.loads(text)
    except ValueError as e:
        raise PushError("That is not a JSON file. Paste the whole service-account key file.") from e
    missing = [k for k in ("type", "project_id", "private_key", "client_email") if not sa.get(k)]
    if not isinstance(sa, dict) or sa.get("type") != "service_account" or missing:
        raise PushError("This is not a Firebase service-account key (Project settings -> Service accounts -> "
                        "Generate new private key).")
    try:
        from cryptography.hazmat.primitives import serialization
        serialization.load_pem_private_key(sa["private_key"].encode(), password=None)
    except Exception as e:  # noqa: BLE001
        raise PushError("The private key in this file cannot be read.") from e
    return sa


def config() -> dict | None:
    from services.settings_service import get
    c = get("push") or {}
    raw = crypto.decrypt(c.get("service_account_enc"), "push") if c.get("service_account_enc") else None
    return {**c, "service_account": json.loads(raw)} if raw else None


def public() -> dict:
    from services.settings_service import get
    c = get("push") or {}
    return {"configured": bool(c.get("service_account_enc")), "project_id": c.get("project_id"),
            "client_email": c.get("client_email")}


def save_service_account(db, text: str, actor: str) -> dict:
    from services.settings_service import set_value
    sa = parse_service_account(text)
    set_value(db, "push", {"service_account_enc": crypto.encrypt(json.dumps(sa), "push"), "project_id": sa["project_id"],
                           "client_email": sa["client_email"]}, actor)
    _token.update(value=None, exp=0, key=None)
    return public()


def clear(db, actor: str) -> dict:
    from services.settings_service import set_value
    set_value(db, "push", {}, actor)
    _token.update(value=None, exp=0, key=None)
    return public()


def _access_token(sa: dict) -> str:
    now = time.time()
    if _token["value"] and _token["key"] == sa["client_email"] and _token["exp"] - 60 > now:
        return _token["value"]
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    header = _b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = _b64(json.dumps({"iss": sa["client_email"], "scope": SCOPE, "aud": TOKEN_URL, "iat": int(now),
                              "exp": int(now) + 3600}).encode())
    key = serialization.load_pem_private_key(sa["private_key"].encode(), password=None)
    sig = _b64(key.sign(f"{header}.{claims}".encode(), padding.PKCS1v15(), hashes.SHA256()))
    r = httpx.post(TOKEN_URL, data={"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                                    "assertion": f"{header}.{claims}.{sig}"}, timeout=20)
    if r.status_code != 200:
        raise PushError(f"Google refused the service-account key ({r.status_code}).")
    data = r.json()
    _token.update(value=data["access_token"], exp=now + int(data.get("expires_in", 3600)), key=sa["client_email"])
    return _token["value"]


def send(token: str, title: str, body: str, data: dict | None = None) -> str:
    """Send one message. Returns 'sent' or 'gone' (the phone uninstalled the app); raises PushError otherwise."""
    cfg = config()
    if not cfg:
        raise PushError("Push notifications are not set up.")
    sa = cfg["service_account"]
    msg = {"message": {"token": token, "notification": {"title": title[:120], "body": body[:400]},
                       "data": {k: str(v) for k, v in (data or {}).items()},
                       "android": {"priority": "high", "notification": {"channel_id": "skinfair", "color": "#157F46"}}}}
    r = httpx.post(SEND_URL.format(project=sa["project_id"]), json=msg, timeout=20,
                   headers={"Authorization": f"Bearer {_access_token(sa)}"})
    if r.status_code == 200:
        return "sent"
    if r.status_code in (404, 410) or "UNREGISTERED" in r.text:
        return "gone"
    raise PushError(f"Firebase answered {r.status_code}: {r.text[:200]}")


def notify_users(db, user_ids, title: str, body: str, data: dict | None = None) -> int:
    """Push to every registered phone of these users. Never raises; returns the number of messages sent."""
    try:
        if not config():
            return 0
    except Exception:  # noqa: BLE001
        return 0
    from models.db_models import PushDevice
    ids = [uuid.UUID(str(u)) for u in user_ids if u]
    if not ids:
        return 0
    sent = 0
    for dev in db.query(PushDevice).filter(PushDevice.user_id.in_(ids)).all():
        try:
            if send(dev.token, title, body, data) == "sent":
                sent += 1
            else:
                db.delete(dev)
        except Exception as e:  # noqa: BLE001 - a failed push must never break the action that caused it
            log.warning("push to a device failed: %s", e)
    db.commit()
    return sent
