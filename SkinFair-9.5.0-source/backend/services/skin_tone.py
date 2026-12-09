"""Skin tone of a photo: Individual Typology Angle (ITA) of the healthy skin around the spot, mapped to the
Fitzpatrick scale (I = very light … VI = dark). Used for the fairness check on this clinic's own reviewed cases.

ITA = arctan((L* − 50) / b*) in degrees (Chardon et al. 1991); bands as in ml/skin_tone_fairness.py. It is an
estimate from the photo's colours (lighting and camera affect it), so a value the clinician enters always wins.
"""
from __future__ import annotations

import numpy as np

# (Fitzpatrick type, lower ITA bound): > 55 very light (I), 41–55 light (II), 28–41 intermediate (III),
# 10–28 tan (IV), −30–10 brown (V), < −30 dark (VI)
BANDS = [(1, 55), (2, 41), (3, 28), (4, 10), (5, -30), (6, -999)]
NAMES = {1: "I (very light)", 2: "II (light)", 3: "III (intermediate)", 4: "IV (tan)", 5: "V (brown)", 6: "VI (dark)"}


def _lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float64) / 255.0
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    xyz = c @ np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]]).T
    xyz /= np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def ita(img) -> float:
    """Median ITA (degrees) of healthy-skin pixels: outside a central lesion disc, not dark, not vignetted."""
    a = np.asarray(img.convert("RGB").resize((160, 160)))
    h, w = a.shape[:2]
    lab = _lab(a)
    yy, xx = np.mgrid[:h, :w]
    r = np.hypot(yy - h / 2, xx - w / 2) / (min(h, w) / 2)
    L = lab[..., 0]
    mask = (r > 0.55) & (r < 0.95) & (L > 25)
    if mask.sum() > 50:
        mask &= L >= np.percentile(L[mask], 40)
    if mask.sum() < 50:
        mask = L > np.percentile(L, 60)
    Lm, bm = L[mask], lab[..., 2][mask]
    return float(np.median(np.degrees(np.arctan2(Lm - 50, np.where(np.abs(bm) < 1e-3, 1e-3, bm)))))


def fitzpatrick(img) -> int | None:
    try:
        v = ita(img)
    except Exception:  # noqa: BLE001 - an estimate must never break an analysis
        return None
    return next(t for t, lo in BANDS if v > lo)
