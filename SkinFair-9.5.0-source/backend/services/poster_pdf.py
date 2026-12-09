"""A4 clinic poster as a PDF: clinic name, headline, a large QR code to get the app, three steps and the notice."""
from __future__ import annotations

import io

from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfgen import canvas

INK, MUTED, SUBTLE = HexColor("#0F172A"), HexColor("#475569"), HexColor("#F1F5F9")
COLORS = {"green": "#157F46", "blue": "#2563EB", "violet": "#7C3AED", "teal": "#0D9488", "rose": "#E11D48", "orange": "#EA580C"}
STEPS = [("Scan the code", "Download the app (Android) or open it in your browser."),
         ("Sign up as a patient", "Takes a minute. Your photos stay with this clinic."),
         ("Photograph the spot", "Get an explained result, then ask a doctor for a check-up.")]


def _center(c, y, s, size, font="Helvetica-Bold", color=INK, width=170 * mm, leading=None) -> float:
    c.setFont(font, size)
    c.setFillColor(color)
    for ln in simpleSplit(s, font, size, width):
        c.drawCentredString(A4[0] / 2, y, ln)
        y -= leading or size * 1.18
    return y


def _logo(c, x, y, s, color):
    """The app logo mark."""
    from services.logo_mark import draw_mark
    draw_mark(c, x, y + s * 0.22, s, HexColor(color))


def build_poster_pdf(clinic: str, url: str, headline: str, sub: str, color: str = "green") -> bytes:
    import segno
    accent = COLORS.get(color, COLORS["green"])
    W, H = A4
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    c.setTitle(f"SkinFair poster - {clinic}")
    # top band
    c.setFillColor(HexColor(accent))
    c.rect(0, H - 9 * mm, W, 9 * mm, stroke=0, fill=1)
    # brand
    _logo(c, W / 2 - 48 * mm, H - 33 * mm, 13 * mm, accent)
    c.setFont("Helvetica-Bold", 26)
    c.setFillColor(INK)
    c.drawString(W / 2 - 31 * mm, H - 29 * mm, "SkinFair")
    y = _center(c, H - 42 * mm, clinic, 15, "Helvetica-Bold", MUTED)
    y = _center(c, y - 10 * mm, headline, 34, leading=40)
    y = _center(c, y - 3 * mm, sub, 15, "Helvetica", MUTED, width=150 * mm, leading=20)
    # QR code
    q = 82 * mm
    qbuf = io.BytesIO()
    segno.make(url, error="m").save(qbuf, kind="png", scale=12, border=1)
    qbuf.seek(0)
    qy = y - 8 * mm - q
    c.setFillColor(SUBTLE)
    c.roundRect(W / 2 - q / 2 - 5 * mm, qy - 5 * mm, q + 10 * mm, q + 10 * mm, 6 * mm, stroke=0, fill=1)
    c.drawImage(ImageReader(qbuf), W / 2 - q / 2, qy, q, q)
    y = _center(c, qy - 13 * mm, "Scan with your phone camera", 20, color=HexColor(accent))
    # the address itself, readable from a distance, for phones that cannot scan
    site = url.replace("https://", "").replace("http://", "").split("/get-app")[0].rstrip("/")
    y = _center(c, y - 1 * mm, f"or open  {site}", 13, "Helvetica-Bold", INK, width=180 * mm)
    # steps
    bw, gap, bh = 54 * mm, 6 * mm, 40 * mm
    x0 = (W - 3 * bw - 2 * gap) / 2
    by = y - 8 * mm - bh
    for i, (t, d) in enumerate(STEPS):
        x = x0 + i * (bw + gap)
        c.setFillColor(SUBTLE)
        c.roundRect(x, by, bw, bh, 4 * mm, stroke=0, fill=1)
        c.setFillColor(HexColor(accent))
        c.circle(x + 9 * mm, by + bh - 9 * mm, 4.5 * mm, stroke=0, fill=1)
        c.setFillColor(white)
        c.setFont("Helvetica-Bold", 13)
        c.drawCentredString(x + 9 * mm, by + bh - 10.6 * mm, str(i + 1))
        c.setFillColor(INK)
        c.setFont("Helvetica-Bold", 12)
        c.drawString(x + 5 * mm, by + bh - 20 * mm, t)
        c.setFont("Helvetica", 9.5)
        c.setFillColor(MUTED)
        ty = by + bh - 26 * mm
        for ln in simpleSplit(d, "Helvetica", 9.5, bw - 10 * mm)[:3]:
            c.drawString(x + 5 * mm, ty, ln)
            ty -= 12
    # notice
    c.setFont("Helvetica", 8)
    c.setFillColor(MUTED)
    c.drawCentredString(W / 2, 12 * mm, "SkinFair is decision support, not a diagnosis. In an emergency call your local emergency number.")
    c.drawCentredString(W / 2, 8 * mm, url.replace("https://", "").replace("http://", ""))
    c.showPage()
    c.save()
    return buf.getvalue()
