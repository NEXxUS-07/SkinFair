"""ID-card blocks for e-mails: who sent it (doctor / admin photo, name, role, staff ID, clinic) and which patient it is
about (a "medical identity card": name, patient ID, reference, age and sex, latest condition, last check).

Photos travel inside the e-mail as inline attachments (``cid:``), which every mail app shows without loading
anything from the internet; the local outbox copy uses data URIs instead. Cards only use tables and inline styles
so they look the same in Gmail, Outlook and phone mail apps.
"""
from __future__ import annotations

import base64
import html
import logging
import uuid
from dataclasses import dataclass, field

from config import settings

log = logging.getLogger("skinfair.email")

ROLE = {"super_admin": "Chief administrator", "admin": "Clinic administrator", "clinician": "Doctor",
        "researcher": "Researcher", "patient": "Patient"}
TEAL, TEAL_DARK, BLUE, BLUE_LIGHT = "#2F54D6", "#1E3A8A", "#1D4ED8", "#60A5FA"   # staff badge in the navy-blue of the 9.12 icon
FONT = "Urbanist,Segoe UI,Helvetica,Arial,sans-serif"


@dataclass
class Card:
    kind: str                        # "sender" | "patient"
    name: str
    role: str = ""
    code: str = ""                   # SF-1A2B3C
    clinic: str = ""
    rows: list[tuple[str, str]] = field(default_factory=list)
    photo: bytes | None = None
    photo_type: str = "jpeg"


def card_id(uid, prefix: str = "SF") -> str:
    return f"{prefix}-{str(uid).replace('-', '')[:6].upper()}" if uid else ""


def _photo(user) -> tuple[bytes | None, str]:
    p = getattr(user, "avatar_path", None) or ""
    if not p.startswith("/static/avatars/"):
        return None, "jpeg"
    f = settings.STATIC_DIR / "avatars" / p.rsplit("/", 1)[-1]
    try:
        data = f.read_bytes()
        if len(data) > 400_000:           # keep e-mails small
            return None, "jpeg"
        ext = f.suffix.lower().lstrip(".")
        return data, "png" if ext == "png" else "webp" if ext == "webp" else "jpeg"
    except OSError:
        return None, "jpeg"


def _clinic(db, user) -> str:
    cid = getattr(user, "clinic_id", None)
    if not cid:
        return settings.APP_NAME
    try:
        from models.db_models import Clinic
        c = db.get(Clinic, cid)
        return c.name if c else settings.APP_NAME
    except Exception:  # noqa: BLE001
        return settings.APP_NAME


def sender_card(db, user) -> Card:
    """The person who sent the e-mail (a doctor or administrator). None -> the clinic's care team.
    A patient who sends (a message to the care team) is shown with their medical identity card instead."""
    if user is not None and user.role == "patient":
        return patient_card(db, user)
    if user is None:
        return Card("sender", f"{settings.APP_NAME} Care Team", "Clinical support", "SF-TEAM", settings.APP_NAME)
    photo, typ = _photo(user)
    return Card("sender", user.full_name, ROLE.get(user.role, user.role.title()),
                card_id(user.id, "PT" if user.role == "patient" else "SF"), _clinic(db, user),
                [("E-mail", user.email)], photo, typ)


def patient_card(db, user, prediction=None) -> Card:
    """The patient the e-mail is about, with their latest analysis (or the one the e-mail is about)."""
    from models.db_models import Prediction
    from services.ml_service import CLASS_INFO
    p = prediction
    if p is None and user is not None:
        p = db.query(Prediction).filter(Prediction.user_id == user.id).order_by(Prediction.created_at.desc()).first()
    rows: list[tuple[str, str]] = []
    name = user.full_name if user is not None else (p.patient_ref if p is not None and p.patient_ref else "Patient")
    if user is not None:
        rows.append(("Patient ID", card_id(user.id, "PT")))
    if p is not None:
        if p.patient_ref:
            rows.append(("Reference", p.patient_ref))
        who = " · ".join(x for x in (f"{p.patient_age} years" if p.patient_age else "", (p.patient_sex or "").title()) if x)
        if who:
            rows.append(("Age / sex", who))
        cls = p.reviewed_class or p.predicted_class
        info = CLASS_INFO.get(cls)
        if info:
            rows.append(("Condition", f"{info[0]} ({str(info[1]).lower()} risk)"
                         + (" · doctor reviewed" if p.review_status in ("confirmed", "corrected") else "")))
        if p.lesion_site:
            rows.append(("Body site", p.lesion_site.replace("_", " ").title()))
        if p.created_at:
            rows.append(("Last check", p.created_at.strftime("%d %b %Y")))
    if user is not None:
        rows.append(("Allergies", getattr(user, "allergies", None) or "None known"))
        if getattr(user, "emergency_contact", None):
            rows.append(("Emergency contact", user.emergency_contact))
        rows.append(("Clinic", _clinic(db, user)))
    photo, typ = _photo(user) if user is not None else (None, "jpeg")
    return Card("patient", name, "Patient", card_id(user.id, "PT") if user is not None else "", "", rows, photo, typ)


# ------------------------------------------------------------------ HTML
def _initials(name: str) -> str:
    parts = [w for w in (name or "?").split() if w[:1].isalpha()]
    return ("".join(w[0] for w in parts[:2]) or "?").upper()


def _avatar(c: Card, cid: str | None, size: int, ring: str) -> str:
    st = f"width:{size}px;height:{size}px;border-radius:18px;border:3px solid {ring};display:block"
    if c.photo is not None and cid:
        return f'<img src="cid:{cid}" width="{size}" height="{size}" alt="{html.escape(c.name)}" style="{st};object-fit:cover">'
    return (f'<table cellpadding="0" cellspacing="0" role="presentation"><tr><td width="{size}" height="{size}" align="center" '
            f'valign="middle" style="width:{size}px;height:{size}px;border-radius:18px;border:3px solid rgba(255,255,255,.55);'
            f'background:{ring};color:#fff;font:800 {size // 3}px/{size}px {FONT};text-align:center;letter-spacing:.04em">'
            f'{html.escape(_initials(c.name))}</td></tr></table>')


def sender_html(c: Card, cid: str | None) -> str:
    """Staff ID badge: white card, teal corner, photo, NAME, role, ID No, clinic."""
    return f"""<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 22px;border-radius:18px;
overflow:hidden;border:1px solid #E2E8F0;background:#fff">
<tr><td colspan="2" style="background:{TEAL};background-image:linear-gradient(135deg,{TEAL} 0%,{TEAL_DARK} 100%);padding:8px 18px;
font:700 11px {FONT};letter-spacing:.18em;color:#fff;text-transform:uppercase">Sent by &nbsp;·&nbsp; {html.escape(c.clinic)}</td></tr>
<tr><td width="104" valign="middle" style="padding:18px 0 18px 18px">{_avatar(c, cid, 86, TEAL)}</td>
<td valign="middle" style="padding:18px 18px 18px 16px">
<div style="font:800 17px {FONT};letter-spacing:.06em;color:#0F172A;text-transform:uppercase">{html.escape(c.name)}</div>
<div style="font:600 13px {FONT};color:{TEAL_DARK};margin-top:3px">{html.escape(c.role)}</div>
<div style="font:600 12px ui-monospace,Menlo,Consolas,monospace;color:#475569;margin-top:8px;letter-spacing:.08em">ID No: {html.escape(c.code)}</div>
{''.join(f'<div style="font:500 12px {FONT};color:#64748B;margin-top:2px">{html.escape(v)}</div>' for _, v in c.rows)}
</td></tr>
<tr><td colspan="2" style="height:6px;background:{TEAL};background-image:linear-gradient(90deg,#fff 0%,#fff 55%,{TEAL} 55%,{TEAL_DARK} 100%);font-size:0;line-height:0">&nbsp;</td></tr>
</table>"""


def patient_html(c: Card, cid: str | None, sent_by: bool = False) -> str:
    """Medical identity card: blue gradient, star of life, photo and the patient's details."""
    rows = "".join(
        f'<tr><td style="padding:3px 12px 3px 0;font:700 10px {FONT};letter-spacing:.14em;color:#BFDBFE;text-transform:uppercase;'
        f'white-space:nowrap" valign="top">{html.escape(k)}</td><td style="padding:3px 0;font:600 13px {FONT};color:#fff">'
        f'{html.escape(v).replace("PT-", "PT&#8209;")}</td></tr>' for k, v in c.rows)
    return f"""<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:{'0 0 22px' if sent_by else '22px 0 4px'};border-radius:20px;
overflow:hidden;background:{BLUE};background-image:linear-gradient(135deg,{BLUE} 0%,#2563EB 45%,{BLUE_LIGHT} 100%)">
<tr><td colspan="2" style="padding:16px 20px 4px">
<span style="font:700 22px {FONT};color:#fff;vertical-align:middle">&#10035;</span>
<span style="font:800 13px {FONT};letter-spacing:.2em;color:#fff;vertical-align:middle;margin-left:6px">MEDICAL IDENTITY CARD</span>{'<span style="float:right;font:700 10px ' + FONT + ';letter-spacing:.16em;color:#BFDBFE;margin-top:6px">SENT BY THE PATIENT</span>' if sent_by else ''}</td></tr>
<tr><td width="88" valign="top" style="padding:12px 0 18px 20px">{_avatar(c, cid, 68, '#93C5FD')}</td>
<td valign="top" style="padding:10px 20px 18px 14px">
<div style="font:800 18px {FONT};color:#fff;letter-spacing:.04em;margin-bottom:6px">{html.escape(c.name)}</div>
<table cellpadding="0" cellspacing="0" role="presentation">{rows}</table></td></tr>
</table>"""


def details_html(rows: list[tuple[str, str]]) -> str:
    """"About this e-mail": who sent it, to whom, when and what it is about."""
    cells = "".join(f'<tr><td style="padding:7px 14px 7px 0;font:700 11px {FONT};letter-spacing:.12em;color:#94A3B8;'
                    f'text-transform:uppercase;white-space:nowrap;border-bottom:1px solid #EEF2F7" valign="top">{html.escape(k)}</td>'
                    f'<td style="padding:7px 0;font:600 13px {FONT};color:#0F172A;border-bottom:1px solid #EEF2F7">{html.escape(v)}</td></tr>'
                    for k, v in rows if v)
    return (f'<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:22px 0 0;background:#F8FAFC;'
            f'border-radius:16px;padding:6px 18px 10px"><tr><td style="padding:8px 0 2px;font:800 12px {FONT};letter-spacing:.16em;'
            f'color:#C2410C;text-transform:uppercase">About this e-mail</td></tr><tr><td><table width="100%" cellpadding="0" '
            f'cellspacing="0" role="presentation">{cells}</table></td></tr></table>')


def render(sender: Card | None, patient: Card | None) -> tuple[str, str, list[tuple[str, bytes, str]]]:
    """(sender block, patient block, inline images [(cid, bytes, subtype)])."""
    images: list[tuple[str, bytes, str]] = []

    def cid_for(c: Card | None) -> str | None:
        if c is None or c.photo is None:
            return None
        cid = f"{c.kind}-{uuid.uuid4().hex[:12]}@skinfair"
        images.append((cid, c.photo, c.photo_type))
        return cid
    s = ((patient_html(sender, cid_for(sender), sent_by=True) if sender.kind == "patient" else sender_html(sender, cid_for(sender)))
         if sender else "")
    p = patient_html(patient, cid_for(patient)) if patient else ""
    return s, p, images


def inline_for_outbox(page: str, images: list[tuple[str, bytes, str]]) -> str:
    """The local outbox has no attachments: show the photos as data URIs."""
    for cid, data, typ in images:
        page = page.replace(f"cid:{cid}", f"data:image/{typ};base64,{base64.b64encode(data).decode()}")
    return page


def build(sender_id=None, patient_id=None, prediction_id=None, with_patient: bool = True):
    """Both cards from ids, opening its own database session. Never raises: the e-mail always goes out."""
    try:
        from database import SessionLocal
        from models.db_models import Prediction, User
        with SessionLocal() as db:
            su = db.get(User, _uid(sender_id)) if sender_id else None
            pr = db.get(Prediction, _uid(prediction_id)) if prediction_id else None
            pu = db.get(User, _uid(patient_id)) if patient_id else (db.get(User, pr.user_id) if pr is not None and pr.user_id else None)
            if pu is not None and pu.role != "patient":
                pu = None                       # staff are not patients (a staff-made analysis shows its patient ref)
            p = patient_card(db, pu, pr) if with_patient and (pu is not None or pr is not None) else None
            if su is not None and su.role == "patient" and pu is not None and pu.id == su.id:
                p = None                        # the patient sent it: their card is already the sender block
            s, pt, images = render(sender_card(db, su), p)
            return s, pt, images, sender_card(db, su), p
    except Exception as e:  # noqa: BLE001
        log.warning("e-mail cards skipped: %s", e)
        return "", "", [], None, None


def _uid(v):
    return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))
