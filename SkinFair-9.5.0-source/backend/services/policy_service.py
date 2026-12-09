"""Password policy, allowed sign-up domains and the breached-password check (admin console → Security).

The breach check uses the Have I Been Pwned "range" API with k-anonymity: only the first 5 characters of the
password's SHA-1 hash leave the machine, never the password. It fails open (no network → the check is skipped),
and is off in tests.
"""
from __future__ import annotations

import hashlib
import logging

from config import settings
from services import settings_service
from services.auth_service import AuthError

log = logging.getLogger("skinfair.policy")
HIBP_URL = "https://api.pwnedpasswords.com/range/"


def pwned_count(password: str, timeout: float = 3.0) -> int | None:
    """How often the password appears in known breaches; None when the service could not be reached."""
    import httpx

    digest = hashlib.sha1(password.encode()).hexdigest().upper()  # noqa: S324 - required by the HIBP API
    try:
        r = httpx.get(HIBP_URL + digest[:5], timeout=timeout, headers={"Add-Padding": "true",
                                                                       "User-Agent": "SkinFair-AI-password-check"})
        r.raise_for_status()
    except Exception as e:  # noqa: BLE001
        log.info("breach check skipped: %s", type(e).__name__)
        return None
    for line in r.text.splitlines():
        suffix, _, count = line.partition(":")
        if suffix.strip() == digest[5:]:
            return int(count.strip() or 0)
    return 0


def check_password(password: str) -> None:
    p = settings_service.get("security_policy")
    min_len = int(p.get("password_min_length", 8))
    if len(password) < min_len:
        raise AuthError(422, "weak_password", f"Password must be at least {min_len} characters long.")
    if p.get("password_require_symbol") and not any(not c.isalnum() for c in password):
        raise AuthError(422, "weak_password", "Password must contain at least one symbol (for example ! or #).")
    if p.get("breach_check", True) and settings.ENV != "test":
        n = pwned_count(password)
        if n:
            raise AuthError(422, "breached_password", f"This password has appeared in {n:,} known data breaches. "
                            "Please choose a different one.")


def check_signup_domain(email: str) -> None:
    domains = [d.lower().lstrip("@").strip() for d in settings_service.get("security_policy").get("allowed_signup_domains") or []
               if d.strip()]
    if domains and email.rsplit("@", 1)[-1].lower() not in domains:
        raise AuthError(403, "domain_not_allowed", "Sign-up is limited to these e-mail domains: " + ", ".join(domains))


def session_timeout_minutes() -> int:
    return int(settings_service.get("security_policy").get("session_timeout_minutes") or 0)
