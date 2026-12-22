"""9.9: outline bare (hair-loss) areas and flaky areas on a scalp photo.

There is no open scalp photo set with drawn outlines of bald or flaky areas, so this is image analysis, not a
trained model, and the app says so:
* hair: dark, thin strands (black-hat filter) and very dark pixels; hair density is the share of hair pixels in a
  window about 1/16 of the photo wide;
* bare area: skin-coloured places where the hair density is below 6 % while hair covers at least 20 % of the photo
  (a photo with no hair at all is not outlined: it may not be a scalp);
* flakes: bright, colourless (white) or pale-yellow (greasy) spots on the skin;
* redness: skin clearly redder than the photo's typical skin.
Works best with dark hair in good light. Light-blond or grey hair is hard to tell from skin in a photo.
"""
from __future__ import annotations

import numpy as np

MAX_SIDE = 640


def _regions(mask: np.ndarray, min_frac: float) -> np.ndarray:
    import cv2
    cs, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    out = np.zeros(mask.shape, np.uint8)
    keep = [c for c in cs if cv2.contourArea(c) >= min_frac * mask.size]
    cv2.drawContours(out, keep, -1, 1, thickness=cv2.FILLED)
    return out


def _smooth(mask: np.ndarray) -> np.ndarray:
    """Rounder outlines: blur the mask and threshold again."""
    import cv2
    if not mask.any():
        return mask
    k = max(5, (min(mask.shape) // 40) | 1)
    return (cv2.GaussianBlur(mask.astype(np.float32), (k, k), 0) > 0.5).astype(np.uint8)


def analyse(img) -> dict:
    import cv2
    from lesion_outline import outline
    rgb = np.asarray(img.convert("RGB"))
    h, w = rgb.shape[:2]
    f = min(1.0, MAX_SIDE / max(h, w))
    if f < 1:
        rgb = cv2.resize(rgb, (int(w * f), int(h * f)), interpolation=cv2.INTER_AREA)
    h, w = rgb.shape[:2]
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    ycc = cv2.cvtColor(rgb, cv2.COLOR_RGB2YCrCb)

    k = max(5, int(round(min(h, w) / 60)) | 1)
    blackhat = cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    # a hair is darker than the skin around it by a share of that skin's brightness (fine skin texture on bright,
    # pink bare skin is not); very dark pixels are hair too
    local = cv2.blur(gray.astype(np.float32), (k * 4 + 1, k * 4 + 1))
    hair = (blackhat > np.maximum(18, 0.2 * local)) | (hsv[..., 2] < 55)
    hair = cv2.morphologyEx(hair.astype(np.uint8), cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    win = max(15, (min(h, w) // 16) | 1)
    density = cv2.blur(hair.astype(np.float32), (win, win))

    cr, cb = ycc[..., 1], ycc[..., 2]
    skin = ((cr >= 133) & (cr <= 180) & (cb >= 70) & (cb <= 145) & (hsv[..., 2] > 60)).astype(np.uint8)
    skin = cv2.morphologyEx(skin, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    # a flake stands out brighter than the skin right around it (white top-hat); shiny, even bare skin does not
    # (dark hair strands are closed over first, so bright skin showing between hairs is not a "peak")
    v_nohair = cv2.morphologyEx(hsv[..., 2], cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    tophat = cv2.morphologyEx(v_nohair, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k * 2 + 1, k * 2 + 1)))
    hue, sat, val = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    peak = (tophat > 25) & (val > 120)
    bright = peak & (sat < 70)                                       # white scale
    pale_yellow = peak & (hue >= 12) & (hue <= 38) & (sat < 160)     # yellow, greasy scale
    flakes = ((bright | pale_yellow) & (cv2.dilate(skin, np.ones((9, 9), np.uint8)) > 0)).astype(np.uint8)
    # flakes are small clumps; grey hairs and printed text are thin lines, which a small opening removes
    flakes = cv2.morphologyEx(flakes, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
    flake_zone = _smooth(_regions(cv2.morphologyEx(flakes, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8)), 0.003))

    hair_share = float(hair.mean())
    out: dict = {"method": "image analysis (hair strands, skin colour); not a trained outline model",
                 "hair_seen": hair_share > 0.2, "hair_cover": round(hair_share, 3)}
    if hair_share > 0.2:
        # only inside the hair-bearing part of the photo: the hull of the places with plenty of hair, so a face, ear
        # or neck next to the hair is not called a bare patch
        thick = (density > 0.2).astype(np.uint8)
        cs, _ = cv2.findContours(thick, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        zone = np.zeros_like(thick)
        big = [c for c in cs if cv2.contourArea(c) > 0.01 * thick.size]
        if big:
            cv2.fillPoly(zone, [cv2.convexHull(np.vstack(big))], 1)
        bare = ((density < 0.06) & (skin > 0) & (zone > 0)).astype(np.uint8)
        bare = cv2.morphologyEx(bare, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
        bare = _smooth(_regions(bare, 0.01))
        if bare.mean() > 0.85:          # nearly all bare: nothing to compare with
            bare[:] = 0
    else:
        bare = np.zeros_like(skin)
    skin_px = max(int(skin.sum()), 1)
    a = lab[..., 1]
    ref = float(np.median(a[skin > 0])) if skin.sum() > 50 else float(np.median(a))
    red = ((a > ref + 12) & (skin > 0)).astype(np.uint8)
    red = _regions(cv2.morphologyEx(red, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)), 0.004)
    out.update({
        "bare_share": round(float(bare.mean()), 3),
        "bare_areas": outline(bare) if bare.any() else [],
        "flake_share": round(float(flakes.sum()) / skin_px, 3),
        "flake_areas": outline(flake_zone) if flake_zone.any() else [],
        "red_share": round(float(red.sum()) / skin_px, 3),
        "red_areas": outline(red) if red.any() else [],
    })
    out["summary"] = summary(out)
    return out


def summary(r: dict) -> list[str]:
    s = []
    if not r["hair_seen"]:
        s.append("Hardly any hair is seen, so bare areas are not outlined. Part the hair and take the photo closer.")
    elif r["bare_share"] >= 0.02:
        s.append(f"Bare or thin areas: about {round(r['bare_share'] * 100)} % of the photo.")
    else:
        s.append("No clear bare patch was found.")
    if r["flake_share"] >= 0.02:
        s.append(f"White or yellow flakes on about {round(r['flake_share'] * 100)} % of the visible skin.")
    if r["red_share"] >= 0.05:
        s.append(f"Redness on about {round(r['red_share'] * 100)} % of the visible skin.")
    return s
