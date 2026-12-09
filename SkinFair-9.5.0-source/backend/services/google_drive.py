"""One-click backups to your own Google Drive.

Uses the same Google OAuth client as "Connect with Google" for e-mail (Admin panel -> Mail server: client ID and
secret). Connecting asks Google only for the "drive.file" permission: SkinFair can see and change only the files it
creates itself, never anything else in your Drive. Backups are the same encrypted files as local backups (useless
without this installation's secret key) and go into a "SkinFair backups" folder; the newest 10 are kept there.
"""
from __future__ import annotations

import json
import secrets
import time
import urllib.parse

import httpx
import jwt
from jwt import PyJWTError as JWTError

from config import settings
from services import crypto, settings_service
from services.google_mail import AUTH_URL, TOKEN_URL, _email_from_id_token, redirect_uri

SCOPE = "openid email https://www.googleapis.com/auth/drive.file"
API = "https://www.googleapis.com/drive/v3"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size"
FOLDER = "SkinFair backups"
KEEP = 10
_token: dict = {}


class DriveError(Exception):
    pass


def _client() -> tuple[str, str]:
    m = settings_service.get("mail")
    cid, sec = m.get("google_client_id"), crypto.decrypt(m.get("google_client_secret_enc")) if m.get("google_client_secret_enc") else None
    if not cid or not sec:
        raise DriveError("First enter your Google OAuth client ID and secret (Admin panel -> Mail server -> Connect with Google).")
    return cid, sec


def status() -> dict:
    c = settings_service.get("gdrive")
    return {"connected": bool(c.get("refresh_enc")), "email": c.get("email"), "last_upload": c.get("last_upload"),
            "last_file": c.get("last_file"), "last_error": c.get("last_error"), "client_ready": _ready()}


def _ready() -> bool:
    try:
        _client()
        return True
    except DriveError:
        return False


def start_url(admin_id: str, request_base: str) -> str:
    cid, _ = _client()
    state = jwt.encode({"p": "gdrive", "u": admin_id, "r": redirect_uri(request_base), "n": secrets.token_urlsafe(8),
                        "exp": int(time.time()) + 900}, settings.SECRET_KEY, algorithm="HS256")
    q = {"client_id": cid, "redirect_uri": redirect_uri(request_base), "response_type": "code", "scope": SCOPE,
         "access_type": "offline", "prompt": "consent", "state": state, "include_granted_scopes": "true"}
    return AUTH_URL + "?" + urllib.parse.urlencode(q)


def read_state(state: str) -> dict | None:
    try:
        d = jwt.decode(state, settings.SECRET_KEY, algorithms=["HS256"])
    except JWTError:
        return None
    return d if d.get("p") == "gdrive" else None


def finish(db, code: str, state: dict) -> str:
    cid, sec = _client()
    try:
        r = httpx.post(TOKEN_URL, timeout=20, data={"code": code, "client_id": cid, "client_secret": sec,
                                                    "redirect_uri": state["r"], "grant_type": "authorization_code"})
    except httpx.HTTPError as e:
        raise DriveError(f"Could not reach Google ({type(e).__name__}).") from e
    data = r.json()
    if r.status_code != 200:
        raise DriveError(f"Google refused: {data.get('error_description') or data.get('error') or r.status_code}.")
    if "drive.file" not in (data.get("scope") or ""):
        raise DriveError("Permission for Google Drive was not granted. Tick the Drive box on Google's page.")
    if not data.get("refresh_token"):
        raise DriveError("Google did not return a refresh token. Remove SkinFair from your Google account's "
                         "third-party access, then connect again.")
    email = _email_from_id_token(data.get("id_token")) or "your Google account"
    settings_service.set_value(db, "gdrive", {"refresh_enc": crypto.encrypt(data["refresh_token"]), "email": email,
                                              "folder_id": None}, email)
    _token.clear()
    return email


def disconnect(db, actor: str) -> None:
    settings_service.set_value(db, "gdrive", {}, actor)
    _token.clear()


def _access() -> str:
    if _token.get("exp", 0) > time.time():
        return _token["access"]
    c = settings_service.get("gdrive")
    if not c.get("refresh_enc"):
        raise DriveError("Google Drive is not connected.")
    cid, sec = _client()
    r = httpx.post(TOKEN_URL, timeout=20, data={"client_id": cid, "client_secret": sec, "grant_type": "refresh_token",
                                                "refresh_token": crypto.decrypt(c["refresh_enc"])})
    if r.status_code != 200:
        raise DriveError("Google refused the saved permission (it may have been removed). Connect Google Drive again.")
    d = r.json()
    _token.update(access=d["access_token"], exp=time.time() + int(d.get("expires_in", 3600)) - 120)
    return _token["access"]


def _h() -> dict:
    return {"Authorization": f"Bearer {_access()}"}


def _folder(db) -> str:
    c = settings_service.get("gdrive")
    if c.get("folder_id"):
        return c["folder_id"]
    q = f"name = '{FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
    r = httpx.get(f"{API}/files", headers=_h(), timeout=20, params={"q": q, "fields": "files(id)"})
    files = r.json().get("files", []) if r.status_code == 200 else []
    if files:
        fid = files[0]["id"]
    else:
        r = httpx.post(f"{API}/files", headers=_h(), timeout=20, json={"name": FOLDER, "mimeType": "application/vnd.google-apps.folder"})
        if r.status_code not in (200, 201):
            raise DriveError(f"Could not create the backup folder in Drive ({r.status_code}).")
        fid = r.json()["id"]
    settings_service.set_value(db, "gdrive", {**c, "folder_id": fid}, "automation")
    return fid


def upload(db, path) -> dict:
    """Upload one backup file into the backup folder, then keep only the newest KEEP there."""
    fid = _folder(db)
    meta = json.dumps({"name": path.name, "parents": [fid]})
    boundary = "skinfair" + secrets.token_hex(8)
    body = (f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n"
            f"--{boundary}\r\nContent-Type: application/octet-stream\r\n\r\n").encode() + path.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    r = httpx.post(UPLOAD, headers={**_h(), "Content-Type": f"multipart/related; boundary={boundary}"}, content=body, timeout=300)
    if r.status_code not in (200, 201):
        raise DriveError(f"Google Drive refused the upload ({r.status_code}).")
    out = r.json()
    lst = httpx.get(f"{API}/files", headers=_h(), timeout=20, params={
        "q": f"'{fid}' in parents and trashed = false", "orderBy": "createdTime desc", "fields": "files(id,name)", "pageSize": 100})
    for old in (lst.json().get("files", []) if lst.status_code == 200 else [])[KEEP:]:
        httpx.delete(f"{API}/files/{old['id']}", headers=_h(), timeout=20)
    return out


def backup_now(db, actor: str = "automation") -> dict:
    """Make a fresh encrypted backup and upload it. Never raises: the result says what happened."""
    from services import backup_service
    c = settings_service.get("gdrive")
    if not c.get("refresh_enc"):
        return {"skipped": True, "reason": "Google Drive is not connected"}
    try:
        b = backup_service.create()
        f = upload(db, backup_service._dir() / b["name"])
        res = {"uploaded": True, "file": b["name"], "bytes": b["bytes"], "drive_id": f.get("id")}
        settings_service.set_value(db, "gdrive", {**settings_service.get("gdrive"), "last_upload": int(time.time()),
                                                  "last_file": b["name"], "last_error": None}, actor)
    except Exception as e:  # noqa: BLE001
        res = {"uploaded": False, "error": str(e)}
        settings_service.set_value(db, "gdrive", {**settings_service.get("gdrive"), "last_error": str(e)[:300]}, actor)
    return res
