"""Audit trail: who did what, to which record, from where.

Written for security events (sign-in, lockout, password/2FA changes, admin actions) and for every access to or
change of patient data (analysis created, viewed, updated, deleted, exported; patient timeline viewed). Rows are
never updated; nothing in the app deletes them. A failure to write an audit row never breaks the request.
"""
from __future__ import annotations

import logging
import uuid

from fastapi import Request
from sqlalchemy.orm import Session

from models.db_models import AuditLog, User

log = logging.getLogger("skinfair.audit")


def _ip(request) -> str | None:
    from netutil import real_ip
    return real_ip(request) or None


def audit(db: Session, request: Request | None, action: str, user: User | None = None, *, outcome: str = "success",
          target_type: str | None = None, target_id: str | uuid.UUID | None = None, patient_ref: str | None = None,
          details: dict | None = None, actor_email: str | None = None) -> None:
    try:
        from security import request_id_var
        row = AuditLog(
            user_id=user.id if user else None, actor_email=(user.email if user else actor_email),
            action=action, outcome=outcome, target_type=target_type,
            target_id=str(target_id) if target_id is not None else None, patient_ref=patient_ref,
            ip=(_ip(request) if request else None),
            user_agent=((request.headers.get("user-agent") or "")[:200] if request else None),
            request_id=request_id_var.get(), details=details,
        )
        db.add(row)
        db.commit()
    except Exception:  # noqa: BLE001 - auditing must never fail the request
        db.rollback()
        log.exception("could not write audit row for %s", action)
        return
    try:
        from services import live_service
        live_service.on_event(db, action, outcome, user, target_type, target_id, details)
    except Exception:  # noqa: BLE001 - a live update must never fail the request
        log.exception("could not publish the live update for %s", action)
    try:
        from services import alert_service
        alert_service.on_event(db, action, outcome, user, actor_email, row.ip, row.user_agent, details)
    except Exception:  # noqa: BLE001 - an alert must never fail the request
        log.exception("could not send the alert for %s", action)
