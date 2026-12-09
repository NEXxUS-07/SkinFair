"""Move a clinic to a cloud server: a password-protected package of the database and the photos.

The package is a zip (database copy made with SQLite's backup API + uploads + explanations) encrypted with a key
derived from a password the super admin chooses (PBKDF2-SHA256, 390,000 rounds -> Fernet), so it opens on any
SkinFair server with that password, unlike backups, which are tied to this installation's secret key.
Only for servers with the built-in database (SQLite). Settings encrypted with this server's secret (mail password,
tokens) must be entered again on the new server.
"""
from __future__ import annotations

import base64
import io
import os
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

from config import settings
from services import backup_service

MAGIC = b"SFMOVE1\n"
ROUNDS = 390_000
DIRS = ("uploads", "explanations")


class MoveError(ValueError):
    pass


def _key(password: str, salt: bytes) -> Fernet:
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ROUNDS)
    return Fernet(base64.urlsafe_b64encode(kdf.derive(password.encode())))


def export(password: str) -> Path:
    """Writes the encrypted package to a temporary file and returns its path (the caller deletes it)."""
    if not backup_service.supported():
        raise MoveError("Moving needs the built-in database (SQLite).")
    buf = io.BytesIO()
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "skinfair.db"
        src = sqlite3.connect(backup_service._db_path())
        dst = sqlite3.connect(db)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            z.write(db, "skinfair.db")
            for d in DIRS:
                root = settings.STATIC_DIR / d
                for f in root.rglob("*") if root.exists() else []:
                    if f.is_file():
                        z.write(f, f"{d}/{f.relative_to(root).as_posix()}")
    salt = os.urandom(16)
    out = Path(tempfile.mkstemp(suffix=".sfmove")[1])
    out.write_bytes(MAGIC + salt + _key(password, salt).encrypt(buf.getvalue()))
    return out


def import_package(data: bytes, password: str) -> dict:
    """Replace this server's data with the package's (a safety backup is made first)."""
    if not data.startswith(MAGIC) or len(data) < len(MAGIC) + 17:
        raise MoveError("This is not a SkinFair move package.")
    salt = data[len(MAGIC):len(MAGIC) + 16]
    try:
        plain = _key(password, salt).decrypt(data[len(MAGIC) + 16:])
    except InvalidToken as e:
        raise MoveError("Wrong password, or the file is damaged.") from e
    with zipfile.ZipFile(io.BytesIO(plain)) as z:
        names = z.namelist()
        if "skinfair.db" not in names:
            raise MoveError("The package has no database.")
        safety = backup_service.restore(data=z.read("skinfair.db"))
        files = 0
        for n in names:
            parts = n.split("/")
            if parts[0] not in DIRS or len(parts) < 2 or ".." in parts or n.endswith("/"):
                continue
            dest = settings.STATIC_DIR / Path(*parts)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(z.read(n))
            files += 1
    return {"safety_backup": safety, "files": files}
