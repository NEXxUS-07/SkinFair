"""Hospital record systems: HL7 v2 result messages and one-click sending (FHIR or HL7).

HL7 v2.5.1 ORU^R01 (observation result): MSH, PID, OBR and OBX segments; the diagnosis is coded with SNOMED CT,
the class probabilities and the doctor's review are extra OBX lines. Sending (Admin panel -> Hospital link, super
admin): FHIR R4 bundle over HTTPS, HL7 over HTTPS, or HL7 over MLLP (TCP, the classic hospital interface engine
port). The access token is stored encrypted. Every send is in the audit log.
"""
from __future__ import annotations

import json
import socket
import ssl
from datetime import datetime, timezone

import httpx

from models.db_models import Prediction
from services import settings_service
from services.crypto import decrypt

KEY = "hospital_link"
DEFAULTS = {"mode": "off", "url": "", "host": "", "port": 2575, "tls": False, "token_enc": None,
            "sending_facility": "SKINFAIR", "receiving_app": "", "receiving_facility": "", "auto_on_review": False}


def config() -> dict:
    return {**DEFAULTS, **(settings_service.get(KEY) or {})}


def public() -> dict:
    c = config()
    c["token_set"] = bool(c.pop("token_enc", None))
    return c


def _esc(v) -> str:
    """HL7 escaping of the delimiters | ^ ~ \\ & and removal of line breaks."""
    s = "" if v is None else str(v)
    s = s.replace("\\", "\\E\\").replace("|", "\\F\\").replace("^", "\\S\\").replace("~", "\\R\\").replace("&", "\\T\\")
    return " ".join(s.split())


def _ts(d: datetime) -> str:
    d = d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    return d.astimezone(timezone.utc).strftime("%Y%m%d%H%M%S") + "+0000"


def hl7_message(p: Prediction, control_id: str | None = None) -> str:
    from routers.analytics import SITE_SNOMED, SNOMED
    from services.ml_service import CLASS_INFO
    c = config()
    now = datetime.now(timezone.utc)
    ctl = control_id or f"SF{now.strftime('%y%m%d%H%M%S')}{str(p.id)[:6]}"
    final = p.review_status in ("confirmed", "corrected")
    status = "F" if final else "P"
    code, display = SNOMED[p.predicted_class]
    sex = {"male": "M", "female": "F", "other": "O"}.get(p.patient_sex or "", "U")
    seg = [
        f"MSH|^~\\&|SkinFairAI|{_esc(c['sending_facility'])}|{_esc(c['receiving_app'])}|{_esc(c['receiving_facility'])}|"
        f"{_ts(now)}||ORU^R01^ORU_R01|{ctl}|P|2.5.1|||AL|NE||UNICODE UTF-8",
        f"PID|1||{_esc(p.patient_ref or '')}^^^SKINFAIR^PI||^^||||{sex}",
        f"OBR|1||{p.id}^SKINFAIR|SKINLESION^Skin lesion image analysis^L|||{_ts(p.created_at)}|||||||||||||||{_ts(now)}||OTH|{status}",
        f"OBX|1|CWE|SKINLESION-DX^AI suggested diagnosis^L||{code}^{_esc(display)}^SCT||||||{status}|||{_ts(p.created_at)}",
        f"OBX|2|NM|SKINLESION-CONF^Model confidence^L||{p.confidence:.4f}|1^^UCUM|||||{status}",
        f"OBX|3|ST|SKINLESION-RISK^Clinical risk^L||{_esc(CLASS_INFO[p.predicted_class][1])}||||||{status}",
    ]
    n = 4
    if p.lesion_site in SITE_SNOMED:
        seg.append(f"OBX|{n}|CWE|SKINLESION-SITE^Body site^L||{SITE_SNOMED[p.lesion_site]}^{_esc(p.lesion_site)}^SCT||||||{status}")
        n += 1
    for cls, v in sorted((p.all_class_scores or {}).items(), key=lambda kv: -kv[1]):
        seg.append(f"OBX|{n}|NM|SKINLESION-P-{cls.upper()}^Probability {_esc(CLASS_INFO[cls][0])}^L||{v:.4f}|1^^UCUM|||||{status}")
        n += 1
    if final:
        rc, rd = SNOMED.get(p.reviewed_class or p.predicted_class, (code, display))
        seg.append(f"OBX|{n}|CWE|SKINLESION-REVIEW^Clinician diagnosis^L||{rc}^{_esc(rd)}^SCT||||||F|||"
                   f"{_ts(p.reviewed_at) if p.reviewed_at else ''}")
    seg.append(f"NTE|1||Decision support, not a diagnosis. Model: {_esc(p.model_version or 'SkinFair')}")
    return "\r".join(seg) + "\r"


def _headers(c: dict, content_type: str) -> dict:
    h = {"Content-Type": content_type, "User-Agent": "SkinFairAI"}
    tok = decrypt(c.get("token_enc")) if c.get("token_enc") else None
    if tok:
        h["Authorization"] = tok if " " in tok else f"Bearer {tok}"
    return h


def _mllp(c: dict, msg: str, timeout: float = 15) -> str:
    raw = b"\x0b" + msg.encode("utf-8") + b"\x1c\x0d"
    with socket.create_connection((c["host"], int(c["port"])), timeout=timeout) as s:
        conn = ssl.create_default_context().wrap_socket(s, server_hostname=c["host"]) if c.get("tls") else s
        conn.sendall(raw)
        buf = b""
        while not buf.endswith(b"\x1c\x0d"):
            part = conn.recv(65536)
            if not part:
                break
            buf += part
    return buf.strip(b"\x0b\x1c\x0d").decode("utf-8", "replace")


def send(p: Prediction, c: dict | None = None) -> dict:
    """Send one analysis to the hospital system. Returns {ok, mode, detail}; never raises."""
    c = c or config()
    mode = c.get("mode", "off")
    try:
        if mode == "fhir":
            from routers.analytics import fhir_bundle
            b = fhir_bundle(p)
            b["type"] = "transaction"
            for e in b["entry"]:
                e["request"] = {"method": "PUT", "url": f"{e['resource']['resourceType']}/{e['resource']['id']}"}
            r = httpx.post(c["url"], content=json.dumps(b, default=str), headers=_headers(c, "application/fhir+json"), timeout=20)
            return {"ok": r.status_code < 300, "mode": mode, "detail": f"HTTP {r.status_code}"}
        if mode == "hl7_http":
            r = httpx.post(c["url"], content=hl7_message(p).encode(), headers=_headers(c, "x-application/hl7-v2+er7; charset=utf-8"), timeout=20)
            return {"ok": r.status_code < 300, "mode": mode, "detail": f"HTTP {r.status_code}"}
        if mode == "hl7_mllp":
            ack = _mllp(c, hl7_message(p))
            msa = next((line for line in ack.replace("\n", "\r").split("\r") if line.startswith("MSA")), "")
            code = msa.split("|")[1] if "|" in msa else ""
            return {"ok": code in ("AA", "CA"), "mode": mode, "detail": f"ACK {code or 'missing'}"}
        return {"ok": False, "mode": mode, "detail": "Hospital link is off"}
    except Exception as e:  # noqa: BLE001 - shown to the person, never a crash
        return {"ok": False, "mode": mode, "detail": f"{type(e).__name__}: {str(e)[:160]}"}
