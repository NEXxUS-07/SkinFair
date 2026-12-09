"""Sign-in from a new country: e-mail, phone notification and a live pop-up, with "This wasn't me".

The country of the sign-in address is looked up (ipwho.is, free, no key; cached a day). Private and local addresses
(same Wi-Fi, this computer) are skipped. The first country a user signs in from is simply remembered; any later new
country triggers the alert. "This wasn't me" signs the account out everywhere and sends a password-reset e-mail.
Runs in the background, so a sign-in is never slowed down.
"""
from __future__ import annotations

import ipaddress
import logging
import threading
import time
import uuid
from datetime import timedelta

import httpx

from config import settings

log = logging.getLogger("skinfair.geo")
_cache: dict[str, tuple[float, str | None]] = {}


def country_of(ip: str | None) -> str | None:
    if not ip:
        return None
    try:
        a = ipaddress.ip_address(ip)
        if a.is_private or a.is_loopback or a.is_link_local or a.is_reserved:
            return None
    except ValueError:
        return None
    hit = _cache.get(ip)
    if hit and time.time() - hit[0] < 86400:
        return hit[1]
    country = None
    try:
        r = httpx.get(f"https://ipwho.is/{ip}", timeout=6, headers={"User-Agent": "SkinFairAI/1.0"})
        d = r.json()
        if d.get("success", True):
            country = d.get("country") or None
    except Exception as e:  # noqa: BLE001
        log.info("country lookup failed: %s", e)
    _cache[ip] = (time.time(), country)
    return country


def not_me_token(user_id) -> str:
    import jwt
    from datetime import datetime, timezone
    exp = datetime.now(timezone.utc) + timedelta(days=7)
    return jwt.encode({"sub": str(user_id), "typ": "not_me", "exp": exp}, settings.SECRET_KEY, algorithm="HS256")


def read_not_me(token: str):
    import jwt
    try:
        d = jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
        return uuid.UUID(d["sub"]) if d.get("typ") == "not_me" else None
    except Exception:  # noqa: BLE001
        return None


def check(user_id, ip: str | None, device: str) -> dict | None:
    """Remember the sign-in country; alert when it is new for this account. Returns what was done (for tests)."""
    country = country_of(ip)
    if not country:
        return None
    from database import SessionLocal
    from models.db_models import User
    with SessionLocal() as db:
        user = db.get(User, uuid.UUID(str(user_id)))
        if user is None:
            return None
        known = list(user.known_countries or [])
        if country in known:
            return {"country": country, "alert": False}
        first = not known
        user.known_countries = known + [country]
        db.commit()
        if first:
            return {"country": country, "alert": False}
        _alert(db, user, country, ip, device)
        return {"country": country, "alert": True}


def _alert(db, user, country: str, ip: str | None, device: str) -> None:
    from services import email_service, live_service, push_service
    link = f"{settings.PUBLIC_URL.rstrip('/')}/security/not-me?t={not_me_token(user.id)}"
    text = (f"Your SkinFair account was just signed in from {country} ({device}, {ip}). If this was you, there is "
            f"nothing to do. If not, open the link to sign out everywhere and set a new password.")
    try:
        email_service.send(email_service.care_email(user.email, user.full_name, "Sign-in from a new country", text,
                                                    f"/security/not-me?t={not_me_token(user.id)}", "This wasn't me",
                                                    kind="new_country"))
        live_service.publish({"type": "security.new_country", "title": "Sign-in from a new country",
                              "text": f"{country} · {device}"}, user_ids=[user.id])
        push_service.notify_users(db, [user.id], "Sign-in from a new country", f"{country} · {device}. Was it you?",
                                  {"type": "security.new_country"})
    except Exception as e:  # noqa: BLE001
        log.warning("new-country alert failed: %s (%s)", e, link[:40])


def check_in_background(user_id, ip: str | None, device: str) -> None:
    if settings.ENV == "test":
        check(user_id, ip, device)
        return
    threading.Thread(target=check, args=(user_id, ip, device), daemon=True, name="geo-alert").start()
