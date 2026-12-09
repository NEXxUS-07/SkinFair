"""Two-factor authentication with authenticator apps (TOTP, RFC 6238: SHA-1, 6 digits, 30-second steps).

* The shared secret is encrypted at rest (Fernet, key derived from SECRET_KEY).
* A code is accepted for the current step +/- 1 (clock drift) and each step can be used only once (replay).
* 10 single-use recovery codes are shown once; only their SHA-256 hashes are stored.
* After the password check, sign-in continues with a short-lived "MFA token" (5 min) until a code is verified.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import io
import secrets
import struct
import time
import uuid
from datetime import timedelta
from urllib.parse import quote

from cryptography.fernet import Fernet, InvalidToken
import jwt
from jwt import PyJWTError as JWTError

from config import settings

STEP, DIGITS, WINDOW = 30, 6, 1
MFA_TTL = timedelta(minutes=5)
ISSUER = settings.APP_NAME


def _fernet() -> Fernet:
    key = hashlib.sha256(("totp:" + settings.SECRET_KEY).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt(secret: str) -> str:
    return _fernet().encrypt(secret.encode()).decode()


def decrypt(token: str | None) -> str | None:
    if not token:
        return None
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken:
        return None


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _hotp(secret: str, counter: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    o = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[o:o + 4])[0] & 0x7FFFFFFF) % 10 ** DIGITS
    return str(code).zfill(DIGITS)


def current_code(secret: str, at: float | None = None) -> str:
    return _hotp(secret, int((at or time.time()) // STEP))


def verify_code(secret: str, code: str, last_step: int | None, at: float | None = None) -> int | None:
    """Return the matched time step (to store for replay protection) or None."""
    code = (code or "").replace(" ", "").strip()
    if not (code.isdigit() and len(code) == DIGITS):
        return None
    now = int((at or time.time()) // STEP)
    for step in range(now - WINDOW, now + WINDOW + 1):
        if last_step is not None and step <= last_step:
            continue  # this or an earlier code was already used
        if hmac.compare_digest(_hotp(secret, step), code):
            return step
    return None


def otpauth_uri(secret: str, email: str) -> str:
    label = quote(f"{ISSUER}:{email}")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(ISSUER)}&algorithm=SHA1&digits={DIGITS}&period={STEP}"


def qr_svg(uri: str) -> str:
    import segno

    buf = io.BytesIO()
    segno.make(uri, error="m").save(buf, kind="svg", scale=5, border=2, dark="#111714", light="#ffffff", xmldecl=False)
    return buf.getvalue().decode()


# ------------------------------------------------------------------ recovery codes
def _hash(code: str) -> str:
    return hashlib.sha256(code.replace("-", "").replace(" ", "").lower().encode()).hexdigest()


def new_recovery_codes(n: int = 10) -> tuple[list[str], list[str]]:
    codes = [f"{secrets.token_hex(3)}-{secrets.token_hex(3)}" for _ in range(n)]
    return codes, [_hash(c) for c in codes]


def use_recovery_code(hashes: list[str] | None, code: str) -> list[str] | None:
    """Return the remaining hashes when the code is valid (consuming it), else None."""
    h = _hash(code or "")
    if not hashes or h not in hashes:
        return None
    return [x for x in hashes if x != h]


# ------------------------------------------------------------------ MFA challenge token
def mfa_token(user_id: uuid.UUID, method: str) -> str:
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc)
    return jwt.encode({"sub": str(user_id), "typ": "mfa", "method": method, "iat": int(now.timestamp()),
                       "exp": now + MFA_TTL, "jti": secrets.token_hex(8)}, settings.SECRET_KEY, algorithm="HS256")


def read_mfa_token(token: str) -> tuple[uuid.UUID, str] | None:
    try:
        data = jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
        if data.get("typ") != "mfa":
            return None
        return uuid.UUID(data["sub"]), data.get("method", "password")
    except (JWTError, ValueError, KeyError, TypeError):
        return None
