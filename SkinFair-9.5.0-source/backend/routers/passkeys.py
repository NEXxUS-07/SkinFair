"""Passkeys (WebAuthn): sign in without a password using the device's screen lock or a security key.

A passkey is phishing-resistant and needs something you have plus your fingerprint / PIN, so it counts as
two-step verification: no extra code is asked. The relying-party ID is the site's host name, so passkeys need a
real host name (localhost or a domain), not an IP address. The challenge is kept in a short-lived signed cookie.
"""
from __future__ import annotations

import json
import secrets
import uuid
from datetime import timedelta
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, Request, Response
import jwt
from jwt import PyJWTError as JWTError
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from webauthn import (generate_authentication_options, generate_registration_options, options_to_json,
                      verify_authentication_response, verify_registration_response)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.structs import (AuthenticatorSelectionCriteria, PublicKeyCredentialDescriptor,
                                      ResidentKeyRequirement, UserVerificationRequirement)

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import Passkey, User
from services.audit_service import audit
from services.auth_service import (ALGORITHM, AuthError, Issued, check_locked, device_label, get_current_user, now,
                                   start_session)

router = APIRouter(prefix="/auth/passkeys", tags=["passkeys"])
CHALLENGE_COOKIE = "sf_wa"
TTL = timedelta(minutes=5)


def rp(request: Request) -> tuple[str, str]:
    """(rp_id, expected origin) for this request."""
    origin = request.headers.get("origin") or f"{request.url.scheme}://{request.headers.get('host', '')}"
    host = urlparse(origin).hostname or ""
    allowed = {f"{request.url.scheme}://{request.headers.get('host', '')}", settings.PUBLIC_URL.rstrip("/"),
               *settings.CORS_ORIGINS}
    if origin not in allowed:
        raise AuthError(400, "bad_origin", "Passkeys are not available from this address.")
    if not host or host.replace(".", "").isdigit() or ":" in host:
        raise AuthError(400, "passkeys_need_hostname", "Passkeys need a host name such as localhost or your domain, "
                        "not an IP address.")
    return host, origin


def _remember(response: Response, challenge: bytes, purpose: str, uid: uuid.UUID | None = None) -> None:
    tok = jwt.encode({"c": bytes_to_base64url(challenge), "p": purpose, "u": str(uid) if uid else None,
                      "exp": int((now() + TTL).timestamp())}, settings.SECRET_KEY, algorithm=ALGORITHM)
    response.set_cookie(CHALLENGE_COOKIE, tok, max_age=int(TTL.total_seconds()), httponly=True,
                        secure=settings.COOKIE_SECURE, samesite="strict", path=f"{settings.API_PREFIX}/auth/passkeys")


def _recall(request: Request, response: Response, purpose: str) -> dict:
    raw = request.cookies.get(CHALLENGE_COOKIE)
    response.delete_cookie(CHALLENGE_COOKIE, path=f"{settings.API_PREFIX}/auth/passkeys")
    try:
        data = jwt.decode(raw or "", settings.SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        raise AuthError(400, "passkey_expired", "This passkey request expired. Please try again.") from None
    if data.get("p") != purpose:
        raise AuthError(400, "passkey_expired", "This passkey request expired. Please try again.")
    return data


# ------------------------------------------------------------------ manage (signed in)
@router.get("")
def list_passkeys(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> list[dict]:
    rows = db.query(Passkey).filter(Passkey.user_id == user.id).order_by(Passkey.created_at).all()
    return [{"id": str(k.id), "name": k.name, "created_at": k.created_at, "last_used_at": k.last_used_at,
             "rp_id": k.rp_id} for k in rows]


@router.post("/register/options")
def register_options(request: Request, response: Response, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)) -> dict:
    rp_id, _ = rp(request)
    existing = db.query(Passkey).filter(Passkey.user_id == user.id, Passkey.rp_id == rp_id).all()
    opts = generate_registration_options(
        rp_id=rp_id, rp_name=settings.APP_NAME, user_name=user.email, user_id=user.id.bytes,
        user_display_name=user.full_name,
        authenticator_selection=AuthenticatorSelectionCriteria(resident_key=ResidentKeyRequirement.PREFERRED,
                                                               user_verification=UserVerificationRequirement.PREFERRED),
        exclude_credentials=[PublicKeyCredentialDescriptor(id=base64url_to_bytes(k.credential_id)) for k in existing])
    _remember(response, opts.challenge, "register", user.id)
    return json.loads(options_to_json(opts))


class RegisterIn(BaseModel):
    credential: dict
    name: str = Field("Passkey", max_length=80)


@router.post("/register/verify", status_code=201)
def register_verify(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)) -> dict:
    data = _recall(request, response, "register")
    if data.get("u") != str(user.id):
        raise AuthError(400, "passkey_expired", "This passkey request expired. Please try again.")
    rp_id, origin = rp(request)
    try:
        v = verify_registration_response(credential=body.credential, expected_challenge=base64url_to_bytes(data["c"]),
                                         expected_rp_id=rp_id, expected_origin=origin)
    except Exception as e:  # noqa: BLE001
        raise AuthError(400, "passkey_invalid", f"The passkey could not be verified ({type(e).__name__}).") from e
    name = (body.name or "").strip()[:80] or device_label(request.headers.get("user-agent"))
    k = Passkey(user_id=user.id, credential_id=bytes_to_base64url(v.credential_id),
                public_key=bytes_to_base64url(v.credential_public_key), sign_count=v.sign_count, rp_id=rp_id,
                transports=(body.credential.get("response") or {}).get("transports"), name=name)
    db.add(k)
    db.commit()
    audit(db, request, "auth.passkey_add", user, details={"name": name})
    return {"id": str(k.id), "name": k.name}


@router.delete("/{kid}", status_code=204)
def delete_passkey(kid: uuid.UUID, request: Request, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)) -> Response:
    k = db.get(Passkey, kid)
    if k is None or k.user_id != user.id:
        raise AuthError(404, "not_found", "Passkey not found")
    db.delete(k)
    db.commit()
    audit(db, request, "auth.passkey_remove", user, details={"name": k.name})
    return Response(status_code=204)


# ------------------------------------------------------------------ sign in (public)
@router.post("/login/options")
@limiter.limit("20/minute")
def login_options(request: Request, response: Response) -> dict:
    rp_id, _ = rp(request)
    opts = generate_authentication_options(rp_id=rp_id, user_verification=UserVerificationRequirement.PREFERRED)
    _remember(response, opts.challenge, "login")
    return json.loads(options_to_json(opts))


class LoginIn(BaseModel):
    credential: dict


@router.post("/login/verify")
@limiter.limit("20/minute")
def login_verify(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    from routers.auth import _auth_out
    data = _recall(request, response, "login")
    rp_id, origin = rp(request)
    cred_id = str(body.credential.get("id") or "")
    k = db.query(Passkey).filter(Passkey.credential_id == cred_id, Passkey.rp_id == rp_id).first()
    fail = AuthError(401, "passkey_invalid", "This passkey is not registered for an account here.")
    if k is None:
        audit(db, request, "auth.login", outcome="failure", details={"reason": "unknown_passkey"})
        raise fail
    user = db.get(User, k.user_id)
    if user is None or not user.is_active:
        raise AuthError(403, "account_disabled", "This account has been disabled")
    check_locked(user)
    try:
        v = verify_authentication_response(credential=body.credential, expected_challenge=base64url_to_bytes(data["c"]),
                                           expected_rp_id=rp_id, expected_origin=origin,
                                           credential_public_key=base64url_to_bytes(k.public_key),
                                           credential_current_sign_count=k.sign_count)
    except Exception as e:  # noqa: BLE001
        audit(db, request, "auth.login", user, outcome="failure", details={"reason": "passkey_invalid"})
        raise fail from e
    k.sign_count, k.last_used_at = v.new_sign_count, now()
    db.commit()
    issued: Issued = start_session(db, user, request, response, method="passkey")
    audit(db, request, "auth.login", user, details={"method": "passkey"})
    return _auth_out(user, issued)
