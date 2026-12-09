"""Encrypted database backups: create, list, download, restore.

SQLite only (PostgreSQL deployments use the provider's backups / pg_dump). A backup is an online, consistent copy
made with SQLite's backup API, then encrypted with a key derived from SECRET_KEY (Fernet, AES-128 + HMAC), so a
downloaded file is useless without this installation's secret. Older unencrypted ``.db`` backups stay restorable.
Restoring first takes a safety backup of the current database, then copies the backup into the live database
in place, so open connections keep working.
"""
from __future__ import annotations

import re
import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from config import settings
from services.crypto import decrypt_bytes, encrypt_bytes

NAME_RE = re.compile(r"^skinfair-\d{8}-\d{6}(?:-\d+)?(-[a-z]+)?\.db(\.enc)?$")


class BackupError(Exception):
    pass


def supported() -> bool:
    return settings.DATABASE_URL.startswith("sqlite")


def _db_path() -> str:
    return settings.DATABASE_URL.replace("sqlite:///", "", 1)


def _dir() -> Path:
    d = settings.backup_dir
    d.mkdir(parents=True, exist_ok=True)
    return d


def create(tag: str = "") -> dict:
    if not supported():
        raise BackupError("Backups from the app need SQLite. With PostgreSQL use your provider's backups or pg_dump.")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    dest = _dir() / f"skinfair-{stamp}{'-' + tag if tag else ''}.db.enc"
    n = 2
    while dest.exists():   # two backups in the same second must not overwrite each other
        dest = _dir() / f"skinfair-{stamp}-{n}{'-' + tag if tag else ''}.db.enc"
        n += 1
    with tempfile.TemporaryDirectory() as tmp:
        plain = Path(tmp) / "copy.db"
        src, out = sqlite3.connect(_db_path()), sqlite3.connect(plain)
        try:
            with out:
                src.backup(out)  # consistent online copy, safe while the app is writing
        finally:
            out.close()
            src.close()
        dest.write_bytes(encrypt_bytes(plain.read_bytes(), "backup"))
    dest.chmod(0o600)
    prune()
    out = info(dest)
    if not tag:  # regular backups are also copied to the chosen folder (e.g. a Google Drive / USB / NAS folder)
        out["copy"] = copy_out(dest)
    return out


# ------------------------------------------------------------------ copies in a folder of the user's choice
def copy_dir() -> Path | None:
    from services.settings_service import get
    d = (get("backup_copy") or {}).get("dir") or ""
    return Path(d) if d else None


def check_copy_dir(d: str) -> Path:
    """The folder must be an absolute path that can be created and written to."""
    p = Path(d).expanduser()
    if not p.is_absolute():
        raise BackupError("Use a full folder path, for example /home/you/Google Drive/SkinFair backups.")
    try:
        p.mkdir(parents=True, exist_ok=True)
        probe = p / ".skinfair-write-test"
        probe.write_bytes(b"ok")
        probe.unlink()
    except OSError as e:
        raise BackupError(f"This folder cannot be written to: {e.strerror or e}") from e
    return p


def copy_out(src: Path) -> dict:
    import shutil
    from services.settings_service import get
    d = copy_dir()
    if d is None:
        return {"copied": False}
    try:
        d.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, d / src.name)
        keep = int((get("backup_copy") or {}).get("keep") or 14)
        olds = sorted(p for p in d.glob("skinfair-*.db*") if NAME_RE.match(p.name))
        for old in olds[:-keep]:
            old.unlink(missing_ok=True)
        return {"copied": True, "dir": str(d)}
    except OSError as e:
        return {"copied": False, "dir": str(d), "error": e.strerror or str(e)}


def copies() -> list[dict]:
    d = copy_dir()
    if d is None or not d.is_dir():
        return []
    return [info(p) for p in sorted(d.glob("skinfair-*.db*"), reverse=True) if NAME_RE.match(p.name)]


def restore_copy(name: str) -> dict:
    d = copy_dir()
    if d is None or not NAME_RE.match(name) or not (d / name).is_file():
        raise BackupError("Unknown backup copy")
    p = d / name
    return restore(data=p.read_bytes())


def info(p: Path) -> dict:
    st = p.stat()
    return {"name": p.name, "bytes": st.st_size, "encrypted": p.suffix == ".enc",
            "created_at": datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat(),
            "kind": "safety" if "-safety" in p.name else "upload" if "-upload" in p.name else "regular"}


def listing() -> list[dict]:
    if not settings.backup_dir.exists():
        return []
    return [info(p) for p in sorted(settings.backup_dir.glob("skinfair-*.db*"), reverse=True) if NAME_RE.match(p.name)]


def prune() -> None:
    regular = sorted(p for p in _dir().glob("skinfair-*.db*") if (m := NAME_RE.match(p.name)) and not m.group(1))
    for old in regular[:-settings.BACKUP_KEEP]:
        old.unlink(missing_ok=True)


def path(name: str) -> Path:
    if not NAME_RE.match(name):
        raise BackupError("Unknown backup")
    p = settings.backup_dir / name
    if not p.is_file():
        raise BackupError("Unknown backup")
    return p


def _plain_bytes(data: bytes, encrypted: bool) -> bytes:
    if encrypted:
        try:
            data = decrypt_bytes(data, "backup")
        except Exception as e:  # noqa: BLE001
            raise BackupError("This backup cannot be decrypted with this installation's secret key.") from e
    if not data.startswith(b"SQLite format 3\x00"):
        raise BackupError("This file is not a SkinFair database backup.")
    return data


def restore(name: str | None = None, data: bytes | None = None) -> dict:
    """Restore from a stored backup (by name) or an uploaded file. Returns the safety backup's info."""
    if not supported():
        raise BackupError("Restore needs SQLite.")
    if name is not None:
        p = path(name)
        data = _plain_bytes(p.read_bytes(), p.suffix == ".enc")
    else:
        data = _plain_bytes(data or b"", not (data or b"").startswith(b"SQLite format 3\x00"))
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp) / "restore.db"
        f.write_bytes(data)
        src = sqlite3.connect(f)
        try:
            ok = src.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            tables = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not ok or "users" not in tables:
                raise BackupError("The backup is damaged or is not a SkinFair database.")
            safety = create("safety")
            live = sqlite3.connect(_db_path())
            try:
                src.backup(live)
            finally:
                live.close()
        finally:
            src.close()
    from database import engine
    engine.dispose()  # drop pooled connections that may hold stale pages
    from services import settings_service
    settings_service.clear_cache()
    return safety
