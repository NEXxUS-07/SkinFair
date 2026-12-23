"""One-page A4 PDF of an analysis, made on the server (no browser print dialog, works the same on desktop, phone and web).

Same content as the report page: header with report number, patient details, AI finding and risk, the safety net for
high-risk classes, the suggested next step, the photo with its heat map, all class probabilities, clinician review,
a QR code to verify the report, and the medical notice. Always exactly one A4 page: long texts are shortened.
"""
from __future__ import annotations

import io
from datetime import datetime

from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfgen import canvas

from config import settings

CLASS_FULL = {"akiec": "Actinic keratoses / Bowen's disease", "bcc": "Basal cell carcinoma", "bkl": "Benign keratosis-like lesions",
              "df": "Dermatofibroma", "mel": "Melanoma", "nv": "Melanocytic nevi", "vasc": "Vascular lesions"}
CLASS_COLOR = {"akiec": "#D97706", "bcc": "#EA580C", "bkl": "#0D9488", "df": "#7C3AED", "mel": "#DC2626", "nv": "#16A34A",
               "vasc": "#DB2777"}
RISK_COLOR = {"high": "#DC2626", "medium": "#D97706", "low": "#16A34A"}
ADVICE = {
    "high": ("Urgent specialist referral advised", "Features are consistent with a malignant lesion. Refer for dermatology "
             "assessment and consider excision biopsy."),
    "medium": ("Dermatology review advised", "Pre-malignant features. Clinical review, treatment (e.g. cryotherapy) or biopsy "
               "should be considered."),
    "low": ("Routine monitoring", "Likely benign. Monitor for change in size, shape or colour (ABCDE) and re-image at follow-up."),
}
HIGH_RISK = ("mel", "bcc", "akiec")
SAFETY_THRESHOLD = 0.2
INK, MUTED, LINE, SUBTLE, BRAND = HexColor("#0F172A"), HexColor("#64748B"), HexColor("#E2E8F0"), HexColor("#F8FAFC"), HexColor("#2F54D6")


def _local(d):
    """9.13: times in the clinic's own time zone (the computer running SkinFair), not UTC."""
    from datetime import timezone
    if d is None:
        return d
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone()


def _history_page(c, p, history, report_no: str) -> None:
    """Page 2 (9.13): the earlier photos of this spot or patient, oldest first, with a cancer-likelihood trend line."""
    from services.ml_service import CLASS_INFO
    W, H = A4
    M = 16 * mm
    y = H - M
    _text(c, M, y - 4, "History of this spot", 14, INK, "Helvetica-Bold")
    who = p.patient_ref or (p.lesion_site and f"site: {p.lesion_site}") or "same person"
    _text(c, M, y - 18, f"{report_no} · earlier analyses ({who}), oldest first", 8, MUTED)
    rows = list(history) + [p]
    # trend: chance of a high-risk class (melanoma, BCC, AK) per analysis
    def hr(x):
        sc = x.all_class_scores or {}
        return sum(float(sc.get(k, 0)) for k in HIGH_RISK)
    gx, gy, gw, gh = M, y - 130, W - 2 * M, 96
    c.setFillColor(SUBTLE); c.roundRect(gx, gy, gw, gh, 6, stroke=0, fill=1)
    _text(c, gx + 8, gy + gh - 12, "Chance of a high-risk class (melanoma, BCC, actinic keratosis)", 7.5, MUTED)
    if len(rows) >= 2:
        pts = [(gx + 24 + i * (gw - 48) / (len(rows) - 1), gy + 12 + hr(x) * (gh - 44)) for i, x in enumerate(rows)]
        c.setStrokeColor(BRAND); c.setLineWidth(1.6)
        for a, b in zip(pts, pts[1:]):
            c.line(a[0], a[1], b[0], b[1])
        for (px, py), x in zip(pts, rows):
            c.setFillColor(HexColor(RISK_COLOR[CLASS_INFO[x.predicted_class][1]])); c.circle(px, py, 2.6, stroke=0, fill=1)
            _text(c, px - 10, py + 5, f"{round(hr(x) * 100)}%", 6.5, INK)
    # table
    ty = gy - 18
    heads = [("Photo", M), ("Heat map", M + 52), ("Date", M + 104), ("Result", M + 190), ("Confidence", M + 340),
             ("Review", M + 410)]
    for t, x in heads:
        _text(c, x, ty, t.upper(), 6.5, MUTED, "Helvetica-Bold")
    ty -= 8
    for x in reversed(rows):
        if ty < M + 60:
            _text(c, M, ty - 10, f"… and {len(rows)} analyses in all (newest shown first).", 7.5, MUTED)
            break
        c.setStrokeColor(LINE); c.line(M, ty, W - M, ty)
        ty -= 46
        for rel, ox in ((x.image_path, M), (x.gradcam_path, M + 52)):
            im = _img(rel)
            if im:
                c.drawImage(im, ox, ty + 2, 42, 42, preserveAspectRatio=True, anchor="c", mask="auto")
        name, risk, _ = CLASS_INFO[x.predicted_class]
        _text(c, M + 104, ty + 30, f"{_local(x.created_at):%d %b %Y}", 8.5, INK, "Helvetica-Bold")
        _text(c, M + 104, ty + 19, f"{_local(x.created_at):%H:%M}" + ("  · this report" if x is p else ""), 7.5, MUTED)
        _text(c, M + 190, ty + 30, name, 8.5, HexColor(CLASS_COLOR.get(x.predicted_class, "#0F172A")), "Helvetica-Bold", width=140, max_lines=2)
        _text(c, M + 190, ty + 4, f"{risk} risk" + (f" · {x.lesion_site}" if x.lesion_site else ""), 7.5, MUTED)
        _text(c, M + 340, ty + 30, f"{x.confidence * 100:.0f}%", 9, INK, "Helvetica-Bold")
        rv = x.reviewed_class and f"{x.review_status}: {CLASS_INFO.get(x.reviewed_class, (x.reviewed_class,))[0]}" or (x.review_status or "—")
        _text(c, M + 410, ty + 30, rv, 7.5, INK, width=W - M - (M + 410), max_lines=3)
    c.setStrokeColor(LINE); c.line(M, M + 30, W - M, M + 30)
    _text(c, M, M + 20, "Compare the photos for change in size, shape or colour (ABCDE). Photos taken in different light or at a "
          "different distance can look different: judge change on the photos, not on the percentages alone.", 6.5, MUTED,
          width=W - 2 * M, max_lines=3)
    c.showPage()


def _img(rel: str | None):
    if not rel:
        return None
    try:
        p = settings.STATIC_DIR / rel.removeprefix("/static/")
        return ImageReader(str(p)) if p.is_file() else None
    except Exception:  # noqa: BLE001
        return None


def _text(c, x, y, s, size=9, color=INK, font="Helvetica", width=None, leading=None, max_lines=None) -> float:
    """Draw (wrapped) text from the top line at y; returns the y below the block."""
    c.setFont(font, size)
    c.setFillColor(color)
    lines = simpleSplit(s, font, size, width) if width else [s]
    if max_lines and len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1].rstrip()[: max(0, len(lines[-1]) - 1)] + "…"
    lead = leading or size * 1.3
    for ln in lines:
        c.drawString(x, y, ln)
        y -= lead
    return y


def build_report_pdf(p, reviewer_name: str | None, code: str, verify_url: str, requested_by: str | None, history=None) -> bytes:
    from services.ml_service import CLASS_INFO
    _, risk, desc = CLASS_INFO[p.predicted_class]
    W, H = A4
    M = 16 * mm
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4, pageCompression=1)
    report_no = f"SF-{p.created_at:%Y%m%d}-{str(p.id)[:6].upper()}"
    c.setTitle(f"SkinFair report {report_no}")
    c.setAuthor("SkinFair")

    # ---- header
    y = H - M
    from services.logo_mark import draw_mark
    draw_mark(c, M, y - 13, 15, INK)   # app logo mark
    _text(c, M + 18, y - 4, "SkinFair", 14, INK, "Helvetica-Bold")
    _text(c, M + 18, y - 16, "AI-assisted dermoscopy analysis report", 8, MUTED)
    _text(c, W - M - 160, y - 4, report_no, 10, INK, "Courier-Bold")
    _text(c, W - M - 160, y - 16, f"Analysed {_local(p.created_at):%d %b %Y, %H:%M}", 8, MUTED)
    _text(c, W - M - 160, y - 26, f"Exported {datetime.now().astimezone():%d %b %Y, %H:%M}", 8, MUTED)
    y -= 34
    c.setStrokeColor(BRAND); c.setLineWidth(1.6); c.line(M, y, W - M, y)

    # ---- patient row
    y -= 8
    c.setFillColor(SUBTLE); c.roundRect(M, y - 34, W - 2 * M, 34, 6, stroke=0, fill=1)
    cols = [("Patient ID", p.patient_ref or "—"), ("Age", f"{p.patient_age} years" if p.patient_age else "—"),
            ("Sex", (p.patient_sex or "—").capitalize()), ("Body site", (p.lesion_site or "—").capitalize()),
            ("Skin type", f"Type {['I', 'II', 'III', 'IV', 'V', 'VI'][p.skin_type - 1]}" if p.skin_type else "—")]
    cw = (W - 2 * M) / len(cols)
    for i, (k, v) in enumerate(cols):
        _text(c, M + 10 + i * cw, y - 12, k.upper(), 6.5, MUTED, "Helvetica-Bold")
        _text(c, M + 10 + i * cw, y - 25, str(v)[:22], 9.5, INK, "Helvetica-Bold")
    y -= 48

    # ---- finding
    _text(c, M, y, "AI FINDING", 7, MUTED, "Helvetica-Bold")
    _text(c, M, y - 18, CLASS_FULL[p.predicted_class], 18, INK, "Helvetica-Bold")
    yb = _text(c, M, y - 32, desc, 9, MUTED, width=W - 2 * M - 150, max_lines=2)
    c.setFillColor(HexColor(RISK_COLOR[risk])); c.roundRect(M, yb - 12, 70, 15, 7, stroke=0, fill=1)
    _text(c, M + 9, yb - 8, f"{risk.upper()} RISK", 7.5, white, "Helvetica-Bold")
    rng = (getattr(p, "confidence_ranges", None) or {}).get(p.predicted_class)
    rng_txt = f" (range {rng[0]:.0%}-{rng[1]:.0%})" if rng else ""
    _text(c, M + 80, yb - 8, f"Confidence {p.confidence:.1%}{rng_txt}" + (" · low confidence" if p.confidence < 0.5 else ""), 9, INK)
    bx = W - M - 130
    c.setStrokeColor(HexColor(CLASS_COLOR[p.predicted_class])); c.setLineWidth(1.2); c.roundRect(bx, y - 52, 130, 56, 6, stroke=1, fill=0)
    _text(c, bx + 14, y - 22, f"{p.confidence:.1%}", 22, HexColor(CLASS_COLOR[p.predicted_class]), "Helvetica-Bold")
    _text(c, bx + 14, y - 38, "MODEL CONFIDENCE", 6.5, MUTED, "Helvetica-Bold")
    y = min(yb - 22, y - 62)

    # ---- safety net + next step
    scores = p.all_class_scores or {}
    alts = [(k, v) for k, v in scores.items() if k in HIGH_RISK and k != p.predicted_class and v >= SAFETY_THRESHOLD]
    if alts:
        c.setFillColor(HexColor("#FEF2F2")); c.rect(M, y - 30, W - 2 * M, 30, stroke=0, fill=1)
        c.setFillColor(HexColor("#B91C1C")); c.rect(M, y - 30, 3, 30, stroke=0, fill=1)
        _text(c, M + 10, y - 11, "Safety net: " + ", ".join(f"{CLASS_FULL[k]} ({v:.0%})" for k, v in alts) + " cannot be ruled out.",
              8.5, HexColor("#7F1D1D"), "Helvetica-Bold", width=W - 2 * M - 20, max_lines=1)
        _text(c, M + 10, y - 22, "Dermatologist review is recommended regardless of the top prediction.", 8, HexColor("#991B1B"))
        y -= 38
    t, a = ADVICE[risk]
    c.setFillColor(SUBTLE); c.rect(M, y - 32, W - 2 * M, 32, stroke=0, fill=1)
    c.setFillColor(HexColor(RISK_COLOR[risk])); c.rect(M, y - 32, 3, 32, stroke=0, fill=1)
    _text(c, M + 10, y - 11, f"Suggested next step: {t}", 9, INK, "Helvetica-Bold")
    _text(c, M + 10, y - 23, a, 8, MUTED, width=W - 2 * M - 20, max_lines=1)
    y -= 42

    # ---- images
    side = (W - 2 * M - 12) / 2
    side = min(side, 205)
    x0 = (W - (2 * side + 12)) / 2   # centred
    for i, (rel, cap) in enumerate(((p.image_path, "Lesion photo"), (p.gradcam_path, "Heat map: where the AI looked"))):
        x = x0 + i * (side + 12)
        im = _img(rel)
        c.setFillColor(SUBTLE); c.roundRect(x, y - side, side, side, 6, stroke=0, fill=1)
        if im:
            c.drawImage(im, x, y - side, side, side, preserveAspectRatio=True, anchor="c", mask="auto")
        else:
            _text(c, x + side / 2 - 30, y - side / 2, "Not available", 8, MUTED)
        _text(c, x, y - side - 11, cap, 7.5, MUTED)
    y -= side + 34

    # ---- probabilities
    _text(c, M, y, "CLASS PROBABILITIES", 7, MUTED, "Helvetica-Bold")
    y -= 6
    bar_x, bar_w = M + 190, W - 2 * M - 250
    for k, v in sorted(scores.items(), key=lambda kv: -kv[1]):
        y -= 13
        c.setFillColor(HexColor(CLASS_COLOR.get(k, "#64748B"))); c.circle(M + 3, y + 3, 2.4, stroke=0, fill=1)
        _text(c, M + 10, y, CLASS_FULL.get(k, k), 8.5, INK, "Helvetica-Bold" if k == p.predicted_class else "Helvetica")
        c.setFillColor(HexColor("#F1F5F9")); c.roundRect(bar_x, y, bar_w, 5, 2.5, stroke=0, fill=1)
        c.setFillColor(HexColor(CLASS_COLOR.get(k, "#64748B"))); c.roundRect(bar_x, y, max(2, bar_w * v), 5, 2.5, stroke=0, fill=1)
        _text(c, W - M - 40, y, f"{v:.1%}", 8.5, INK)
    y -= 10
    if p.notes:
        y = _text(c, M, y - 6, "Clinical notes: " + " ".join(p.notes.split()), 8, INK, width=W - 2 * M, max_lines=2) - 2

    # ---- signatures + verify (anchored to the bottom so it is always on the page)
    fy = M + 74
    c.setStrokeColor(HexColor("#94A3B8")); c.setLineWidth(0.6)
    c.line(M, fy + 22, M + 160, fy + 22)
    _text(c, M, fy + 10, f"Requested by: {requested_by or '—'}", 7.5, MUTED)
    rv = f"{reviewer_name} · {p.review_status}" if reviewer_name and p.review_status and p.review_status != "pending" else ""
    if rv:
        _text(c, M + 180, fy + 26, rv, 8.5, INK, "Helvetica-Bold")
    c.line(M + 180, fy + 22, M + 340, fy + 22)
    _text(c, M + 180, fy + 10, "Reviewing clinician signature & date", 7.5, MUTED)
    try:
        import segno
        qbuf = io.BytesIO()
        segno.make(verify_url, error="m").save(qbuf, kind="png", scale=4, border=1)
        qbuf.seek(0)
        c.drawImage(ImageReader(qbuf), W - M - 62, fy - 4, 62, 62)
    except Exception:  # noqa: BLE001
        pass
    _text(c, W - M - 160, fy + 46, "VERIFY THIS REPORT", 7, INK, "Helvetica-Bold")
    _text(c, W - M - 160, fy + 35, "Scan the code or open /verify", 7, MUTED)
    _text(c, W - M - 160, fy + 23, code, 9, INK, "Courier-Bold")

    c.setStrokeColor(LINE); c.line(M, M + 30, W - M, M + 30)
    _text(c, M, M + 20, f"Generated by SkinFair ({p.model_version or 'ensemble'}). This is an AI decision-support result. It is not a "
          "diagnosis and must be interpreted by a qualified clinician together with history, examination and, where indicated, "
          f"histopathology. Prediction ID {p.id}.", 6.5, MUTED, width=W - 2 * M, max_lines=3)
    c.showPage()
    if history:
        _history_page(c, p, history, report_no)
    c.save()
    return buf.getvalue()
