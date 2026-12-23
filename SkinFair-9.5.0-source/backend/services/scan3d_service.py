"""10.0 3D skin scan: move the phone a little around a spot (3-8 photos); the app builds a height map of the spot and
measures how raised it is.

How it works (classical multi-view geometry, no cloud):
1. Every photo is matched to the middle one (ORB features) and the skin plane is aligned with a homography (RANSAC).
2. What is still moving after that alignment is parallax, which only things above (or below) the skin plane have.
   Dense optical flow measures it per pixel; its size is proportional to height.
3. Decomposing the homography with an approximate camera gives the camera move relative to its distance (t/d), and
   a scale in the photo (SkinFair sticker, ruler or coin: mm per pixel) turns parallax into millimetres:
       height_mm ~= parallax_px * mm_per_px / (t/d)
   Without a scale only the shape (relative height) is shown.
4. The spread between the photos gives the +/- range; below the noise the answer is "too flat to measure".
Checked on synthetic bumps of known height (tests/test_v10_features.py).
"""
from __future__ import annotations

import logging

import numpy as np
from PIL import Image

log = logging.getLogger("skinfair.scan3d")
TEXTURE_MIN = 1.8   # fine-texture strength (grey levels) needed to measure depth; real skin photos measure 2.3-8.6
WORK = 960          # long side used for the maths (parallax of a raised spot is only 1-3 px)
GRID = 48           # height map sent to the app (GRID x GRID)


class ScanError(ValueError):
    """Shown to the person."""


def _gray(img: Image.Image) -> np.ndarray:
    import cv2
    im = img.convert("RGB")
    k = WORK / max(im.size)
    im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    return cv2.cvtColor(np.asarray(im), cv2.COLOR_RGB2GRAY)


def _homography(ref: np.ndarray, img: np.ndarray, boost: bool = False):
    import cv2
    orb = cv2.ORB_create(3000, fastThreshold=8)
    if boost:   # second try on smooth, low-contrast skin: features on a locally contrast-boosted copy (CLAHE)
        clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
        ref, img = clahe.apply(ref), clahe.apply(img)
    k1, d1 = orb.detectAndCompute(ref, None)
    k2, d2 = orb.detectAndCompute(img, None)
    if d1 is None or d2 is None or len(k1) < 30 or len(k2) < 30:
        return None, 0
    m = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(d2, d1, k=2)
    good = [a for a, b in (x for x in m if len(x) == 2) if a.distance < 0.78 * b.distance]
    if len(good) < 25:
        return None, len(good)
    src = np.float32([k2[g.queryIdx].pt for g in good])
    dst = np.float32([k1[g.trainIdx].pt for g in good])
    H, mask = cv2.findHomography(src, dst, cv2.USAC_MAGSAC if hasattr(cv2, "USAC_MAGSAC") else cv2.RANSAC, 2.0)
    return H, int(mask.sum()) if mask is not None else 0


def _t_over_d(H: np.ndarray, f: float, c: tuple[float, float]) -> float:
    """|camera move| / distance to the skin, from the plane homography (best of the physical solutions)."""
    import cv2
    K = np.array([[f, 0, c[0]], [0, f, c[1]], [0, 0, 1]], dtype=np.float64)
    n, Rs, Ts, Ns = cv2.decomposeHomographyMat(np.linalg.inv(H), K)
    best = None
    for R, t, nn in zip(Rs, Ts, Ns):
        if nn[2, 0] <= 0:   # the plane faces the camera
            continue
        v = float(np.linalg.norm(t))
        best = v if best is None else min(best, v)
    return best or 0.0


def analyse(images: list[Image.Image], mm_per_px: float | None = None, focal_frac: float = 0.82) -> dict:
    """images: photos of the same spot from slightly different angles (first = any). mm_per_px: for the ORIGINAL
    size of the middle photo (from the scale check), or None. focal_frac: focal length / image width (phones ~0.75-0.9)."""
    import cv2

    if len(images) < 3:
        raise ScanError("Take at least 3 photos, moving the phone a little to the side between them.")
    images = images[:8]
    mid = len(images) // 2
    orig_w = images[mid].width
    grays = [_gray(im) for im in images]
    # too little fine texture (smooth or dark skin in dim light): the depth cannot be measured reliably, so say so
    # instead of reading low or flat. Synthetic checks: texture >= 2.2 measured well, <= 1.6 read low or flat; real clinical photos are 2.3-8.6.
    ref0 = grays[mid].astype(np.float32)
    texture = float((ref0 - cv2.GaussianBlur(ref0, (0, 0), 3)).std())
    if texture < TEXTURE_MIN:
        raise ScanError("Not enough visible skin texture in these photos to measure the height. Use bright, even light "
                        "(daylight or the flash), move a little closer and keep the spot sharp, then try again.")
    ref = grays[mid]
    h, w = ref.shape
    k_work = w / orig_w
    f = focal_frac * w
    c = (w / 2, h / 2)
    fields, tds, used = [], [], 0
    for i, g in enumerate(grays):
        if i == mid:
            continue
        if g.shape != ref.shape:
            g = cv2.resize(g, (w, h))
        H, inl = _homography(ref, g)
        if H is None or inl < 25:
            H, inl = _homography(ref, g, boost=True)
        if H is None or inl < 25:
            continue
        warped = cv2.warpPerspective(g, H, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        flow = cv2.calcOpticalFlowFarneback(ref, warped, None, 0.5, 2, 11, 10, 5, 1.1, 0)
        td = _t_over_d(H, f, c)
        if td < 0.01:   # the phone hardly moved: no parallax to measure
            continue
        # direction of the camera's apparent motion of the skin plane at the centre: a raised point moves further
        # the same way (epipolar direction)
        cc = np.array([w / 2, h / 2, 1.0])
        m = np.linalg.inv(H) @ cc
        m = m[:2] / m[2] - cc[:2]
        if np.linalg.norm(m) < 2:
            continue
        fields.append((flow, td, m / np.linalg.norm(m)))
        tds.append(td)
        used += 1
    if used < 2:
        raise ScanError("The photos could not be lined up. Keep the spot in the middle, move the phone a little "
                        "(1-3 cm) to the side between photos, and keep the light the same.")
    # parallax per unit camera move, in the direction of greatest residual motion of each frame
    per = [(flow[..., 0] * d[0] + flow[..., 1] * d[1]) / td for flow, td, d in fields]
    if len(per) < 2:
        raise ScanError("Not enough depth in these photos. Move the phone a little more between photos.")
    stack = np.stack(per)
    hmap = np.median(stack, axis=0)
    spread = np.median(np.abs(stack - hmap), axis=0) * 1.4826
    hmap = cv2.GaussianBlur(hmap.astype(np.float32), (0, 0), 2.5)
    base = float(np.median(hmap))
    hmap -= base
    # the spot: the centre region (the person keeps the spot in the middle)
    cy, cx = h // 2, w // 2
    r = int(min(h, w) * 0.3)
    centre = hmap[cy - r:cy + r, cx - r:cx + r]
    noise = float(np.median(spread)) + float(np.std(hmap[np.r_[0:h // 8, -h // 8:0]]))
    peak_rel = float(centre.max())   # the top of the spot (the map is already smoothed, so one pixel is not noise)
    # noise floor: the highest bump seen on plain skin away from the spot (top and bottom of the photo)
    floor = float(np.percentile(np.abs(hmap[np.r_[0:h // 6, -h // 6:0]]), 99.9))
    mmpp_work = (mm_per_px / k_work) if mm_per_px else None   # mm per pixel at WORK size
    # smallest height we trust: 0.4 mm (checked on synthetic bumps; flat skin with a dark mark reads up to ~0.3 mm)
    min_rel = 0.4 / mmpp_work if mmpp_work else 2.6
    flat = peak_rel < max(1.5 * floor, 3 * noise, min_rel)
    out = {"photos_used": used + 1, "photos_given": len(images), "has_scale": bool(mm_per_px),
           "too_flat": flat, "camera_move_ratio": round(float(np.median(tds)), 3)}
    small = cv2.resize(hmap, (GRID, GRID), interpolation=cv2.INTER_AREA)
    top = max(1e-6, float(np.percentile(np.abs(hmap), 99.5)))
    out["height_map"] = np.clip(small / top, -1, 1).round(3).tolist()    # shape only, -1..1
    if flat:
        out["message"] = "Too flat to measure: this spot does not stand out from the skin (or the photos moved too little)."
    mask = centre > max(peak_rel * 0.35, 3 * noise)
    if mmpp_work:
        hmm = hmap * mmpp_work
        peak = float(hmm[cy - r:cy + r, cx - r:cx + r].max())
        unc = float(3 * noise * mmpp_work + 0.25 * peak)   # noise plus 25 % for the unknown exact focal length
        out["height_mm"] = None if flat else round(peak, 2)
        out["height_range_mm"] = None if flat else [round(max(0.0, peak - unc), 2), round(peak + unc, 2)]
        area_px = int(mask.sum())
        if not flat and area_px > 30:
            ys, xs = np.nonzero(mask)
            out["width_mm"] = round(float((xs.max() - xs.min() + 1) * mmpp_work), 1)
            out["length_mm"] = round(float((ys.max() - ys.min() + 1) * mmpp_work), 1)
            out["area_mm2"] = round(area_px * mmpp_work ** 2, 1)
            vmask = centre > max(peak_rel * 0.08, 2 * noise)   # the whole raised area, down to its foot
            vol = float(np.clip(hmm[cy - r:cy + r, cx - r:cx + r][vmask], 0, None).sum() * mmpp_work ** 2)
            out["volume_mm3"] = round(vol * 1.2, 1)   # calibrated on synthetic bumps (reads ~70-75 % before)
            out["volume_range_mm3"] = [round(vol * 0.8, 1), round(vol * 1.7, 1)]   # the foot of a soft bump hides in the noise: tends to read low
        out["scale_mm_per_px"] = mm_per_px
    else:
        out["message"] = out.get("message") or ("Shape only. Put the SkinFair scale sticker, a ruler or a coin next to "
                                                 "the spot to measure height, size and volume in millimetres.")
    out["note"] = ("3D estimate from photos; good for following change over time, not a replacement for a doctor's "
                   "examination. On very smooth or very dark skin with little visible texture it can read lower than the "
                   "true height, or flat: use bright, even light.")
    return out
