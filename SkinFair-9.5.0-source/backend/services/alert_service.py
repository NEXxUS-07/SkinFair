"""E-mail alerts to administrators about account activity (new sign-ups, lockouts, sign-ins / sign-outs).

Called from the audit log, so every event that is audited can raise an alert. Recipients come from
Admin console → Alerts; when none are set, every super admin's own address is used. Sending happens in the
background and never affects the request.
"""
from __future__ import annotations

import html
import logging
from datetime import datetime, timezone

from config import settings

log = logging.getLogger("skinfair.alerts")
_last: dict[tuple[str, str], float] = {}
THROTTLE_SECONDS = {"account_locked": 600, "failed_sign_in": 300}  # one alert per account per window

# audit action (+ outcome) -> (setting key, title)
RULES = {
    ("auth.register", "success"): ("new_user", "New account created"),
    ("admin.user_create", "success"): ("new_user", "New account created by an admin"),
    ("auth.login", "success"): ("sign_in", "Sign-in"),
    ("auth.logout", "success"): ("sign_out", "Sign-out"),
    ("auth.logout_all", "success"): ("sign_out", "Signed out on all devices"),
    ("auth.login", "failure"): ("failed_sign_in", "Failed sign-in"),
    ("admin.user_delete", "success"): ("user_deleted", "Account deleted"),
}


def recipients(db) -> list[str]:
    from models.db_models import User
    from services.settings_service import get
    listed = [r.strip().lower() for r in get("alerts").get("recipients") or [] if "@" in r]
    if listed:
        return sorted(set(listed))
    return sorted({u.email for u in db.query(User).filter(User.role == "super_admin", User.is_active.is_(True))})


def _row(label: str, value) -> str:
    return (f'<tr><td style="padding:6px 12px 6px 0;color:#6b7280">{html.escape(label)}</td>'
            f'<td style="padding:6px 0;color:#111827;font-weight:600">{html.escape(str(value or "-"))}</td></tr>')


def on_event(db, action: str, outcome: str, subject_user, actor_email: str | None, ip: str | None,
             user_agent: str | None, details: dict | None) -> None:
    from services import email_service
    from services.settings_service import get
    details = details or {}
    key_title = RULES.get((action, outcome))
    if action == "auth.login" and outcome == "failure" and details.get("reason") == "account_locked":
        key_title = ("account_locked", "Account locked after failed sign-ins")
    if not key_title:
        return
    key, title = key_title
    cfg = get("alerts")
    if not cfg.get(key):
        return
    who = subject_user.email if subject_user is not None else (details.get("email") or actor_email or "unknown")
    name = subject_user.full_name if subject_user is not None else ""
    import time
    window = THROTTLE_SECONDS.get(key)
    if window:
        now_s = time.monotonic()
        if now_s - _last.get((key, who), -1e9) < window:
            return
        _last[(key, who)] = now_s
    from services.auth_service import device_label
    when = datetime.now(timezone.utc).strftime("%d %b %Y, %H:%M UTC")
    rows = [("Account", f"{name} <{who}>" if name else who), ("When", when), ("IP address", ip),
            ("Device", device_label(user_agent) if user_agent else None)]
    if subject_user is not None:
        rows.insert(1, ("Role", subject_user.role.replace("_", " ")))
    if action == "admin.user_create":
        rows.append(("Created by", actor_email))
    if details.get("method"):
        rows.append(("Method", details["method"]))
    if details.get("reason"):
        rows.append(("Reason", str(details["reason"]).replace("_", " ")))
    link = f"{settings.PUBLIC_URL}/admin/activity"
    table = '<table style="border-collapse:collapse;font-size:14px">' + "".join(_row(k, v) for k, v in rows) + "</table>"
    body = email_service._layout(f"{title}: {who}", "Account activity in SkinFair.", ("Open the admin panel", link),
                                 body=table, footer="Change which alerts you receive in Admin panel → Alerts.")
    text = "\n".join(f"{k}: {v or '-'}" for k, v in rows) + f"\n\n{link}"
    for to in recipients(db):
        if key in ("sign_in", "sign_out") and to == who:
            continue  # nobody needs an e-mail about their own sign-in
        email_service.send(email_service.Email(to, f"[SkinFair] {title}: {who}", body, text, link, f"alert_{key}"))
