"""Google sign-in settings and checks.

The client ID / secret come from the environment (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) or are entered by a super
admin in Admin → Sign-in with Google (the secret is stored encrypted). Two ways to sign in:
  - browser / desktop app: the usual redirect to accounts.google.com and back (needs the client secret);
  - phone app: Android's own Google account picker returns a signed ID token, checked here with Google (needs only the
    client ID, so it works whatever internet address the clinic computer has).
"""
from __future__ import annotations

import httpx

from config import settings
from services import crypto, settings_service

TOKENINFO = "https://oauth2.googleapis.com/tokeninfo"
ISSUERS = {"accounts.google.com", "https://accounts.google.com"}


def _stored() -> dict:
    try:
        return settings_service.get("google_signin")
    except Exception:  # noqa: BLE001
        return {}


def client_id() -> str:
    return settings.GOOGLE_CLIENT_ID or _stored().get("client_id") or ""


def client_secret() -> str:
    return settings.GOOGLE_CLIENT_SECRET or crypto.decrypt(_stored().get("client_secret_enc")) or ""


def web_enabled() -> bool:
    return bool(client_id() and client_secret())


def app_enabled() -> bool:
    return bool(client_id())


def public() -> dict:
    s = _stored()
    return {"client_id": client_id(), "has_secret": bool(client_secret()), "from_environment": bool(settings.GOOGLE_CLIENT_ID),
            "web": web_enabled(), "app": app_enabled(), "updated": s.get("updated")}


class GoogleTokenError(Exception):
    pass


def verify_id_token(token: str) -> dict:
    """Check a Google ID token with Google: it must be for this app's client ID, unexpired, with a verified e-mail."""
    try:
        r = httpx.get(TOKENINFO, params={"id_token": token}, timeout=10)
    except httpx.HTTPError as e:
        raise GoogleTokenError("Could not reach Google to check the sign-in. Try again.") from e
    if r.status_code != 200:
        raise GoogleTokenError("Google did not accept this sign-in.")
    info = r.json()
    if info.get("aud") != client_id() or info.get("iss") not in ISSUERS:
        raise GoogleTokenError("This Google sign-in was made for another app.")
    if str(info.get("email_verified")).lower() != "true" or not info.get("email"):
        raise GoogleTokenError("Your Google e-mail address is not verified.")
    return {"sub": str(info["sub"]), "email": info["email"].lower(), "name": info.get("name") or "", "picture": info.get("picture")}
