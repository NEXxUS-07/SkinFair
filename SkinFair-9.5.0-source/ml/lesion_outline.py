"""Lesion and wound outline (segmentation) and the automatic ABCD measurements.

Models (ml/train_lesion_seg.py, ml/train_wound_seg.py): a U-Net with an EfficientNet-B0 encoder, exported to ONNX,
224x224 input, ImageNet normalisation, one output channel (logit of "this pixel is lesion / wound").

What is measured from the outline (decision support, not a diagnosis):
  A  asymmetry   the mask is flipped about its two principal axes; asymmetry = mean share of area that does not overlap
  B  border      irregularity = 1 - compactness (4*pi*area / perimeter^2) of the outline, plus notches
  C  colour      dermoscopy colours (white, light brown, dark brown, blue-grey, black; red is left out of the count)
                 covering at least 3 % of the lesion; blue-grey, white or black areas are flagged on their own
  D  diameter    the longest distance across the outline; in mm only when the caller gives mm-per-pixel (a ruler,
                 a coin or the dermatoscope's field of view), otherwise as a share of the photo width
Each item gets 0/1 "flag" for a simple ABCD count; the numbers stay visible so a clinician can judge them.
"""
from __future__ import annotations

import threading
from pathlib import Path

import numpy as np

SIZE = 224
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
_sessions: dict[str, object] = {}
_lock = threading.Lock()

# Reference colours (RGB) used in dermoscopy colour counting (after Seidenari et al.), with a loose distance cut.
COLOURS = {
    "white": (235, 230, 225), "red": (190, 60, 60), "light brown": (170, 110, 70),
    "dark brown": (95, 55, 35), "blue-grey": (110, 120, 140), "black": (35, 30, 30),
}


def model_path(models_dir: Path, kind: str = "lesion") -> Path:
    return Path(models_dir) / "seg" / f"{kind}_seg.onnx"


def available(models_dir: Path, kind: str = "lesion") -> bool:
    return model_path(models_dir, kind).is_file()


def _session(models_dir: Path, kind: str, threads: int = 2):
    p = str(model_path(models_dir, kind))
    with _lock:
        if p not in _sessions:
            import onnxruntime as ort
            o = ort.SessionOptions()
            o.intra_op_num_threads = max(1, threads)
            _sessions[p] = ort.InferenceSession(p, o, providers=["CPUExecutionProvider"])
        return _sessions[p]


def predict_mask(img, models_dir: Path, kind: str = "lesion", threads: int = 2) -> np.ndarray:
    """PIL image -> probability map (H, W) in 0..1 at the photo's own size; flip TTA (2 passes)."""
    import cv2
    rgb = np.asarray(img.convert("RGB"))
    h, w = rgb.shape[:2]
    x = cv2.resize(rgb, (SIZE, SIZE), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    x = ((x - MEAN) / STD).transpose(2, 0, 1)
    batch = np.stack([x, x[:, :, ::-1]]).astype(np.float32)
    s = _session(models_dir, kind, threads)
    lo = s.run(None, {s.get_inputs()[0].name: batch})[0][:, 0]
    p = 1 / (1 + np.exp(-lo))
    p = (p[0] + p[1][:, ::-1]) / 2
    return cv2.resize(p.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)


def clean_mask(prob: np.ndarray, thr: float = 0.5, keep: str = "largest") -> np.ndarray:
    """Threshold, fill holes and keep the main region (the largest, or the one nearest the centre)."""
    import cv2
    m = (prob >= thr).astype(np.uint8)
    if not m.any():
        return m
    n, lab, stats, cent = cv2.connectedComponentsWithStats(m, 8)
    if n > 2:
        areas = stats[1:, cv2.CC_STAT_AREA]
        if keep == "largest":
            i = 1 + int(np.argmax(areas))
        else:
            h, w = m.shape
            d = np.hypot(cent[1:, 0] - w / 2, cent[1:, 1] - h / 2) / max(h, w)
            i = 1 + int(np.argmax(areas / areas.max() - d))
        m = (lab == i).astype(np.uint8)
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    out = np.zeros_like(m)
    cv2.drawContours(out, cs, -1, 1, thickness=cv2.FILLED)
    return out


def all_regions(prob: np.ndarray, thr: float = 0.5, min_frac: float = 0.002) -> np.ndarray:
    """Threshold and fill holes, keeping every region above min_frac of the photo (for wounds with several parts)."""
    import cv2
    m = (prob >= thr).astype(np.uint8)
    cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    out = np.zeros_like(m)
    keep = [c for c in cs if cv2.contourArea(c) >= min_frac * m.size]
    cv2.drawContours(out, keep, -1, 1, thickness=cv2.FILLED)
    return out


def outline(mask: np.ndarray, max_points: int = 160) -> list[list[list[float]]]:
    """Mask -> list of polygons, each [[x, y], ...] as fractions of width/height (for drawing on any size)."""
    import cv2
    h, w = mask.shape
    cs, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    polys = []
    for c in sorted(cs, key=cv2.contourArea, reverse=True)[:6]:
        eps = 0.002 * cv2.arcLength(c, True)
        c = cv2.approxPolyDP(c, eps, True)[:, 0]
        if len(c) > max_points:
            c = c[np.linspace(0, len(c) - 1, max_points).astype(int)]
        if len(c) >= 3:
            polys.append([[round(float(x) / w, 4), round(float(y) / h, 4)] for x, y in c])
    return polys


def asymmetry(mask: np.ndarray) -> dict:
    """Flip the mask about its two principal axes through the centroid; share of area that does not overlap."""
    import cv2
    ys, xs = np.nonzero(mask)
    if len(xs) < 20:
        return {"score": 0.0, "axes": [0.0, 0.0]}
    cx, cy = xs.mean(), ys.mean()
    cov = np.cov(np.stack([xs - cx, ys - cy]))
    evals, evecs = np.linalg.eigh(cov)
    ang = np.degrees(np.arctan2(evecs[1, 1], evecs[0, 1]))
    h, w = mask.shape
    side = int(np.ceil(np.hypot(h, w))) + 4
    canvas = np.zeros((side, side), np.uint8)
    oy, ox = side // 2 - int(round(cy)), side // 2 - int(round(cx))
    ys2, xs2 = ys + oy, xs + ox
    ok = (ys2 >= 0) & (ys2 < side) & (xs2 >= 0) & (xs2 < side)
    canvas[ys2[ok], xs2[ok]] = 1
    rot = cv2.warpAffine(canvas, cv2.getRotationMatrix2D((side / 2, side / 2), ang, 1.0), (side, side),
                         flags=cv2.INTER_NEAREST)
    area = max(1, int(rot.sum()))
    a1 = float(np.logical_xor(rot, rot[::-1, :]).sum()) / (2 * area)   # about the major axis
    a2 = float(np.logical_xor(rot, rot[:, ::-1]).sum()) / (2 * area)   # about the minor axis
    return {"score": round((a1 + a2) / 2, 3), "axes": [round(a1, 3), round(a2, 3)]}


def border(mask: np.ndarray) -> dict:
    import cv2
    cs, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not cs:
        return {"irregularity": 0.0, "compactness": 1.0, "notches": 0}
    c = max(cs, key=cv2.contourArea)
    area, per = cv2.contourArea(c), cv2.arcLength(c, True)
    compact = float(4 * np.pi * area / per ** 2) if per else 1.0
    hull = cv2.convexHull(c, returnPoints=False)
    notches = 0
    if hull is not None and len(hull) > 3 and len(c) > 3:
        try:
            d = cv2.convexityDefects(c, hull)
            if d is not None:
                size = np.sqrt(max(area, 1))
                notches = int(((d.reshape(-1, 4)[:, 3] / 256.0) > 0.06 * size).sum())
        except cv2.error:
            pass
    solidity = float(area / max(cv2.contourArea(cv2.convexHull(c)), 1))
    return {"irregularity": round(1 - min(1.0, compact), 3), "compactness": round(min(1.0, compact), 3),
            "solidity": round(solidity, 3), "notches": notches}


def colours(img, mask: np.ndarray, min_share: float = 0.03) -> dict:
    rgb = np.asarray(img.convert("RGB")).astype(np.float32)
    px = rgb[mask.astype(bool)]
    if len(px) < 20:
        return {"count": 0, "present": [], "shares": {}}
    if len(px) > 40000:
        px = px[np.random.default_rng(0).choice(len(px), 40000, replace=False)]
    # Normalise brightness to the skin around the lesion so a dark or bright photo does not shift every colour.
    ref = np.array(list(COLOURS.values()), np.float32)
    d = np.linalg.norm(px[:, None, :] - ref[None], axis=2)
    near = d.argmin(1)
    ok = d.min(1) < 80
    shares = {k: round(float(((near == i) & ok).mean()), 3) for i, k in enumerate(COLOURS)}
    present = [k for k, v in shares.items() if v >= min_share and k != "red"]   # red is common in benign moles
    return {"count": len(present), "present": present, "shares": shares}


def diameter(mask: np.ndarray, mm_per_px: float | None = None) -> dict:
    import cv2
    cs, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not cs:
        return {"px": 0, "fraction": 0.0}
    pts = cv2.convexHull(max(cs, key=cv2.contourArea))[:, 0].astype(np.float32)
    dmax = float(np.max(np.linalg.norm(pts[:, None] - pts[None], axis=2))) if len(pts) > 1 else 0.0
    out = {"px": round(dmax, 1), "fraction": round(dmax / max(mask.shape), 3)}
    if mm_per_px:
        out["mm"] = round(dmax * mm_per_px, 1)
    return out


def area(mask: np.ndarray, mm_per_px: float | None = None) -> dict:
    px = int(mask.sum())
    out = {"px": px, "fraction": round(px / mask.size, 4)}
    if mm_per_px:
        out["cm2"] = round(px * mm_per_px ** 2 / 100, 2)
    return out


def abcd(img, mask: np.ndarray, mm_per_px: float | None = None) -> dict:
    a, b, c, d = asymmetry(mask), border(mask), colours(img, mask), diameter(mask, mm_per_px)
    # thresholds tuned on HAM10000 validation photos (168 melanomas vs 300 moles, dermatologist outlines):
    # each flag is raised on about half to three quarters of melanomas and a quarter of moles (see results/abcd_calibration.json)
    sh = c["shares"]
    suspicious = [k for k, t in (("blue-grey", .05), ("white", .02), ("black", .02)) if sh.get(k, 0) >= t]
    c["suspicious"] = suspicious
    flags = {
        "A": a["score"] >= 0.09,
        "B": b["irregularity"] >= 0.27 or b["notches"] >= 2,
        "C": bool(suspicious) or c["count"] >= 3,
        "D": (d.get("mm", 0) > 6) if "mm" in d else None,   # unknown without a scale
    }
    return {"asymmetry": a, "border": b, "colour": c, "diameter": d, "area": area(mask, mm_per_px),
            "flags": flags, "count": int(sum(1 for v in flags.values() if v))}


def analyse(img, models_dir: Path, kind: str = "lesion", mm_per_px: float | None = None, threads: int = 2) -> dict:
    """Full outline analysis of one photo. kind: lesion | wound."""
    prob = predict_mask(img, models_dir, kind, threads)
    m = clean_mask(prob, keep="central") if kind == "lesion" else all_regions(prob)
    found = bool(m.sum() > 0.001 * m.size)
    out = {"kind": kind, "found": found, "outline": outline(m) if found else [],
           "confidence": round(float(prob[m.astype(bool)].mean()), 3) if found else 0.0}
    if not found:
        return out
    if kind == "lesion":
        out.update(abcd(img, m, mm_per_px))
        h, w = m.shape
        out["touches_edge"] = bool(m[0].any() or m[-1].any() or m[:, 0].any() or m[:, -1].any())
    else:
        out["area"] = area(m, mm_per_px)
        out["diameter"] = diameter(m, mm_per_px)
        out["tissue"] = wound_tissue(img, m)
    out["_mask"] = m
    return out


def wound_tissue(img, mask: np.ndarray) -> dict:
    """Rough tissue colour share inside a wound: red (granulation), yellow (slough), black (necrosis). Colour only."""
    import cv2
    hsv = cv2.cvtColor(np.asarray(img.convert("RGB")), cv2.COLOR_RGB2HSV)[mask.astype(bool)].astype(np.int32)
    if len(hsv) < 20:
        return {}
    hh, s, v = hsv[:, 0], hsv[:, 1], hsv[:, 2]
    black = v < 60
    red = ~black & ((hh <= 10) | (hh >= 160)) & (s > 70)
    yellow = ~black & (hh > 10) & (hh <= 35) & (s > 50)
    n = len(hsv)
    return {"red": round(float(red.sum() / n), 3), "yellow": round(float(yellow.sum() / n), 3),
            "black": round(float(black.sum() / n), 3)}


def wound_features(img, models_dir: Path, threads: int = 2) -> np.ndarray:
    """9.9: 7 numbers from inside and around the wound outline for the severity model (0 when no wound is found):
    share of red, yellow and black tissue, wound share of the photo, mean saturation and brightness, and the share of
    reddened skin in a ring around the wound. Same as ml/train_extra_v99.py."""
    import cv2
    prob = predict_mask(img, models_dir, "wound", threads=threads)
    mask = clean_mask(prob, keep="largest")
    if mask.sum() < 20:
        return np.zeros(7, np.float32)
    small = img.convert("RGB").resize(mask.shape[::-1])
    t = wound_tissue(small, mask)
    hsv = cv2.cvtColor(np.asarray(small), cv2.COLOR_RGB2HSV).astype(np.float32)
    m = mask.astype(bool)
    ring = cv2.dilate(mask.astype(np.uint8), np.ones((15, 15), np.uint8)).astype(bool) & ~m
    rh = hsv[ring]
    red_ring = float((((rh[:, 0] <= 10) | (rh[:, 0] >= 160)) & (rh[:, 1] > 70)).mean()) if len(rh) else 0.0
    return np.array([t.get("red", 0), t.get("yellow", 0), t.get("black", 0), float(m.mean()),
                     float(hsv[m][:, 1].mean() / 255), float(hsv[m][:, 2].mean() / 255), red_ring], np.float32)


def heat_trust(cam: np.ndarray, mask: np.ndarray) -> dict:
    """How much of the heat map lies inside the outline (energy share) and whether its peak is inside."""
    import cv2
    if cam.shape != mask.shape:
        cam = cv2.resize(cam.astype(np.float32), (mask.shape[1], mask.shape[0]))
    cam = np.clip(cam, 0, None)
    tot = float(cam.sum()) or 1.0
    m = cv2.dilate(mask.astype(np.uint8), np.ones((9, 9), np.uint8))
    peak = np.unravel_index(int(cam.argmax()), cam.shape)
    inside = float(cam[m.astype(bool)].sum()) / tot
    share = float(m.mean())                      # the spot's share of the photo: what random heat would give
    focus = inside / share if share else 0.0     # >1: the heat prefers the spot over the skin around it
    good = bool(m[peak]) and (inside >= 0.5 or round(focus, 2) >= 1.5)
    return {"inside": round(inside, 3), "peak_inside": bool(m[peak]), "spot_share": round(share, 3),
            "focus": round(focus, 2), "on_target": good}
