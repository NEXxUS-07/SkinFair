"""Transactional e-mail: SMTP (Gmail app password, Brevo, Resend, Mailgun…) with a local outbox fallback.

* ``SMTP_HOST`` set   -> messages are sent with smtplib (STARTTLS, implicit TLS or plain, see ``SMTP_SECURITY``).
* ``SMTP_HOST`` empty -> messages are written to ``DATA_DIR/outbox`` (``.html`` + ``index.json``) and the main
  link is logged, so sign-up, verification and password reset work in development without an e-mail account.

Sending runs in a background thread so API requests never wait for the SMTP server.
"""
from __future__ import annotations

import base64
import html
import json
import logging
import os
import smtplib
import ssl
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formataddr, make_msgid, parseaddr

from config import settings

log = logging.getLogger("skinfair.email")
_outbox_lock = threading.Lock()
BRAND = "#16A34A"


@dataclass
class Email:
    to: str
    subject: str
    html: str
    text: str
    link: str | None = None   # main call-to-action link (logged in dev mode)
    kind: str = "generic"
    images: list = field(default_factory=list)   # inline photos [(cid, bytes, subtype)] for the ID cards


# ------------------------------------------------------------------ layout
EMBER = "#2F54D6"      # 9.12: the blue of the new navy app icon (was ember orange #FF4F1A)
ICON_CID = "sf-icon@skinfair"
_ICON = Path(__file__).resolve().parents[1] / "email_art" / "icon.png"
HEADER_CID = "sf-header@skinfair"
_ART = Path(__file__).resolve().parents[1] / "email_art" / "header.gif"


def _with_art(e: Email) -> Email:
    """Attach the animated header (backend/email_art/header.gif, made by tools/make_email_art.py) when the e-mail
    shows it. Missing file: the header's dark background and alt text still show."""
    if f"cid:{HEADER_CID}" in e.html and not any(c == HEADER_CID for c, _, _ in e.images) and _ART.is_file():
        e.images = [*e.images, (HEADER_CID, _ART.read_bytes(), "gif")]
    if f"cid:{ICON_CID}" in e.html and not any(c == ICON_CID for c, _, _ in e.images) and _ICON.is_file():
        e.images = [*e.images, (ICON_CID, _ICON.read_bytes(), "png")]
    return e


AVATAR_CID = "sf-avatar@skinfair"


def _sender_line(c, photo: bool = False) -> str:
    """One compact line: who sent it (small round profile photo or initials, name, role, clinic, ID). 9.11: the
    photo pops in gently (mail apps that do not animate just show it; off for people who reduce motion)."""
    from services import email_cards
    if c is None:
        return ""
    bits = " &middot; ".join(html.escape(x) for x in (c.role, c.clinic, c.code) if x)
    face = (f'<img class="sf-av" src="cid:{AVATAR_CID}" width="36" height="36" alt="{html.escape(c.name)}" '
            f'style="display:block;width:36px;height:36px;border-radius:999px;object-fit:cover;border:2px solid {EMBER}">'
            if photo else
            f'<div class="sf-av" style="width:36px;height:36px;line-height:36px;border-radius:999px;background:{EMBER};color:#fff;'
            f'font-weight:800;font-size:13px;text-align:center">{html.escape(email_cards._initials(c.name))}</div>')
    return (f'<table cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 14px"><tr>'
            f'<td style="width:40px;vertical-align:middle">{face}</td>'
            f'<td style="padding-left:10px;font-size:13px;line-height:1.35;color:#64748B">Sent by <b style="color:#0F172A">'
            f'{html.escape(c.name)}</b><br>{bits}</td></tr></table>')


def _avatar_image(c) -> list[tuple[str, bytes, str]]:
    """The sender's photo as one small inline image (made 96 px so the e-mail stays light)."""
    if c is None or not c.photo:
        return []
    try:
        import io
        from PIL import Image
        im = Image.open(io.BytesIO(c.photo)).convert("RGB")
        w, h = im.size
        side = min(w, h)
        im = im.crop(((w - side) // 2, (h - side) // 2, (w + side) // 2, (h + side) // 2)).resize((96, 96))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=82)
        return [(AVATAR_CID, buf.getvalue(), "jpeg")]
    except Exception:  # noqa: BLE001 - a bad photo only means initials
        return []


def quote_html(text: str | None) -> str:
    """The message itself, quoted, so it can be read straight from the e-mail."""
    if not text:
        return ""
    t = html.escape(text.strip()[:1500]).replace("\n", "<br>")
    return (f'<div style="margin:14px 0 4px;padding:12px 14px;border-left:3px solid {EMBER};background:#EEF3FF;'
            f'border-radius:0 10px 10px 0;font-size:15px;line-height:1.55;color:#0F172A">{t}</div>')


def _layout(title: str, intro: str, button: tuple[str, str] | None = None, body: str = "", footer: str = "",
            cards: tuple[str, str] | None = None, tag: str = "") -> str:
    """9.10 compact SkinFair e-mail: a slim header (name + what it is), the title, who sent it, the message, the
    patient line, one button and a one-line footer. Readable at a glance on a phone."""
    btn = ""
    if button and _local(button[1]):  # a desktop-app link (127.0.0.1) cannot open from a mail app: leave it out
        button = None
    if button:
        label, url = button
        btn = (f'<table cellpadding="0" cellspacing="0" role="presentation" style="margin:18px 0 4px"><tr>'
               f'<td style="border-radius:999px;background:{EMBER}"><a href="{html.escape(url, quote=True)}" '
               f'style="display:inline-block;padding:11px 22px;color:#fff;text-decoration:none;font-weight:700;font-size:14px">'
               f'{html.escape(label)} &rarr;</a></td></tr></table>')
    sender, patient = cards if cards else (_sender_line(_care_team()), "")
    app = html.escape(settings.APP_NAME)
    pill = (f'<span style="float:right;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;'
            f'color:#9DB6FF">{html.escape(tag)}</span>') if tag else ""
    return f"""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<style>
@keyframes sf-pop{{0%{{transform:scale(.6);opacity:0}}70%{{transform:scale(1.08);opacity:1}}100%{{transform:scale(1)}}}}
@keyframes sf-ring{{0%{{box-shadow:0 0 0 0 rgba(47,84,214,.45)}}100%{{box-shadow:0 0 0 8px rgba(47,84,214,0)}}}}
.sf-av{{animation:sf-pop .6s cubic-bezier(.16,1,.3,1) both,sf-ring 1.8s .6s ease-out 2}}
@keyframes sf-logo{{0%{{transform:scale(.7) rotate(-8deg);opacity:0}}100%{{transform:none;opacity:1}}}}
.sf-logo{{animation:sf-logo .7s cubic-bezier(.34,1.56,.64,1) both}}
@media (prefers-reduced-motion:reduce){{.sf-av,.sf-logo{{animation:none}}}}
</style></head>
<body style="margin:0;background:#F1F1F1;font-family:{_font()};color:#0F172A">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="padding:18px 8px"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" role="presentation" style="max-width:560px;width:100%;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #E5E7EB">
<tr><td style="background:#0B1122;background-image:linear-gradient(180deg,#22304F,#0B1122 60%,#000);padding:11px 22px;font-size:15px;font-weight:800;color:#fff">{pill}<img class="sf-logo" src="cid:{ICON_CID}" width="22" height="22" alt="" style="vertical-align:-6px;border-radius:5px;margin-right:8px;border:0">{app}</td></tr>
<tr><td style="padding:20px 22px 6px">
<h1 style="font-size:19px;line-height:1.3;margin:0 0 14px;color:#0F172A;font-weight:800">{html.escape(title)}</h1>
{sender}
<p style="font-size:14px;line-height:1.6;color:#334155;margin:0">{intro}</p>
{body}{patient}{btn}
</td></tr>
<tr><td style="padding:12px 22px 18px">
<p style="font-size:11px;line-height:1.5;color:#94A3B8;margin:0;border-top:1px solid #F1F5F9;padding-top:12px">{footer or
    "You received this e-mail because of activity on your " + app + " account."} &middot; {datetime.now(timezone.utc):%d %b %Y, %H:%M} UTC</p>
</td></tr></table></td></tr></table></body></html>"""


def _font() -> str:
    from services import email_cards
    return email_cards.FONT


def _care_team():
    from services import email_cards
    return email_cards.sender_card(None, None)


def _text(*parts: str) -> str:
    return "\n\n".join(p for p in parts if p)


# ------------------------------------------------------------------ templates
def verification_email(to: str, name: str, link: str) -> Email:
    hours = settings.VERIFY_TOKEN_EXPIRE_HOURS
    return Email(to, f"Verify your e-mail for {settings.APP_NAME}",
                 _layout("Confirm your e-mail address", f"Hi {html.escape(name)}, please confirm this is your e-mail address "
                         f"to activate your account. The link is valid for {hours} hours.", ("Verify e-mail", link)),
                 _text(f"Hi {name},", f"Confirm your e-mail address (valid for {hours} hours):", link), link, "verify_email")


def reset_email(to: str, name: str, link: str, code: str | None = None) -> Email:
    mins = settings.RESET_TOKEN_EXPIRE_MINUTES
    if code:  # code typed into the app; the link is added only when it can open from a mail app
        box = (f'<p style="margin:24px 0;font-size:34px;font-weight:800;letter-spacing:8px;color:#111827">{code}</p>'
               f'<p style="font-size:14px;color:#374151">In SkinFair, enter this code on the <b>Forgot password</b> '
               f'screen and choose a new password. It works once and expires in {mins} minutes.</p>')
        return Email(to, f"{code} is your {settings.APP_NAME} password reset code",
                     _layout("Reset your password", f"Hi {html.escape(name)}, we received a request to reset your password.",
                             None if _local(link) else ("Or reset it in the browser", link), box,
                             footer="If you did not request this, you can ignore this e-mail; your password stays the same."),
                     _text(f"Hi {name},", f"Your password reset code: {code} (single use, valid for {mins} minutes).",
                           "Enter it in SkinFair on the Forgot password screen.",
                           "If you did not request this, ignore this e-mail."), link, "reset_password")
    return Email(to, f"Reset your {settings.APP_NAME} password",
                 _layout("Reset your password", f"Hi {html.escape(name)}, we received a request to reset your password. "
                         f"The link works once and expires in {mins} minutes.", ("Choose a new password", link),
                         footer="If you did not request this, you can ignore this e-mail; your password stays the same."),
                 _text(f"Hi {name},", f"Reset your password (single use, valid for {mins} minutes):", link,
                       "If you did not request this, ignore this e-mail."), link, "reset_password")


def welcome_email(to: str, name: str) -> Email:
    return Email(to, f"Welcome to {settings.APP_NAME}: your account is ready",
                 _layout("Account created successfully", f"Hi {html.escape(name)}, your {settings.APP_NAME} account "
                         f"({html.escape(to)}) was created and you are signed in. You can now analyse skin photos, "
                         "keep a history and print reports."),
                 _text(f"Hi {name},", f"Your {settings.APP_NAME} account ({to}) was created successfully."),
                 None, "welcome")


def password_changed_email(to: str, name: str) -> Email:
    link = f"{settings.PUBLIC_URL}/forgot-password"
    return Email(to, "Your password was changed",
                 _layout("Your password was changed", f"Hi {html.escape(name)}, the password of your account was just changed "
                         "and every other device was signed out. If this was not you, reset your password now.",
                         ("Reset password", link)),
                 _text(f"Hi {name},", "Your password was changed. If this was not you, reset it:", link), link, "password_changed")


def _local(url: str) -> bool:
    """Links to the desktop app (127.0.0.1 / localhost) cannot be opened from a mail app on another device."""
    host = (urlparse(url).hostname or "").lower()
    return host in ("127.0.0.1", "localhost", "::1") or host.endswith(".local")


def login_alert_email(to: str, name: str, device: str, ip: str | None, when: datetime) -> Email:
    rows = "".join(f'<tr><td style="padding:6px 0;color:#6b7280;width:110px">{k}</td><td style="padding:6px 0;font-weight:600">'
                   f'{html.escape(v)}</td></tr>' for k, v in
                   (("Device", device), ("IP address", ip or "unknown"), ("Time", when.strftime("%d %b %Y, %H:%M UTC"))))
    return Email(to, f"Signed in to {settings.APP_NAME} successfully",
                 _layout("You signed in successfully", f"Hi {html.escape(name)}, you just signed in to your "
                         f"{settings.APP_NAME} account.", None,
                         f'<table style="font-size:14px;margin-top:8px">{rows}</table>'
                         '<p style="font-size:14px;color:#374151">If this was not you, open SkinFair, change your '
                         'password and sign out other devices in Settings &rarr; Security.</p>'),
                 _text(f"Hi {name},", f"You signed in to {settings.APP_NAME} successfully: {device}, IP {ip or 'unknown'}, "
                       f"{when.strftime('%d %b %Y, %H:%M UTC')}.",
                       "Not you? Open SkinFair, change your password and sign out other devices (Settings -> Security)."),
                 None, "login_alert")


def security_notice_email(to: str, name: str, title: str, text: str, sender_id=None, prediction_id=None) -> Email:
    if prediction_id:   # about a case (e.g. assigned to this doctor): open the case, with both ID cards
        link = f"{settings.PUBLIC_URL}/report/{prediction_id}"
        cards, images = _cards(sender_id, None, prediction_id, to, title)
        return Email(to, title, _layout(title, f"Hi {html.escape(name)}, {html.escape(text)}", ("Open the case", link), cards=cards,
                                        footer="Keep this e-mail private: it identifies a patient."),
                     _text(f"Hi {name},", text, link), link, "case", images)
    link = f"{settings.PUBLIC_URL}/settings?tab=security"
    return Email(to, title, _layout(title, f"Hi {html.escape(name)}, {html.escape(text)}", ("Review security settings", link),
                                    footer="If you did not make this change, reset your password and contact your administrator."),
                 _text(f"Hi {name},", text, link), link, "security_notice")


def _cards(sender_id=None, patient_id=None, prediction_id=None, to: str = "", topic: str = ""):
    """ID cards plus an "About this e-mail" summary (sender, recipient, time, patient, topic)."""
    from services import email_cards
    s, p, images, sc, pc = email_cards.build(sender_id, patient_id, prediction_id)
    if not s:
        return None, []
    patient = ""
    if pc is not None:
        cond = next((v for k, v in pc.rows if k == "Condition"), "")
        bits = " &middot; ".join(html.escape(x) for x in (pc.code, cond) if x)
        patient = (f'<p style="margin:14px 0 0;padding:9px 12px;background:#F8FAFC;border-radius:10px;font-size:13px;color:#475569">'
                   f'Patient: <b style="color:#0F172A">{html.escape(pc.name)}</b>{" &middot; " + bits if bits else ""}</p>')
    images = _avatar_image(sc)                 # 9.11: one small profile photo (or initials), nothing else
    return (_sender_line(sc, photo=bool(images)), patient), images


def care_email(to: str, name: str, title: str, text: str, path: str, button: str, kind: str = "care",
               sender_id=None, patient_id=None, prediction_id=None, quote: str | None = None) -> Email:
    """Appointments, messages and case updates: who sent it, the message itself (quote, 9.10), the patient it is
    about and a link to reply in the app."""
    link = f"{settings.PUBLIC_URL}{path}"
    cards, images = _cards(sender_id, patient_id, prediction_id, to, title)
    intro = f"Hi {html.escape(name)}, {html.escape(text)}" if not quote else f"Hi {html.escape(name)},"
    tag = "Message" if quote else "Update"
    return Email(to, title, _layout(title, intro, (button, link), body=quote_html(quote), cards=cards, tag=tag,
                                    footer="Reply in SkinFair. Keep this e-mail private: it may identify a patient."),
                 _text(f"Hi {name},", f'"{quote.strip()}"' if quote else text, link), link, kind, images)


def consult_email(to: str, name: str, clinician: str, link: str, expires: str, password: bool, sender_id=None) -> Email:
    """A specialist is asked for an opinion. Only the link: no photo or medical details in the e-mail."""
    title = "A colleague asks for your opinion"
    intro = (f"Hi {html.escape(name or 'doctor')}, {html.escape(clinician)} has sent you a skin case to review in "
             f"{html.escape(settings.APP_NAME)}. Open the link to see the photos and send your opinion (no account needed). "
             f"The link works until {html.escape(expires)}." + (" You will need the password they give you separately." if password else ""))
    cards, images = _cards(sender_id, to=to, topic=title) if sender_id else (None, [])
    return Email(to, title, _layout(title, intro, ("Open the case", link), cards=cards,
                                    footer="Medical details are never sent by e-mail. If you did not expect this, you can ignore it."),
                 _text(f"Hi {name or 'doctor'},", f"{clinician} asks for your opinion on a skin case.", link), link, "consult", images)


def login_code_email(to: str, name: str, code: str, minutes: int) -> Email:
    box = (f'<p style="margin:24px 0;font-size:34px;font-weight:700;letter-spacing:10px;font-family:monospace;'
           f'background:#F3F7F5;border-radius:16px;padding:16px;text-align:center">{html.escape(code)}</p>')
    return Email(to, f"Your {settings.APP_NAME} sign-in code: {code}",
                 _layout("Your sign-in code", f"Hi {html.escape(name)}, enter this code to finish signing in. It expires in "
                         f"{minutes} minutes and works once.", None, box +
                         '<p style="font-size:14px;color:#374151">If you did not try to sign in, someone may know your '
                         'password: change it now.</p>'),
                 _text(f"Hi {name},", f"Your sign-in code is {code} (valid {minutes} minutes).",
                       "If you did not try to sign in, change your password."), None, "login_code")


def account_locked_email(to: str, name: str, minutes: int) -> Email:
    link = f"{settings.PUBLIC_URL}/forgot-password"
    return Email(to, "Your account was temporarily locked",
                 _layout("Too many failed sign-in attempts", f"Hi {html.escape(name)}, after {settings.LOCKOUT_THRESHOLD} "
                         f"failed attempts your account is locked for {minutes} minutes. If this was not you, reset your "
                         "password.", ("Reset password", link)),
                 _text(f"Hi {name},", f"Your account is locked for {minutes} minutes after repeated failed sign-ins.",
                       f"Reset your password: {link}"), link, "account_locked")


def follow_up_email(to: str, name: str, items: list[dict]) -> Email:
    link = f"{settings.PUBLIC_URL}/timeline"
    rows = "".join(
        f'<tr><td style="padding:8px 0;border-bottom:1px solid #f1f5f9">{html.escape(i["patient"])}</td>'
        f'<td style="padding:8px 0;border-bottom:1px solid #f1f5f9">{html.escape(i["site"])}</td>'
        f'<td style="padding:8px 0;border-bottom:1px solid #f1f5f9;font-weight:600">{html.escape(i["label"])}</td>'
        f'<td style="padding:8px 0;border-bottom:1px solid #f1f5f9;color:#6b7280">{i["days"]} days ago</td></tr>'
        for i in items)
    return Email(to, f"{len(items)} lesion follow-up{'s' if len(items) > 1 else ''} due",
                 _layout("Follow-up reminder", f"Hi {html.escape(name)}, these medium/high-risk lesions were analysed "
                         f"{settings.FOLLOW_UP_DAYS}+ days ago and have no follow-up image yet.", ("Open lesion tracking", link),
                         f'<table width="100%" style="font-size:14px;margin-top:8px">{rows}</table>',
                         footer="You can turn off follow-up reminders in Settings → Notifications."),
                 _text(f"Hi {name},", "Follow-ups due:", *[f"- {i['patient']} {i['site']}: {i['label']} ({i['days']} days)"
                                                           for i in items], link), link, "follow_up")


def digest_email(to: str, name: str, stats: dict) -> Email:
    link = f"{settings.PUBLIC_URL}/"
    cells = "".join(f'<td style="background:#F3F7F5;border-radius:12px;padding:12px;text-align:center">'
                    f'<div style="font-size:22px;font-weight:700">{html.escape(str(v))}</div>'
                    f'<div style="font-size:12px;color:#6b7280">{html.escape(k)}</div></td>'
                    for k, v in stats["cards"].items())
    return Email(to, f"Your weekly {settings.APP_NAME} summary",
                 _layout("Weekly summary", f"Hi {html.escape(name)}, here is your activity for the last 7 days.",
                         ("Open dashboard", link),
                         f'<table width="100%" cellspacing="8" style="margin-top:8px"><tr>{cells}</tr></table>',
                         footer="You can turn off the weekly summary in Settings → Notifications."),
                 _text(f"Hi {name},", *[f"{k}: {v}" for k, v in stats["cards"].items()], link), link, "digest")


STATUS_STYLE = {"fail": ("#DC2626", "#FEF2F2", "Not working"), "warn": ("#D97706", "#FFFBEB", "Needs a look"),
                "ok": ("#16A34A", "#F0FDF4", "Working")}
CHECK_NAMES = {"database": "Database", "model": "AI model", "disk": "Disk space", "email": "E-mail", "backup": "Backups",
               "jobs": "Background jobs", "errors": "Server errors"}


def system_alert_email(to: str, name: str, failing: dict[str, str], health: dict | None = None) -> Email:
    """Monitoring alert for super admins: which checks fail, with a status table and the server's details.
    failing = {check: detail}; health = monitor_service.health() for the other checks and the version."""
    from services import email_cards
    link = f"{settings.PUBLIC_URL}/admin/monitoring"
    n = len(failing)
    title = f"System alert: {n} check{'s' if n != 1 else ''} failing"
    checks = dict((health or {}).get("checks") or {})
    for k, d in failing.items():
        checks[k] = {"status": "fail", "detail": d}
    order = sorted(checks, key=lambda k: ({"fail": 0, "warn": 1}.get(checks[k]["status"], 2), k))
    rows = ""
    for k in order:
        color, bg, label = STATUS_STYLE.get(checks[k]["status"], STATUS_STYLE["warn"])
        rows += (f'<tr><td style="padding:12px 14px;border-bottom:1px solid #EEF2F7;font:700 14px {email_cards.FONT};color:#0F172A;'
                 f'white-space:nowrap" valign="top">{html.escape(CHECK_NAMES.get(k, k.title()))}</td>'
                 f'<td style="padding:12px 14px;border-bottom:1px solid #EEF2F7" valign="top"><span style="display:inline-block;'
                 f'padding:3px 10px;border-radius:999px;background:{bg};color:{color};font:800 11px {email_cards.FONT};'
                 f'letter-spacing:.06em;text-transform:uppercase;white-space:nowrap">&#9679; {label}</span></td>'
                 f'<td style="padding:12px 14px;border-bottom:1px solid #EEF2F7;font:500 13px {email_cards.FONT};color:#475569" '
                 f'valign="top">{html.escape(checks[k]["detail"])}</td></tr>')
    table = (f'<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:22px 0 0;border:1px solid #E2E8F0;'
             f'border-radius:16px;border-collapse:separate;overflow:hidden"><tr style="background:#F8FAFC">'
             + "".join(f'<td style="padding:10px 14px;font:800 11px {email_cards.FONT};letter-spacing:.12em;color:#64748B;'
                       f'text-transform:uppercase">{h}</td>' for h in ("Check", "Status", "Details"))
             + f"</tr>{rows}</table>")
    up = (health or {}).get("uptime_s")
    when = datetime.now(timezone.utc)
    details = email_cards.details_html([
        ("Server", settings.PUBLIC_URL), ("Version", f"{settings.APP_NAME} {settings.APP_VERSION}"),
        ("Detected", when.strftime("%d %b %Y, %H:%M UTC")),
        ("Running for", f"{up // 3600} h {up % 3600 // 60} min" if isinstance(up, int) else ""), ("Sent to", to)])
    steps = ('<p style="font:600 14px {f};color:#0F172A;margin:22px 0 6px">What to do</p><ol style="margin:0;padding-left:20px;'
             'font:400 14px/1.6 {f};color:#334155"><li>Open Monitoring in the admin panel to see the live status.</li>'
             '<li>AI model not loaded: restart the SkinFair server (desktop app: close and open it); the model loads by itself. '
             'If it fails again, check Admin panel &rarr; Server log.</li>'
             '<li>You will get one alert per problem per hour until it is fixed.</li></ol>').format(f=email_cards.FONT)
    banner = (f'<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 22px;border-radius:16px;'
              f'background:#FEF2F2;border:1px solid #FECACA"><tr><td width="56" valign="middle" style="padding:16px 0 16px 18px">'
              f'<div style="width:40px;height:40px;border-radius:12px;background:#DC2626;color:#fff;font:800 22px/40px {email_cards.FONT};'
              f'text-align:center">!</div></td><td valign="middle" style="padding:16px 18px 16px 12px">'
              f'<div style="font:800 15px {email_cards.FONT};color:#991B1B">Action needed &middot; {n} of {len(checks) or n} checks failing</div>'
              f'<div style="font:500 13px {email_cards.FONT};color:#7F1D1D;margin-top:3px">Automated health check &middot; '
              f'{html.escape(settings.APP_NAME)} server</div></td></tr></table>')
    intro = (f"Hello {html.escape(name)}, the automatic health check found {n} problem{'s' if n != 1 else ''} on your "
             f"{html.escape(settings.APP_NAME)} server. Patients and staff may not be able to run analyses until "
             f"{'it is' if n == 1 else 'they are'} fixed.")
    text = _text(f"Hello {name},", f"{settings.APP_NAME} system alert: {n} check(s) failing.",
                 "\n".join(f"- {CHECK_NAMES.get(k, k)}: {d}" for k, d in failing.items()),
                 f"Version {settings.APP_VERSION}, detected {when:%d %b %Y %H:%M} UTC.", f"Open Monitoring: {link}")
    return Email(to, title, _layout(title, intro, ("Open monitoring", link), body=table + steps + details,
                                    footer=f"You receive this alert because you are a super admin of {html.escape(settings.APP_NAME)}. "
                                           "Alerts are sent automatically by the server's health check.",
                                    cards=(banner, "")),
                 text, link, "system_alert")


def drift_alert_email(to: str, name: str, report: dict) -> Email:
    link = f"{settings.PUBLIC_URL}/automations"
    reasons = report.get("reasons") or [f"class mix (total variation {report['tv_distance']:.2f})"]
    why = " and ".join(reasons)
    return Email(to, "Model monitoring alert: recent photos look different",
                 _layout("Drift in recent analyses", f"Hi {html.escape(name)}, recent analyses differ from the training "
                         f"data: {html.escape(why)}. Check the camera, lighting and the photo guide, and record biopsy "
                         "results in Doctor review: they help retrain the model.", ("Open automations", link)),
                 _text(f"Hi {name},", f"Drift detected: {why}", link), link, "drift_alert")


# ------------------------------------------------------------------ transport
PRESETS = {
    "gmail": {"label": "Gmail (app password)", "host": "smtp.gmail.com", "port": 587, "security": "starttls",
              "help": "Turn on 2-step verification, then create an App password at myaccount.google.com/apppasswords. "
                      "User = your Gmail address, password = the 16-character app password."},
    "brevo": {"label": "Brevo", "host": "smtp-relay.brevo.com", "port": 587, "security": "starttls",
              "help": "Brevo -> SMTP & API -> SMTP: use the login and SMTP key shown there; verify your sender."},
    "resend": {"label": "Resend", "host": "smtp.resend.com", "port": 465, "security": "ssl",
               "help": "User = resend, password = an API key. The From address must be on a verified domain."},
}
RETRY_MINUTES = [5, 15, 60, 180]


def is_configured() -> bool:
    from services.settings_service import get
    return bool(get("mail").get("host"))


def normalize(cfg: dict) -> dict:
    """Fix the most common set-up mistakes before connecting (Gmail via Google sign-in is fixed: 587 STARTTLS):
    - security that does not match the port (587 = STARTTLS, 465 = SSL);
    - a From address the account cannot send as (placeholder *.local, or another address on Gmail).
    """
    c = dict(cfg)
    if c.get("auth") == "google" and c.get("google_email"):
        from services import google_mail as g
        return {**c, "host": g.SMTP_HOST, "port": g.SMTP_PORT, "security": g.SMTP_SECURITY, "user": c["google_email"],
                "from": formataddr((parseaddr(c.get("from") or "")[0] or settings.APP_NAME, c["google_email"]))}
    port = int(c.get("port") or 587)
    if port == 587 and c.get("security") == "ssl":
        c["security"] = "starttls"
    elif port == 465 and c.get("security") != "ssl":
        c["security"] = "ssl"
    user = (c.get("user") or "").strip()
    name, addr = parseaddr(c.get("from") or "")
    if "@" in user and (not addr or addr.endswith(".local") or
                        ("gmail.com" in (c.get("host") or "") and addr.lower() != user.lower())):
        c["from"] = formataddr((name or settings.APP_NAME, user))
    return c


def _build(e: Email, cfg: dict) -> EmailMessage:
    e = _with_art(e)
    m = EmailMessage()
    m["Subject"] = e.subject
    name, addr = parseaddr(cfg.get("from") or settings.MAIL_FROM)
    if not addr and cfg.get("user") and "@" in cfg["user"]:
        addr = cfg["user"]
    m["From"] = formataddr((name or settings.APP_NAME, addr or "no-reply@skinfair.local"))
    m["To"] = e.to
    m["Message-ID"] = make_msgid(domain=(addr.split("@")[-1] if "@" in addr else None))
    m.set_content(e.text)
    m.add_alternative(e.html, subtype="html")
    if e.images:   # the ID-card photos, shown inline (multipart/related)
        part = m.get_payload()[-1]
        for cid, data, sub in e.images:
            part.add_related(data, maintype="image", subtype=sub, cid=f"<{cid}>", filename=f"{cid.split('@')[0]}.{sub}")
    return m


def _connect(cfg: dict) -> smtplib.SMTP:
    """Connected, encrypted and logged-in SMTP client. If the security mode does not match the server
    (e.g. SSL on a STARTTLS port), the other mode is tried once."""
    sec = cfg.get("security", "starttls")
    try:
        return _open(cfg)
    except (ssl.SSLError, smtplib.SMTPServerDisconnected, smtplib.SMTPNotSupportedError) as first:
        if sec == "none":
            raise
        alt = {**cfg, "security": "starttls" if sec == "ssl" else "ssl"}
        try:
            client = _open(alt)
        except Exception:  # noqa: BLE001 - report the original problem
            raise first from None
        log.warning("SMTP: %s did not work on port %s, %s did; please update the Mail settings",
                    sec, cfg.get("port"), alt["security"])
        return client


# Trusted certificate files on common Linux systems. The desktop app ships its own OpenSSL, which only looks in
# the folder of the system it was built on (/usr/lib/ssl): on Arch, Fedora and others that folder does not exist
# and every TLS connection to the mail server would fail the certificate check.
_CA_FILES = ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt",
             "/etc/ssl/ca-bundle.pem", "/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem")


def tls_context() -> ssl.SSLContext:
    """Certificate-checking TLS context that works on any Linux: system store + certifi + known CA files."""
    ctx = ssl.create_default_context()
    sources = [f for f in _CA_FILES if os.path.isfile(f)]
    try:
        import certifi
        sources.append(certifi.where())
    except ImportError:  # pragma: no cover - certifi comes with httpx
        pass
    for f in sources:
        try:
            ctx.load_verify_locations(cafile=f)
        except (OSError, ssl.SSLError):
            continue
    return ctx


def _open(cfg: dict) -> smtplib.SMTP:
    ctx = tls_context()
    host, port, sec = cfg["host"], int(cfg.get("port") or 587), cfg.get("security", "starttls")
    server: smtplib.SMTP = (smtplib.SMTP_SSL(host, port, timeout=20, context=ctx) if sec == "ssl"
                            else smtplib.SMTP(host, port, timeout=20))
    try:
        if sec == "starttls":
            server.starttls(context=ctx)
        if cfg.get("auth") == "google":
            from services import google_mail
            server.ehlo()
            try:
                google_mail.xoauth2_login(server, cfg.get("google_email") or cfg.get("user"))
            except google_mail.GoogleMailError as e:
                raise smtplib.SMTPAuthenticationError(535, str(e).encode()) from e
        elif cfg.get("user"):
            try:
                server.login(cfg["user"], cfg.get("password") or "")
            except smtplib.SMTPServerDisconnected as exc:
                # some servers hang up instead of answering 535 after a bad login
                raise smtplib.SMTPAuthenticationError(535, b"connection closed during login") from exc
    except BaseException:
        try:
            server.close()
        except Exception:  # noqa: BLE001
            pass
        raise
    return server


def check_connection(cfg: dict) -> tuple[bool, str]:
    """Connect and sign in without sending anything (used when the Mail settings are saved)."""
    cfg = normalize(cfg)
    if not cfg.get("host"):
        return False, "No SMTP server set: e-mails go to the local outbox."
    try:
        with _connect(cfg):
            pass
    except Exception as e:  # noqa: BLE001
        return False, friendly_error(e, cfg)
    return True, f"Signed in to {cfg['host']} as {cfg.get('user') or 'anonymous'}."


def _smtp_send(msg: EmailMessage, cfg: dict) -> None:
    with _connect(cfg) as server:
        server.send_message(msg)


def friendly_error(exc: BaseException, cfg: dict) -> str:
    """Turn SMTP/socket errors into advice a non-expert can act on."""
    host, port = cfg.get("host"), cfg.get("port")
    if isinstance(exc, smtplib.SMTPAuthenticationError) and cfg.get("auth") == "google":
        msg = exc.smtp_error.decode(errors="replace") if isinstance(exc.smtp_error, bytes) else str(exc.smtp_error)
        return msg if "Google" in msg or "Gmail" in msg else f"Gmail refused the Google sign-in ({exc.smtp_code}). Connect with Google again."
    if isinstance(exc, smtplib.SMTPAuthenticationError):
        hint = " For Gmail, use an App password, not your normal password." if "gmail" in str(host) else ""
        return f"Wrong user name or password ({exc.smtp_code}).{hint}"
    if isinstance(exc, smtplib.SMTPSenderRefused):
        return f"The server refused the sender address {exc.sender!r}: use an address the account may send from (verified sender)."
    if isinstance(exc, smtplib.SMTPRecipientsRefused):
        return "The server refused the recipient address."
    if isinstance(exc, smtplib.SMTPNotSupportedError):
        return "The server does not support this security mode. Try STARTTLS on port 587 or SSL on port 465."
    if isinstance(exc, ssl.SSLCertVerificationError):
        return (f"The mail server's certificate could not be checked ({exc.verify_message or 'unknown issuer'}). "
                "Check the computer's date and time, and that no antivirus or proxy intercepts e-mail.")
    if isinstance(exc, ssl.SSLError):
        return f"TLS handshake failed on port {port}. Port 465 needs 'SSL'; port 587 needs 'STARTTLS'."
    if isinstance(exc, smtplib.SMTPServerDisconnected):
        return f"The server closed the connection. Check the security mode for port {port} (465 = SSL, 587 = STARTTLS)."
    if isinstance(exc, smtplib.SMTPDataError | smtplib.SMTPResponseException):
        msg = getattr(exc, "smtp_error", b"")
        msg = msg.decode(errors="replace") if isinstance(msg, bytes) else str(msg)
        if "sender" in msg.lower() or "from" in msg.lower() or "domain" in msg.lower():
            return f"The server rejected the message: unverified sender or domain ({msg[:160]})."
        return f"The server rejected the message ({getattr(exc, 'smtp_code', '')} {msg[:160]})."
    if isinstance(exc, TimeoutError | ConnectionRefusedError | OSError):
        return (f"Cannot connect to {host}:{port} ({type(exc).__name__}). Check the host name, or the port may be "
                "blocked by your network/provider (try 587 or 465).")
    return f"{type(exc).__name__}: {exc}"


def _write_outbox(e: Email) -> None:
    e = _with_art(e)
    d = settings.outbox_dir
    d.mkdir(parents=True, exist_ok=True)
    mid = f"{datetime.now(timezone.utc):%Y%m%dT%H%M%S}-{uuid.uuid4().hex[:8]}"
    from services import email_cards
    (d / f"{mid}.html").write_text(email_cards.inline_for_outbox(e.html, e.images), encoding="utf-8")
    with _outbox_lock:
        idx_p = d / "index.json"
        idx = json.loads(idx_p.read_text()) if idx_p.exists() else []
        idx.insert(0, {"id": mid, "to": e.to, "subject": e.subject, "kind": e.kind, "link": e.link,
                       "created_at": datetime.now(timezone.utc).isoformat()})
        idx_p.write_text(json.dumps(idx[:200], indent=1))
    log.info("[outbox] %s -> %s%s", e.subject, e.to, f"  link: {e.link}" if e.link else "")


def _log(**kw):
    """Create or update an email_log row (best effort)."""
    from database import SessionLocal
    from models.db_models import EmailLog
    try:
        with SessionLocal() as db:
            row = db.get(EmailLog, kw.pop("id")) if "id" in kw else None
            if row is None:
                row = EmailLog(**kw)
                db.add(row)
            else:
                for k, v in kw.items():
                    setattr(row, k, v)
            db.commit()
            return row.id
    except Exception:  # noqa: BLE001
        log.exception("could not write e-mail log")
        return None


def _attempt(e: Email, cfg: dict, tries: int = 2) -> str | None:
    """Try to send; return None on success or a friendly error."""
    cfg = normalize(cfg)
    msg = _build(e, cfg)
    err = None
    for attempt in range(tries):
        try:
            _smtp_send(msg, cfg)
            return None
        except (smtplib.SMTPException, OSError) as exc:
            err = friendly_error(exc, cfg)
            log.warning("SMTP send failed (attempt %d): %s", attempt + 1, err)
            if isinstance(exc, smtplib.SMTPAuthenticationError):
                break  # retrying will not fix a wrong password
            if attempt + 1 < tries:
                time.sleep(1.5)
    return err


def deliver(e: Email, log_id=None, attempts_before: int = 0) -> bool:
    """Send synchronously and record the outcome in the e-mail log; failed sends are retried by the automation job."""
    from services.settings_service import mail_config
    cfg = mail_config()
    now = datetime.now(timezone.utc)
    if not cfg.get("host"):
        _write_outbox(e)
        _log(**({"id": log_id} if log_id else {}), to=e.to, subject=e.subject, kind=e.kind, status="outbox",
             attempts=attempts_before + 1, sent_at=now, payload=None)
        return True
    err = _attempt(e, cfg)
    n = attempts_before + 1
    if err is None:
        log.info("sent '%s' to %s", e.subject, e.to)
        _log(**({"id": log_id} if log_id else {}), to=e.to, subject=e.subject, kind=e.kind, status="sent", attempts=n,
             sent_at=now, last_error=None, next_retry_at=None, payload=None)
        return True
    final = n > len(RETRY_MINUTES)
    from datetime import timedelta
    _log(**({"id": log_id} if log_id else {}), to=e.to, subject=e.subject, kind=e.kind,
         status="failed" if final else "retrying", attempts=n, last_error=err,
         next_retry_at=None if final else now + timedelta(minutes=RETRY_MINUTES[n - 1]),
         payload=None if final else {"html": e.html, "text": e.text, "link": e.link,
                                     "images": [[c, base64.b64encode(d).decode(), t] for c, d, t in e.images]})
    return False


def send(e: Email) -> None:
    """Fire-and-forget: never blocks or fails the calling request."""
    if settings.ENV == "test":
        deliver(e)
        return
    threading.Thread(target=deliver, args=(e,), daemon=True, name="mailer").start()


def send_test(to: str, cfg: dict) -> tuple[bool, str]:
    """Synchronous test e-mail with the given (possibly unsaved) settings."""
    if not cfg.get("host"):
        return False, "Enter an SMTP host first."
    e = Email(to, f"{settings.APP_NAME} test e-mail",
              _layout("Your e-mail settings work", "This is a test message from the Mail settings page. Account e-mails "
                      "(verification, password reset, sign-in codes and alerts) will now reach your users."),
              "Your SkinFair e-mail settings work.", None, "test")
    err = _attempt(e, cfg, tries=1)
    _log(to=to, subject=e.subject, kind="test", status="sent" if err is None else "failed", attempts=1,
         last_error=err, sent_at=datetime.now(timezone.utc) if err is None else None)
    return (True, f"Test e-mail sent to {to}.") if err is None else (False, err)


def retry_due() -> dict:
    """Automation job: resend messages whose retry time has come."""
    from database import SessionLocal
    from models.db_models import EmailLog
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        due = [(r.id, r.to, r.subject, r.kind, r.attempts, r.payload) for r in
               db.query(EmailLog).filter(EmailLog.status == "retrying", EmailLog.next_retry_at <= now).limit(50).all()]
    ok = 0
    for rid, to, subject, kind, attempts, payload in due:
        if not payload:
            _log(id=rid, status="failed", last_error="message body no longer available")
            continue
        images = [(c, base64.b64decode(d), t) for c, d, t in payload.get("images") or []]
        if deliver(Email(to, subject, payload["html"], payload["text"], payload.get("link"), kind, images), rid, attempts):
            ok += 1
    return {"due": len(due), "sent": ok}


def outbox(limit: int = 50) -> list[dict]:
    p = settings.outbox_dir / "index.json"
    return json.loads(p.read_text())[:limit] if p.exists() else []


def outbox_html(mid: str) -> str | None:
    if not mid.replace("-", "").replace("T", "").isalnum():
        return None
    p = settings.outbox_dir / f"{mid}.html"
    return p.read_text(encoding="utf-8") if p.exists() else None
