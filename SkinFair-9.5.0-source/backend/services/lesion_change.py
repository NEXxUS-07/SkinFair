"""Lesion change between two photos of the same spot (ABCDE "Evolving").

For each photo the lesion is outlined automatically (darkest connected region near the centre, after removing hair
and glare), then measured:
  * size       share of the photo covered by the lesion (only comparable when both photos are taken from a similar
               distance, e.g. with the guided camera's circle; the result says so),
  * colour     mean colour in CIE L*a*b* and the CIEDE2000 colour difference between the two photos,
  * border     irregularity = perimeter² / (4π·area) (1 = perfect circle),
  * asymmetry  share of the lesion that does not overlap its mirror image about the main axes,
  * colours    number of distinct colour clusters inside the lesion.
Thresholds follow common teledermatology practice; they flag a change for a doctor to look at, they do not diagnose.
"""
from __future__ import annotations

import math
from pathlib import Path

import cv2
import numpy as np

SIZE = 512
THRESH = {"size_pct": 20.0, "delta_e": 8.0, "border_pct": 15.0, "asym_pts": 0.08}


class LesionNotFound(ValueError):
    pass


def _load(path: Path) -> np.ndarray:
    img = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if img is None:
        raise LesionNotFound("The photo could not be read.")
    h, w = img.shape[:2]
    side = min(h, w)  # centre square, then a fixed size, so both photos are measured the same way
    img = img[(h - side) // 2:(h + side) // 2, (w - side) // 2:(w + side) // 2]
    return cv2.resize(img, (SIZE, SIZE), interpolation=cv2.INTER_AREA)


def _remove_hair(img: np.ndarray) -> np.ndarray:
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (17, 17))
    blackhat = cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, kernel)
    _, hair = cv2.threshold(blackhat, 12, 255, cv2.THRESH_BINARY)
    return cv2.inpaint(img, hair, 5, cv2.INPAINT_TELEA)


# Static circular field of view, shared by alignment and longitudinal checks.
_y, _x = np.ogrid[:SIZE, :SIZE]
FIELD = ((_y - SIZE / 2) ** 2 + (_x - SIZE / 2) ** 2) < (SIZE * 0.48) ** 2
FIELD.setflags(write=False)


def segment(img: np.ndarray) -> np.ndarray:
    """Binary mask (uint8 0/1) of the lesion."""
    clean = _remove_hair(img)
    lab = cv2.cvtColor(clean, cv2.COLOR_BGR2LAB)
    L = cv2.GaussianBlur(lab[:, :, 0], (7, 7), 0)
    # lesions are darker than the surrounding skin; Otsu on lightness, ignoring dark vignette corners
    centre = FIELD
    t, _ = cv2.threshold(L[centre].reshape(-1, 1), 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    mask = ((L < t) & centre).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    n, labels, stats, cents = cv2.connectedComponentsWithStats(mask, 8)
    if n <= 1:
        raise LesionNotFound("No lesion found in the photo.")
    # the largest component weighted towards the centre of the photo
    best, score = 0, -1.0
    for i in range(1, n):
        area = stats[i, cv2.CC_STAT_AREA]
        d = math.hypot(cents[i][0] - SIZE / 2, cents[i][1] - SIZE / 2) / SIZE
        s = area * (1.0 - min(d, 0.7))
        if s > score:
            best, score = i, s
    out = (labels == best).astype(np.uint8)
    out = cv2.morphologyEx(out, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
    contours, _ = cv2.findContours(out, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    filled = np.zeros_like(out)
    cv2.drawContours(filled, [max(contours, key=cv2.contourArea)], -1, 1, thickness=cv2.FILLED)
    area = filled.sum() / filled.size
    if area < 0.004 or area > 0.9:
        raise LesionNotFound("The lesion could not be outlined reliably (too small or fills the whole photo).")
    return filled


def _asymmetry(mask: np.ndarray) -> float:
    m = cv2.moments(mask, binaryImage=True)
    cx, cy = m["m10"] / m["m00"], m["m01"] / m["m00"]
    angle = 0.5 * math.degrees(math.atan2(2 * m["mu11"], m["mu20"] - m["mu02"]))
    rot = cv2.getRotationMatrix2D((cx, cy), angle, 1.0)
    rot[0, 2] += SIZE / 2 - cx
    rot[1, 2] += SIZE / 2 - cy
    aligned = cv2.warpAffine(mask, rot, (SIZE, SIZE), flags=cv2.INTER_NEAREST)
    a = aligned.sum()
    lr = np.logical_xor(aligned, aligned[:, ::-1]).sum() / (2 * a)
    ud = np.logical_xor(aligned, aligned[::-1, :]).sum() / (2 * a)
    return float((lr + ud) / 2)


def _colours(lab_px: np.ndarray) -> int:
    if len(lab_px) < 50:
        return 1
    data = lab_px[:: max(1, len(lab_px) // 4000)].astype(np.float32)
    best = 1
    for k in (2, 3, 4, 5):
        _, labels, centres = cv2.kmeans(data, k, None, (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.5), 3,
                                        cv2.KMEANS_PP_CENTERS)
        share = np.bincount(labels.ravel(), minlength=k) / len(labels)
        dists = [np.linalg.norm(centres[i] - centres[j]) for i in range(k) for j in range(i + 1, k)
                 if share[i] > 0.05 and share[j] > 0.05]
        if dists and min(dists) > 14:   # clusters must be visibly different colours
            best = int((share > 0.05).sum())
    return best


def measure(path: Path) -> dict:
    img = _load(path)
    mask = segment(img)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    c = max(contours, key=cv2.contourArea)
    area = float(mask.sum())
    perim = cv2.arcLength(c, True)
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
    # OpenCV 8-bit Lab -> CIE L*a*b*
    lab_cie = np.dstack([lab[:, :, 0] * 100 / 255, lab[:, :, 1] - 128, lab[:, :, 2] - 128])
    px = lab_cie[mask.astype(bool)]
    # smooth the traced border a little for display (moving average along the closed contour)
    pts = c[:, 0, :].astype(np.float32)
    k = 9
    pad = np.vstack([pts[-k:], pts, pts[:k]])
    smooth = np.stack([np.convolve(pad[:, i], np.ones(2 * k + 1) / (2 * k + 1), mode="same")[k:-k] for i in (0, 1)], 1)
    approx = cv2.approxPolyDP(smooth.reshape(-1, 1, 2).astype(np.float32), 1.5, True)[:, 0, :]
    if len(approx) > 120:
        approx = approx[:: math.ceil(len(approx) / 120)]
    return {
        "area_pct": round(100 * area / mask.size, 2),
        "lab": [round(float(v), 2) for v in px.mean(0)],
        "border_irregularity": round(perim ** 2 / (4 * math.pi * area), 3),
        "asymmetry": round(_asymmetry(mask), 3),
        "colours": _colours(px),
        "outline": [[round(float(x) / SIZE, 4), round(float(y) / SIZE, 4)] for x, y in approx],
    }


def delta_e2000(lab1, lab2) -> float:
    """CIEDE2000 colour difference (Sharma et al. 2005)."""
    L1, a1, b1 = lab1
    L2, a2, b2 = lab2
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cm = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360
    h2p = math.degrees(math.atan2(b2, a2p)) % 360
    dLp, dCp = L2 - L1, C2p - C1p
    dhp = 0.0 if C1p * C2p == 0 else (h2p - h1p if abs(h2p - h1p) <= 180 else h2p - h1p - 360 if h2p - h1p > 180 else h2p - h1p + 360)
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dhp / 2))
    Lpm, Cpm = (L1 + L2) / 2, (C1p + C2p) / 2
    if C1p * C2p == 0:
        hpm = h1p + h2p
    elif abs(h1p - h2p) <= 180:
        hpm = (h1p + h2p) / 2
    else:
        hpm = (h1p + h2p + 360) / 2 if h1p + h2p < 360 else (h1p + h2p - 360) / 2
    T = (1 - 0.17 * math.cos(math.radians(hpm - 30)) + 0.24 * math.cos(math.radians(2 * hpm))
         + 0.32 * math.cos(math.radians(3 * hpm + 6)) - 0.20 * math.cos(math.radians(4 * hpm - 63)))
    dtheta = 30 * math.exp(-(((hpm - 275) / 25) ** 2))
    Rc = 2 * math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7))
    Sl = 1 + 0.015 * (Lpm - 50) ** 2 / math.sqrt(20 + (Lpm - 50) ** 2)
    Sc, Sh = 1 + 0.045 * Cpm, 1 + 0.015 * Cpm * T
    Rt = -math.sin(math.radians(2 * dtheta)) * Rc
    return math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


def compare(path_a: Path, path_b: Path) -> dict:
    a, b = measure(path_a), measure(path_b)
    size = 100 * (b["area_pct"] - a["area_pct"]) / a["area_pct"]
    border = 100 * (b["border_irregularity"] - a["border_irregularity"]) / a["border_irregularity"]
    de = delta_e2000(a["lab"], b["lab"])
    asym = b["asymmetry"] - a["asymmetry"]
    darker = b["lab"][0] < a["lab"][0] - 3
    findings = []
    if abs(size) >= THRESH["size_pct"]:
        findings.append(f"{'Larger' if size > 0 else 'Smaller'} by {abs(size):.0f}%")
    if de >= THRESH["delta_e"]:
        findings.append(f"Colour changed (ΔE {de:.1f}{', darker' if darker else ''})")
    if b["colours"] > a["colours"]:
        findings.append(f"More colours ({a['colours']} → {b['colours']})")
    if border >= THRESH["border_pct"]:
        findings.append(f"Border more irregular (+{border:.0f}%)")
    if asym >= THRESH["asym_pts"]:
        findings.append(f"More asymmetric (+{asym * 100:.0f} points)")
    verdict = "changed" if findings else "stable"
    return {
        "a": a, "b": b, "verdict": verdict, "findings": findings,
        "change": {"size_pct": round(size, 1), "delta_e": round(de, 1), "border_pct": round(border, 1),
                   "asymmetry_pts": round(asym * 100, 1), "colours": [a["colours"], b["colours"]]},
        "thresholds": THRESH,
        "note": "Size is compared as a share of the photo: it is only meaningful when both photos were taken from a "
                "similar distance (use the guided camera's circle). This flags changes for a doctor to look at; it is "
                "not a diagnosis.",
    }
