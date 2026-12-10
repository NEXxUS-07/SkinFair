"""Tell every user's phone that a newer Android app is available.

The desktop app carries the newest APK. When the desktop app is updated (a new APK next to it), the server tells
all users once, by itself, at start-up; an administrator can also send it again in one click (Admin panel ->
Phone app update). Each user gets the alert on the bell, live on the phone, and as a phone notification; the
phone app then shows its "Update available" card with the Download button.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from models.db_models import User
from services import settings_service

log = logging.getLogger("skinfair.app_update")
KEY = "app_update"


def meta(apk: Path | None) -> dict | None:
    """{version, versionCode, size} of the APK this server offers, or None."""
    if not apk or not apk.is_file():
        return None
    m = {}
    side = apk.with_suffix(".json")
    if side.is_file():
        try:
            m = json.loads(side.read_text())
        except ValueError:
            m = {}
    if not m.get("version"):
        return None
    return {"version": m["version"], "version_code": m.get("versionCode"), "size": apk.stat().st_size,
            "reinstall_below": m.get("reinstallBelow")}


def status(apk: Path | None) -> dict:
    s = settings_service.get(KEY)
    m = meta(apk)
    return {"available": bool(m), "version": m and m["version"], "size": m and m["size"],
            "announced": s.get("announced"), "announced_at": s.get("at"), "sent_to": s.get("sent_to", 0)}


def announce(db: Session, apk: Path | None, actor_email: str | None = None) -> dict:
    """Alert every active user that version X of the phone app is ready. Returns {version, sent_to}."""
    m = meta(apk)
    if not m:
        return {"version": None, "sent_to": 0}
    ids = [i for (i,) in db.query(User.id).filter(User.is_active.is_(True)).all()]
    title = f"SkinFair {m['version']} is ready"
    text = "A new version of the phone app is available. Open the app and tap Download; your data stays."
    if m.get("reinstall_below"):
        text = (f"A new version of the phone app is available. It is signed with a new key: uninstall the old SkinFair app "
                f"first, then install {m['version']}. Your account and analyses stay on the server.")
    from services import care_service, push_service
    care_service.save_notifications(db, ids, {"type": "app.update", "id": m["version"]}, title, text, "/?update=1")
    try:
        from services import live_service
        live_service.publish({"type": "app.update", "id": m["version"], "title": title, "text": text}, user_ids=ids)
    except Exception as e:  # noqa: BLE001 - the saved alert reaches them anyway
        log.warning("app update live event failed: %s", e)
    try:
        push_service.notify_users(db, ids, title, text, {"type": "app.update", "version": m["version"]})
    except Exception as e:  # noqa: BLE001 - the in-app alert is already saved
        log.warning("app update push failed: %s", e)
    settings_service.set_value(db, KEY, {"announced": m["version"], "at": datetime.now(timezone.utc).isoformat(),
                                         "sent_to": len(ids)}, actor_email)
    return {"version": m["version"], "sent_to": len(ids)}


def auto_announce(db: Session, apk: Path | None) -> dict | None:
    """At start-up: the desktop app was updated with a newer APK -> tell everyone once. The first start only
    remembers the version (nobody needs an alert for the version they already have)."""
    m = meta(apk)
    if not m:
        return None
    s = settings_service.get(KEY)
    if not s.get("announced"):
        settings_service.set_value(db, KEY, {"announced": m["version"], "at": None, "sent_to": 0}, "system")
        return None
    if s.get("announced") == m["version"]:
        return None
    return announce(db, apk, "system")
