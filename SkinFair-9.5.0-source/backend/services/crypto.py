"""Symmetric encryption for secrets stored in the database (Fernet, key derived from SECRET_KEY + a purpose)."""
from __future__ import annotations

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from config import settings


def _fernet(purpose: str) -> Fernet:
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(f"{purpose}:{settings.SECRET_KEY}".encode()).digest()))


def encrypt(value: str, purpose: str = "settings") -> str:
    return _fernet(purpose).encrypt(value.encode()).decode()


def decrypt(token: str | None, purpose: str = "settings") -> str | None:
    if not token:
        return None
    try:
        return _fernet(purpose).decrypt(token.encode()).decode()
    except InvalidToken:
        return None


def encrypt_bytes(data: bytes, purpose: str) -> bytes:
    return _fernet(purpose).encrypt(data)


def decrypt_bytes(data: bytes, purpose: str) -> bytes:
    return _fernet(purpose).decrypt(data)
