"""Phone connection approval: a new phone (the app) that signs in waits until an administrator approves it.

- On by default ("Approve new phones" in Admin → Phones & connections); browsers and the desktop app are not affected.
- Admins and super admins are never held (nobody can be locked out); a phone approved once for an account stays approved.
- Admins of the person's clinic and every super admin get the request live (pop-up and alert on computer and phone),
  by push and e-mail; the phone is told the decision at once and carries on by itself.
"""
from __future__ import annotations

from sqlalchemy import or_
from sqlalchemy.orm import Session

from models.db_models import KnownDevice, User, UserSession
from services import settings_service

ADMINS = {"admin", "super_admin"}
# what a phone waiting for approval may still do: see who it is, wait for the decision, sign out
WAITING_PATHS = ("/auth/me", "/auth/logout", "/auth/refresh", "/auth/device-status", "/auth/providers", "/events",
                 "/auth/features", "/health")


def enabled() -> bool:
    return bool(settings_service.get("security_policy").get("approve_new_phones", True))


def needs_approval(db: Session, user: User, device_hash: str, phone: bool, method: str) -> bool:
    if not phone or not enabled() or user.role in ADMINS or method == "impersonation":
        return False
    known = db.query(KnownDevice).filter_by(user_id=user.id, device_hash=device_hash).first()
    return not (known and known.approved_at)


def admins_for(db: Session, user: User) -> list:
    q = db.query(User.id).filter(User.is_active.is_(True), or_(User.role == "super_admin",
                                                               (User.role == "admin") & (User.clinic_id == user.clinic_id)))
    return [r[0] for r in q.all()]


def notify_admins(db: Session, user: User, sess: UserSession) -> None:
    from services.auth_service import device_label
    from services.care_service import tell
    tell(db, admins_for(db, user), {"type": "device.request", "id": str(sess.id)},
         "New phone waiting for approval",
         f"{user.full_name} ({user.email}) wants to connect a phone: {device_label(sess.user_agent)}.",
         "/admin/phones", "Approve or reject", email_always=False)


def notify_user(db: Session, sess: UserSession, accepted: bool) -> None:
    from services import live_service
    live_service.publish({"type": "device.decision", "id": str(sess.id), "accepted": accepted,
                          "title": "Phone approved" if accepted else "Phone not approved",
                          "text": "You can use SkinFair now." if accepted else "Ask your clinic if you think this is a mistake."},
                         user_ids=[sess.user_id])
