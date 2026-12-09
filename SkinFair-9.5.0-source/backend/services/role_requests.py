"""Clinician / researcher accounts: requested by the user, accepted or rejected by a super admin only.

The user keeps using SkinFair as a patient until a super admin decides. Super admins get the request live (pop-up
and alert on computer and phone), by push and by e-mail; the user is told the decision the same way.
"""
from __future__ import annotations

import logging

from sqlalchemy.orm import Session

from models.db_models import User

log = logging.getLogger("skinfair.roles")
LABEL = {"clinician": "clinician", "researcher": "researcher"}


def super_admins(db: Session) -> list[User]:
    return db.query(User).filter(User.role == "super_admin", User.is_active.is_(True)).all()


def notify_super_admins(db: Session, user: User) -> None:
    from services.care_service import tell
    ids = [u.id for u in super_admins(db)]
    tell(db, ids, {"type": "role.request", "id": str(user.id)},
         f"Account request: {LABEL.get(user.requested_role, user.requested_role)}",
         f"{user.full_name} ({user.email}) asks for a {LABEL.get(user.requested_role, user.requested_role)} account.",
         "/admin/requests", "Review the request", email_always=True)


def notify_user(db: Session, user: User, accepted: bool, role: str) -> None:
    from services.care_service import tell
    if accepted:
        title, text = "Your account was approved", f"You now have a {LABEL.get(role, role)} account in SkinFair."
    else:
        title, text = "Account request not approved", f"Your {LABEL.get(role, role)} account request was not approved. You can keep using SkinFair as a patient."
    tell(db, [user.id], {"type": "role.decision", "id": str(user.id), "accepted": accepted}, title, text, "/", "Open SkinFair",
         email_always=True)
