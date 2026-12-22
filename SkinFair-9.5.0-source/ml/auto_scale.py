"""9.9: find the size scale in a photo by itself, so a wound or spot can be measured in mm without tapping two points.

Three kinds of reference, tried in this order:
1. The SkinFair scale sticker: a printed 4x4 ArUco marker (id 7) whose black square is 20 mm wide
   (frontend/public/scale-sticker.svg, print at 100 %). Found reliably; the most accurate.
2. A ruler: the evenly spaced millimetre ticks along a straight edge (strongest repeat of 3-60 px).
3. A coin: a round, evenly lit metal disc. Coins differ by country and series, so its real width must be given
   (coin_mm); without it no coin is used.

Every result says how it was found and where (points as fractions of the photo) so the app can draw it and the user
can check it or tap two points instead. Returns mm_per_px for the photo as given.
"""
from __future__ import annotations

import math

import numpy as np

MARKER_ID = 7
MARKER_MM = 20.0
MAX_SIDE = 1600


def _gray(img):
    import cv2
    a = np.asarray(img.convert("RGB"))
    h, w = a.shape[:2]
    f = min(1.0, MAX_SIDE / max(h, w))
    if f < 1:
        a = cv2.resize(a, (int(w * f), int(h * f)), interpolation=cv2.INTER_AREA)
    return a, cv2.cvtColor(a, cv2.COLOR_RGB2GRAY), f


def find_marker(rgb, gray) -> dict | None:
    import cv2
    det = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50), cv2.aruco.DetectorParameters())
    corners, ids, _ = det.detectMarkers(gray)
    if ids is None:
        return None
    for c, i in zip(corners, ids.ravel()):
        if int(i) != MARKER_ID:
            continue
        p = c.reshape(4, 2)
        sides = [float(np.linalg.norm(p[j] - p[(j + 1) % 4])) for j in range(4)]
        if min(sides) < 12:
            continue
        skew = max(sides) / min(sides)
        return {"method": "sticker", "px_per_mm": float(np.mean(sides)) / MARKER_MM,
                "confidence": round(float(max(0.5, 1.0 - (skew - 1.0))), 2), "corners": p.tolist(),
                "label": f"SkinFair scale sticker ({MARKER_MM:.0f} mm)"}
    return None


def _period(profile: np.ndarray, lo: int = 5, hi: int = 60) -> tuple[float, float]:
    """Millimetre tick spacing (px) in a 1-D signal and how strong it is (0-1). A ruler's ticks give a repeat that
    holds for many periods (peaks at 1, 2 and 3 periods) with a clear dip half-way between ticks. The longer 5 and
    10 mm marks repeat too, so the shortest spacing that passes is taken."""
    x = profile - profile.mean()
    if x.std() < 1e-6:
        return 0.0, 0.0
    x = x / x.std()
    n = len(x)
    ac = np.correlate(x, x, "full")[n - 1:] / np.arange(n, 0, -1)
    hi = min(hi, n // 15)                       # at least 15 ticks along the edge
    if hi <= lo + 2:
        return 0.0, 0.0
    cands = [k for k in range(lo, hi) if ac[k] >= ac[k - 1] and ac[k] >= ac[k + 1] and ac[k] > 0.3]
    for k0 in cands:
        a, b, c = ac[k0 - 1], ac[k0], ac[k0 + 1]
        den = a - 2 * b + c
        k = k0 + float(np.clip(0.5 * (a - c) / den, -0.5, 0.5) if den else 0.0)
        peaks = [float(ac[max(int(round(m * k)) - 1, 0):int(round(m * k)) + 2].max()) for m in (1, 2, 3)]
        if float(ac[int(round(k / 2))]) < 0.0 and min(peaks) > 0.3:
            return float(k), min(peaks)
    return 0.0, 0.0


def find_ruler(rgb, gray) -> dict | None:
    import cv2
    if max(gray.shape) < 600:                   # too few pixels to see millimetre ticks
        return None
    edges = cv2.Canny(cv2.GaussianBlur(gray, (3, 3), 0), 60, 160)
    h, w = gray.shape
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180, 80, minLineLength=int(0.35 * max(h, w)), maxLineGap=8)
    if lines is None:
        return None
    best = None
    for x1, y1, x2, y2 in lines.reshape(-1, 4)[:12]:
        ang = math.degrees(math.atan2(y2 - y1, x2 - x1))
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        rot = cv2.getRotationMatrix2D((cx, cy), ang, 1.0)
        r = cv2.warpAffine(gray, rot, (w, h), flags=cv2.INTER_LINEAR, borderValue=0)
        ln = int(math.hypot(x2 - x1, y2 - y1))
        x0 = int(max(0, cx - ln / 2))
        for side in (-1, 1):                           # ticks lie on one side of the edge
            ya, yb = sorted((int(cy), int(cy + side * max(12, 0.06 * h))))
            ya, yb = max(0, ya), min(h, yb)
            band = r[ya:yb, x0:x0 + ln].astype(np.float32)
            if band.shape[0] < 6 or band.shape[1] < 120:
                continue
            gx = np.abs(np.diff(band, axis=1)).mean(0)
            p, s = _period(gx)
            if p and s > 0.4 and (best is None or s > best[1]):
                best = (p, s, ang, (cx, cy), ln)
    if not best:
        return None
    p, s, ang, (cx, cy), ln = best
    # two points 10 mm apart along the ruler edge, for drawing
    dx, dy = math.cos(math.radians(ang)) * 5 * p, math.sin(math.radians(ang)) * 5 * p
    return {"method": "ruler", "px_per_mm": float(p), "confidence": round(min(1.0, s), 2),
            "points": [[cx - dx, cy - dy], [cx + dx, cy + dy]], "label": "ruler millimetre marks"}


def find_coin(rgb, gray, coin_mm: float | None) -> dict | None:
    import cv2
    if not coin_mm:
        return None
    h, w = gray.shape
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    found = []
    for ch in (gray, hsv[..., 1]):
        c = cv2.HoughCircles(cv2.medianBlur(ch, 5), cv2.HOUGH_GRADIENT, dp=1.2, minDist=min(h, w) / 6, param1=80,
                             param2=40, minRadius=int(min(h, w) * 0.04), maxRadius=int(min(h, w) * 0.35))
        if c is not None:
            found.extend(c.reshape(-1, 3)[:6].tolist())
    if not found:
        return None
    circles = np.array(found)
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F))
    grads = []
    for ch in (gray, hsv[..., 1]):
        sm = cv2.GaussianBlur(ch, (5, 5), 0).astype(np.float32)
        grads.append((cv2.Sobel(sm, cv2.CV_32F, 1, 0), cv2.Sobel(sm, cv2.CV_32F, 0, 1)))
    best = None
    for x, y, r in circles:
        m = np.zeros_like(gray, np.uint8)
        cv2.circle(m, (int(x), int(y)), int(r * 0.85), 1, -1)
        sel = m.astype(bool)
        if sel.sum() < 50:
            continue
        sat = float(hsv[..., 1][sel].mean())
        val = float(hsv[..., 2][sel].mean())
        detail = float(lap[sel].mean())            # embossing: coins have fine relief, lesions and wounds are smooth
        ring = cv2.circle(np.zeros_like(gray, np.uint8), (int(x), int(y)), int(r), 1, 2).astype(bool)
        edge = float(np.abs(cv2.Sobel(gray, cv2.CV_32F, 1, 1))[ring].mean())
        t = np.linspace(0, 2 * np.pi, 96, endpoint=False)
        px = np.clip((x + r * np.cos(t)).astype(int), 0, w - 1)
        py = np.clip((y + r * np.sin(t)).astype(int), 0, h - 1)
        support = 0.0
        for sx, sy in grads:
            gx_, gy_ = sx[py, px], sy[py, px]
            mag = np.hypot(gx_, gy_) + 1e-6
            radial = np.abs(gx_ * np.cos(t) + gy_ * np.sin(t)) / mag
            support = max(support, float(((mag > 40) & (radial > 0.8)).mean()))
        if support < 0.85:                         # a coin's rim is a sharp, unbroken circle
            continue
        metal = sat < 90 or (15 <= float(np.median(hsv[..., 0][sel])) <= 32 and val > 110)
        score = (edge / 40) + (detail / 15) + (0.5 if metal else -1)
        if metal and val > 70 and (best is None or score > best[0]):
            best = (score, x, y, r)
    if not best:
        return None
    sc, x, y, r = best
    return {"method": "coin", "px_per_mm": float(2 * r / coin_mm), "confidence": round(float(min(0.9, 0.3 + sc / 6)), 2),
            "circle": [float(x), float(y), float(r)], "label": f"coin ({coin_mm:g} mm)"}


def detect(img, coin_mm: float | None = None) -> dict:
    """{found, method, mm_per_px (for the photo as given), confidence, label, shapes (fractions of the photo)}."""
    rgb, gray, f = _gray(img)
    h, w = gray.shape
    res = find_marker(rgb, gray) or find_ruler(rgb, gray) or find_coin(rgb, gray, coin_mm)
    if not res:
        return {"found": False, "message": "No scale found. Put the SkinFair scale sticker, a ruler or a coin next to "
                                           "the spot, in the same plane, and take the photo straight on."}
    px_per_mm = res["px_per_mm"] / f                 # back to the photo's own pixels
    out = {"found": True, "method": res["method"], "label": res["label"], "confidence": res["confidence"],
           "mm_per_px": round(1.0 / px_per_mm, 6), "px_per_mm": round(px_per_mm, 3)}
    if "corners" in res:
        out["polygon"] = [[round(x / w, 4), round(y / h, 4)] for x, y in res["corners"]]
    if "points" in res:
        out["line"] = [[round(x / w, 4), round(y / h, 4)] for x, y in res["points"]]
    if "circle" in res:
        x, y, r = res["circle"]
        out["circle"] = [round(x / w, 4), round(y / h, 4), round(r / w, 4)]
    return out


def sticker_svg(copies: int = 12) -> str:
    """An A4 sheet of scale stickers, each 20 mm black square plus a white margin and a 10 mm check bar."""
    import cv2
    bits = cv2.aruco.generateImageMarker(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50), MARKER_ID, 6)
    cell = MARKER_MM / 6
    parts = ['<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">',
             '<rect width="210" height="297" fill="#fff"/>',
             '<text x="105" y="14" font-family="sans-serif" font-size="5" text-anchor="middle">SkinFair scale stickers: '
             'print at 100 % (no "fit to page"). Each black square must measure 20 mm.</text>']
    cols, gap = 4, 48
    for k in range(copies):
        ox, oy = 15 + (k % cols) * gap, 26 + (k // cols) * 62
        parts.append(f'<rect x="{ox - 3}" y="{oy - 3}" width="{MARKER_MM + 6}" height="{MARKER_MM + 18}" fill="none" '
                     f'stroke="#bbb" stroke-width="0.2" stroke-dasharray="1 1"/>')
        for i in range(6):
            for j in range(6):
                if bits[i, j] < 128:
                    parts.append(f'<rect x="{ox + j * cell:.3f}" y="{oy + i * cell:.3f}" width="{cell + 0.02:.3f}" '
                                 f'height="{cell + 0.02:.3f}" fill="#000"/>')
        parts.append(f'<rect x="{ox}" y="{oy + MARKER_MM + 4}" width="10" height="1.2" fill="#000"/>'
                     f'<text x="{ox + 12}" y="{oy + MARKER_MM + 5.2}" font-family="sans-serif" font-size="3">10 mm</text>')
    parts.append("</svg>")
    return "\n".join(parts)
