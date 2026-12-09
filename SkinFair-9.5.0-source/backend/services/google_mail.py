"""Send e-mail from a Gmail account with Google OAuth (no app password).

Set-up (Admin panel → Mail server → Connect with Google):
1. In Google Cloud Console create an OAuth client of type "Desktop app" (it may redirect to any local port,
   which the desktop app needs because its port changes) and paste the client ID and secret.
2. "Connect with Google" opens Google's consent page; after "Allow", Google redirects to this server with a
   one-time code, which is exchanged for a refresh token. The refresh token is stored encrypted.
3. Mail is sent through smtp.gmail.com:587 with SMTP AUTH XOAUTH2 and a short-lived access token.
"""
from __future__ import annotations

import base64
import json
import logging
import secrets
import smtplib
import threading
import time
import urllib.parse

import httpx
import jwt
from jwt import PyJWTError as JWTError

from config import settings
from services import crypto, settings_service

log = logging.getLogger("skinfair.google_mail")
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
SCOPES = "openid email https://mail.google.com/"
SMTP_HOST, SMTP_PORT, SMTP_SECURITY = "smtp.gmail.com", 587, "starttls"
_token_lock = threading.Lock()
_token: dict = {}  # {"access": str, "exp": float, "for": refresh_hash}


class GoogleMailError(Exception):
    pass


def cfg() -> dict:
    return settings_service.get("mail")


def connected() -> bool:
    c = cfg()
    return c.get("auth") == "google" and bool(c.get("google_refresh_enc")) and bool(c.get("google_email"))


def redirect_uri(request_base: str) -> str:
    """The server's own address + "/" (loopback addresses are allowed by Google for Desktop clients)."""
    return request_base.rstrip("/") + "/"


def start_url(admin_id: str, request_base: str) -> str:
    c = cfg()
    if not c.get("google_client_id") or not c.get("google_client_secret_enc"):
        raise GoogleMailError("Paste the OAuth client ID and secret first.")
    state = jwt.encode({"p": "gmail", "u": admin_id, "r": redirect_uri(request_base), "n": secrets.token_urlsafe(8),
                        "exp": int(time.time()) + 900}, settings.SECRET_KEY, algorithm="HS256")
    q = {"client_id": c["google_client_id"], "redirect_uri": redirect_uri(request_base), "response_type": "code",
         "scope": SCOPES, "access_type": "offline", "prompt": "consent", "state": state, "include_granted_scopes": "true"}
    return AUTH_URL + "?" + urllib.parse.urlencode(q)


def read_state(state: str) -> dict | None:
    try:
        d = jwt.decode(state, settings.SECRET_KEY, algorithms=["HS256"])
    except JWTError:
        return None
    return d if d.get("p") == "gmail" else None


def _email_from_id_token(id_token: str | None) -> str | None:
    if not id_token:
        return None
    try:
        payload = id_token.split(".")[1]
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        return data.get("email") if data.get("email_verified", True) else None
    except Exception:  # noqa: BLE001
        return None


def finish(db, code: str, state: dict, actor_email: str | None) -> str:
    """Exchange the one-time code; store the refresh token encrypted. Returns the connected Gmail address."""
    c = cfg()
    try:
        r = httpx.post(TOKEN_URL, timeout=20, data={
            "code": code, "client_id": c.get("google_client_id"),
            "client_secret": crypto.decrypt(c.get("google_client_secret_enc")) or "",
            "redirect_uri": state["r"], "grant_type": "authorization_code"})
    except httpx.HTTPError as e:
        raise GoogleMailError(f"Could not reach Google ({type(e).__name__}).") from e
    data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    if r.status_code != 200:
        raise GoogleMailError(f"Google refused the sign-in: {data.get('error_description') or data.get('error') or r.status_code}.")
    if not data.get("refresh_token"):
        raise GoogleMailError("Google did not return a refresh token. Remove SkinFair from your Google account's "
                              "third-party access, then connect again.")
    if "https://mail.google.com/" not in (data.get("scope") or ""):
        raise GoogleMailError("Permission to send e-mail was not granted. Tick the Gmail box on Google's page.")
    email = _email_from_id_token(data.get("id_token"))
    if not email:
        raise GoogleMailError("Google did not tell us which address was connected. Try again.")
    value = {**c, "auth": "google", "host": SMTP_HOST, "port": SMTP_PORT, "security": SMTP_SECURITY, "user": email,
             "from": f"{settings.APP_NAME} <{email}>", "google_email": email,
             "google_refresh_enc": crypto.encrypt(data["refresh_token"]), "google_connected_at": int(time.time())}
    settings_service.set_value(db, "mail", value, actor_email)
    with _token_lock:
        _token.clear()
        if data.get("access_token"):
            _token.update(access=data["access_token"], exp=time.time() + int(data.get("expires_in", 3600)) - 120,
                          key=value["google_refresh_enc"])
    return email


def access_token() -> str:
    c = cfg()
    refresh = crypto.decrypt(c.get("google_refresh_enc"))
    if not refresh:
        raise GoogleMailError("Gmail is not connected.")
    with _token_lock:
        if _token.get("key") == c.get("google_refresh_enc") and _token.get("exp", 0) > time.time():
            return _token["access"]
    try:
        r = httpx.post(TOKEN_URL, timeout=20, data={
            "client_id": c.get("google_client_id"), "client_secret": crypto.decrypt(c.get("google_client_secret_enc")) or "",
            "refresh_token": refresh, "grant_type": "refresh_token"})
    except httpx.HTTPError as e:
        raise GoogleMailError(f"Could not reach Google ({type(e).__name__}).") from e
    data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    if r.status_code != 200:
        if data.get("error") == "invalid_grant":
            raise GoogleMailError("Google ended the connection (the permission expired or was removed). Click "
                                  "\"Connect with Google\" again. Tip: set the Google Cloud app to \"In production\" "
                                  "so it does not expire every 7 days.")
        raise GoogleMailError(f"Google refused the token request: {data.get('error_description') or data.get('error')}.")
    with _token_lock:
        _token.update(access=data["access_token"], exp=time.time() + int(data.get("expires_in", 3600)) - 120,
                      key=c.get("google_refresh_enc"))
    return data["access_token"]


def xoauth2_login(server: smtplib.SMTP, email: str) -> None:
    token = access_token()
    raw = base64.b64encode(f"user={email}\x01auth=Bearer {token}\x01\x01".encode()).decode()
    code, resp = server.docmd("AUTH", "XOAUTH2 " + raw)
    if code == 334:  # error details follow; finish the exchange
        server.docmd("")
    if code != 235:
        raise smtplib.SMTPAuthenticationError(code, resp)


def disconnect(db, actor_email: str | None) -> None:
    c = cfg()
    refresh = crypto.decrypt(c.get("google_refresh_enc"))
    if refresh:
        try:
            httpx.post("https://oauth2.googleapis.com/revoke", data={"token": refresh}, timeout=10)
        except Exception:  # noqa: BLE001
            pass
    value = {**c, "auth": "smtp", "google_refresh_enc": None, "google_email": None, "google_connected_at": None}
    settings_service.set_value(db, "mail", value, actor_email)
    with _token_lock:
        _token.clear()
