"""Maintenance mode: an admin closes the phone app (or every app) for a while.

While it is on, people see an "Under construction" screen with the admin's message and the time the app is expected
back; admins (and, if allowed, doctors) keep working. The switch reaches open apps at once (live event) and the
others when they next check (GET /api/maintenance, public: the screen also shows before sign-in).
"""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import User
from sanitize import clean_text
from services import live_service
from services.audit_service import audit
from services.auth_service import now, require_admin

router = APIRouter(tags=["maintenance"])
KEY = "maintenance"
OFF = {"on": False, "scope": "phones", "title": "", "message": "", "until": None, "allow_doctors": False,
       "started_at": None, "by": None, "style": "construction"}


def current() -> dict:
    from services.settings_service import get
    return {**OFF, **get(KEY)}


@router.get("/maintenance")
def status() -> dict:
    """Public: is the app closed for maintenance, and what should people see."""
    m = current()
    return {k: m.get(k) for k in ("on", "scope", "title", "message", "until", "allow_doctors", "started_at", "style")}


class MaintenanceIn(BaseModel):
    on: bool
    scope: Literal["phones", "everyone"] = "phones"
    title: str | None = Field(None, max_length=80)
    message: str | None = Field(None, max_length=500)
    until: datetime | None = None
    allow_doctors: bool = False
    style: Literal["construction", "upgrade", "rocket"] = "construction"


@router.put("/admin/maintenance")
def set_maintenance(body: MaintenanceIn, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)) -> dict:
    from services.settings_service import set_value
    was = current()
    value = {"on": body.on, "scope": body.scope, "allow_doctors": body.allow_doctors, "style": body.style,
             "title": clean_text(body.title or "", 80) or "We are improving SkinFair",
             "message": clean_text(body.message or "", 500, multiline=True) or
             "The app is closed for a short update. Your analyses and messages are safe. Please check again soon.",
             "until": body.until.isoformat() if body.until else None,
             "started_at": (was.get("started_at") if was.get("on") else now().isoformat()) if body.on else None,
             "by": admin.full_name if body.on else None}
    set_value(db, KEY, value, admin.email)
    audit(db, request, "admin.maintenance", admin, details={"on": body.on, "scope": body.scope})
    reached = live_service.publish({"type": "maintenance", **status()}, staff=True, everyone=True)
    return {**status(), "reached": reached}
