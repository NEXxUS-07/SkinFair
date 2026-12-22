"""9.9 "E" (evolving) check: line up two photos of the same spot and measure how it changed.

1. The AI outline (lesion_seg.onnx) is found on both photos.
2. The later photo is aligned to the earlier one: features on the skin around the spot (pores, hairs, freckles,
   other moles; SIFT or ORB points) are matched and a similarity transform (shift, turn, zoom) is
   fitted with RANSAC. The zoom corrects a different camera distance, so sizes can be compared without a ruler.
   If too few points match, a scale sticker/ruler in both photos is used; else the photos are assumed to be taken
   from the same distance (said so in the result).
3. Compared: area and widest diameter (in mm when a scale is known), asymmetry, border irregularity, the dermoscopy
   colours (new ones are a warning sign) and the mean colour (CIE dE2000).
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

import lesion_outline as lo

LIMITS = {"area_pct": 20.0, "diameter_mm": 1.0, "asymmetry": 0.05, "border": 0.05, "delta_e": 8.0}
WORK = 900


def _small(img):
    w, h = img.size
    f = min(1.0, WORK / max(w, h))
    return img.convert("RGB").resize((max(1, int(w * f)), max(1, int(h * f)))), f


def _mask_full(img, models_dir: Path) -> np.ndarray:
    import cv2
    prob = lo.predict_mask(img, models_dir, "lesion")
    m = lo.clean_mask(prob, keep="central")
    return cv2.resize(m.astype(np.uint8), img.size, interpolation=cv2.INTER_NEAREST)


def align(a, b, mask_a: np.ndarray, mask_b: np.ndarray) -> dict | None:
    """Similarity transform mapping photo b onto photo a (both PIL, same scale as the masks), or None."""
    import cv2
    ga = cv2.cvtColor(np.asarray(a), cv2.COLOR_RGB2GRAY)
    gb = cv2.cvtColor(np.asarray(b), cv2.COLOR_RGB2GRAY)
    clahe = cv2.createCLAHE(2.0, (8, 8))
    ga, gb = clahe.apply(ga), clahe.apply(gb)
    # only skin outside the spot (and a margin): the spot itself may have changed
    def outside(m):
        k = max(15, int(0.08 * max(m.shape)))
        return (cv2.dilate(m.astype(np.uint8), np.ones((k, k), np.uint8)) == 0).astype(np.uint8) * 255
    keep_a, keep_b = outside(mask_a), outside(mask_b)
    best = None
    makers = []
    if hasattr(cv2, "SIFT_create"):
        makers.append((lambda: cv2.SIFT_create(3000), cv2.NORM_L2))
    makers.append((lambda: cv2.ORB_create(4000), cv2.NORM_HAMMING))
    for make, norm in makers:
        det = make()
        # include the spot's edge region: the spot itself changes, its surroundings should not
        ka, da = det.detectAndCompute(ga, keep_a)
        kb, db = det.detectAndCompute(gb, keep_b)
        if da is None or db is None or len(ka) < 10 or len(kb) < 10:
            continue
        m = cv2.BFMatcher(norm).knnMatch(db, da, k=2)
        good = [p[0] for p in m if len(p) == 2 and p[0].distance < 0.8 * p[1].distance]
        if len(good) < 12:
            continue
        src = np.float32([kb[g.queryIdx].pt for g in good])
        dst = np.float32([ka[g.trainIdx].pt for g in good])
        M, inl = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=4.0, maxIters=4000)
        if M is None:
            continue
        n_in = int(inl.sum())
        if best is None or n_in > best["inliers"]:
            best = {"M": M, "inliers": n_in, "matches": len(good)}
    if not best or best["inliers"] < 15 or best["inliers"] / best["matches"] < 0.2:
        return None
    M = best["M"]
    scale = float(np.hypot(M[0, 0], M[1, 0]))
    if not 0.33 < scale < 3.0:
        return None
    best["scale"] = scale
    best["rotation_deg"] = float(np.degrees(np.arctan2(M[1, 0], M[0, 0])))
    return best


def _norm(mask: np.ndarray, side: int = 256) -> np.ndarray:
    """The spot rescaled so its longer side is 256 px: shape numbers then do not depend on photo size or distance."""
    import cv2
    ys, xs = np.nonzero(mask)
    crop = mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1].astype(np.float32)
    f = side / max(crop.shape)
    crop = cv2.resize(crop, (max(1, int(crop.shape[1] * f)), max(1, int(crop.shape[0] * f))), interpolation=cv2.INTER_LINEAR)
    return np.pad((cv2.GaussianBlur(crop, (5, 5), 0) > 0.5).astype(np.uint8), 8)


def _measure(img, mask: np.ndarray, mm_per_px: float | None) -> dict:
    n = _norm(mask)
    return {"asymmetry": lo.asymmetry(n)["score"], "border": lo.border(n)["irregularity"],
            "colours": lo.colours(img, mask), "area_px": int(mask.sum()),
            "diameter": lo.diameter(mask, mm_per_px), "area": lo.area(mask, mm_per_px)}


def _lab_mean(img, mask) -> np.ndarray:
    import cv2
    lab = cv2.cvtColor(np.asarray(img), cv2.COLOR_RGB2LAB).astype(np.float32)
    px = lab[mask.astype(bool)]
    return np.array([px[:, 0].mean() * 100 / 255, px[:, 1].mean() - 128, px[:, 2].mean() - 128])


def evolve(img_a, img_b, models_dir: Path, mm_a: float | None = None, mm_b: float | None = None) -> dict:
    """img_a = earlier photo, img_b = later photo. mm_a/mm_b = mm per pixel of each photo as given, if known.
    Returns the change, both outlines in photo a's frame, and the later photo aligned to the earlier one
    ("_aligned", an RGB array the caller may save)."""
    import cv2
    a, fa = _small(img_a)
    b, fb = _small(img_b)
    ma, mb = _mask_full(a, models_dir), _mask_full(b, models_dir)
    if ma.sum() < 30 or mb.sum() < 30:
        raise ValueError("The AI could not find the spot on " + ("the earlier" if ma.sum() < 30 else "the later") + " photo.")
    al = align(a, b, ma, mb)
    mmpp_a = mm_a / fa if mm_a else None
    mmpp_b = mm_b / fb if mm_b else None
    if al:
        warped = cv2.warpAffine(np.asarray(b), al["M"], a.size, flags=cv2.INTER_LINEAR, borderValue=(0, 0, 0))
        mb_in_a = cv2.warpAffine(mb, al["M"], a.size, flags=cv2.INTER_NEAREST)
        how = (f"aligned on {al['inliers']} matching skin points (zoom {al['scale']:.2f}x, turned "
               f"{al['rotation_deg']:.0f} deg), so a different camera distance is corrected")
        mm = mmpp_a or (mmpp_b / al["scale"] if mmpp_b else None)
        # shape numbers on each photo's own outline (they do not depend on size); sizes in photo a's frame
        ma_m, mb_m = _measure(a, ma, mm), _measure(b, mb, mm * al["scale"] if mm else None)
        basis = "aligned"
    else:
        warped, mb_in_a = None, None
        ma_m, mb_m = _measure(a, ma, mmpp_a), _measure(b, mb, mmpp_b)
        if mmpp_a and mmpp_b:
            basis, how = "scale", "not aligned; sizes from the scale found in both photos"
        else:
            basis, how = "photo", ("not aligned (too few matching skin points); sizes are compared as a share of the "
                                   "photo, which is only fair when both photos were taken from the same distance")
    if basis == "aligned":
        area_pct = 100 * (float(mb_in_a.sum()) - float(ma.sum())) / float(ma.sum())
    elif basis == "scale":
        area_pct = 100 * (float(mb.sum()) * mmpp_b ** 2 - float(ma.sum()) * mmpp_a ** 2) / (float(ma.sum()) * mmpp_a ** 2)
    else:
        area_pct = 100 * (float(mb.sum()) / mb.size - float(ma.sum()) / ma.size) / (float(ma.sum()) / ma.size)
    da, db = ma_m["diameter"].get("mm"), mb_m["diameter"].get("mm")
    de = float(delta_e2000(_lab_mean(a, ma), _lab_mean(Image_from(warped) if warped is not None else b,
                                                         mb_in_a if mb_in_a is not None else mb)))
    ca, cb = set(ma_m["colours"]["present"]), set(mb_m["colours"]["present"])
    new_cols = sorted(cb - ca)
    new_susp = sorted(set(mb_m["colours"].get("suspicious") or []) - set(ma_m["colours"].get("suspicious") or []))
    findings = []
    notes = []
    if basis == "photo":   # sizes cannot be compared fairly: shown, but not counted as a change
        notes.append("Size not compared: the photos could not be lined up and have no scale. Put the SkinFair scale "
                     "sticker next to the spot, or take both photos from the same distance with the guide circle.")
    elif abs(area_pct) >= LIMITS["area_pct"]:
        findings.append(f"{'Larger' if area_pct > 0 else 'Smaller'} by {abs(area_pct):.0f}% in area")
    if da and db and db - da >= LIMITS["diameter_mm"]:
        findings.append(f"Widest diameter grew {da:.1f} -> {db:.1f} mm")
    if mb_m["asymmetry"] - ma_m["asymmetry"] >= LIMITS["asymmetry"]:
        findings.append(f"More asymmetric ({ma_m['asymmetry'] * 100:.0f}% -> {mb_m['asymmetry'] * 100:.0f}% mismatch)")
    if mb_m["border"] - ma_m["border"] >= LIMITS["border"]:
        findings.append(f"Edge more irregular ({ma_m['border']:.2f} -> {mb_m['border']:.2f})")
    if new_susp:
        findings.append("New " + ", ".join(new_susp) + " areas (a warning sign in dermoscopy)")
    elif new_cols:
        findings.append("New colour: " + ", ".join(new_cols))
    if de >= LIMITS["delta_e"]:
        findings.append(f"Overall colour changed (dE {de:.1f})")
    h, w = ma.shape
    return {
        "method": "AI outline" + (", aligned" if basis == "aligned" else ""),
        "basis": basis, "alignment": how,
        "evolving": bool(findings), "verdict": "changed" if findings else "stable", "findings": findings, "notes": notes,
        "change": {"area_pct": round(float(area_pct), 1), "diameter_mm": [da, db] if da and db else None,
                   "asymmetry": [round(ma_m["asymmetry"], 3), round(mb_m["asymmetry"], 3)],
                   "border": [round(ma_m["border"], 3), round(mb_m["border"], 3)],
                   "colours": [ma_m["colours"]["count"], mb_m["colours"]["count"]], "new_colours": new_cols,
                   "delta_e": round(de, 1)},
        "outline_a": (lo.outline(ma) or [None])[0],
        "outline_b_on_a": (lo.outline(mb_in_a) or [None])[0] if mb_in_a is not None else None,
        "outline_b": (lo.outline(mb) or [None])[0],
        "limits": LIMITS,
        "_aligned": warped,
    }


def delta_e2000(lab1, lab2) -> float:
    """CIEDE2000 colour difference (Sharma et al. 2005); same as backend/services/lesion_change.py."""
    import math
    L1, a1, b1 = (float(v) for v in lab1)
    L2, a2, b2 = (float(v) for v in lab2)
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


def Image_from(arr):
    from PIL import Image
    return Image.fromarray(arr)
