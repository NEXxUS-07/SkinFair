"""10.0 face skin analysis: a selfie gives cosmetic scores for acne, pigmentation, wrinkles, dark circles and redness,
plus a personal routine.

How it works (no cloud, about 0.1 s on a laptop):
1. Face and 5 landmarks (eyes, nose, mouth corners) with OpenCV's YuNet detector (models/face, MIT licence).
2. A photo check of its own: exactly one face, facing the camera, big enough, sharp and lit well enough.
3. The face is turned upright and scaled so the eyes are 120 px apart; forehead, cheeks, under-eyes, nose and chin are
   cut out from the landmarks.
4. Every measure is RELATIVE to the person's own skin (their cheek and the area around each point), never an absolute
   colour, so the same scale works on light and dark skin.

These are cosmetic estimates, not a diagnosis. They are meant to follow your own skin over time with similar photos.
"""
from __future__ import annotations

import logging
import threading
from pathlib import Path

import numpy as np
from PIL import Image

from config import settings

log = logging.getLogger("skinfair.face")
_lock = threading.Lock()
_det = None

CONCERNS = ("acne", "pigmentation", "wrinkles", "dark_circles", "redness")
LABELS = {"acne": "Acne & spots", "pigmentation": "Pigmentation", "wrinkles": "Fine lines & wrinkles",
          "dark_circles": "Dark circles", "redness": "Redness"}
EYE = 120   # eye distance after scaling (px)


class FaceError(ValueError):
    """The photo cannot be analysed (no face, several faces, turned away, too dark...). Message is for the user."""


def available() -> bool:
    return _model_path().exists()


def _model_path() -> Path:
    return settings.MODELS_DIR / "face" / "face_detection_yunet_2023mar.onnx"


def _detector(w: int, h: int):
    import cv2

    global _det
    if _det is None:
        _det = cv2.FaceDetectorYN.create(str(_model_path()), "", (w, h), 0.75, 0.3, 50)
    _det.setInputSize((w, h))
    return _det


def detect(rgb: np.ndarray) -> list[np.ndarray]:
    """Faces as YuNet rows: x, y, w, h, 5 landmarks (right eye, left eye, nose, right mouth, left mouth), score."""
    import cv2

    h, w = rgb.shape[:2]
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    with _lock:
        _, faces = _detector(w, h).detect(bgr)
    return [] if faces is None else [f for f in faces]


def _gate(rgb: np.ndarray, faces: list) -> tuple[np.ndarray, list[str]]:
    import cv2

    if not faces:
        raise FaceError("No face found. Take a selfie facing the camera, with your whole face in the frame.")
    top = max(f[2] for f in faces)
    big = [f for f in faces if f[2] >= top * 0.6 and f[14] >= 0.8]
    if len(big) > 1:
        raise FaceError("More than one face in the photo. Take a selfie with only your face.")
    f = max(faces, key=lambda r: r[2] * r[3])
    tips = []
    if f[2] < rgb.shape[1] * 0.22:
        raise FaceError("Your face is too small in the photo. Hold the phone closer (about an arm's length).")
    re, le, nose = f[4:6], f[6:8], f[8:10]
    d = float(np.hypot(*(le - re)))
    mid = (re + le) / 2
    if abs(float(nose[0] - mid[0])) / max(d, 1) > 0.33:
        raise FaceError("Your face is turned to the side. Look straight at the camera.")
    tilt = abs(np.degrees(np.arctan2(le[1] - re[1], le[0] - re[0])))
    if tilt > 25:
        raise FaceError("Your head is tilted. Hold the phone level and look straight at it.")
    x, y, w, h = [int(v) for v in f[:4]]
    crop = rgb[max(0, y):y + h, max(0, x):x + w]
    if crop.size == 0:
        raise FaceError("No face found. Take a selfie facing the camera.")
    lab = cv2.cvtColor(crop, cv2.COLOR_RGB2LAB)
    L = lab[..., 0].astype(np.float32) * 100 / 255
    if np.percentile(L, 90) < 22:   # judged on the brightest part of the face, so dark skin is not called "too dark"
        raise FaceError("The photo is too dark. Face a window or a lamp, or turn on the flash.")
    if np.mean(L > 97) > 0.25:
        raise FaceError("The photo is too bright (strong light or flash glare). Move out of direct light.")
    sharp = cv2.Laplacian(cv2.cvtColor(crop, cv2.COLOR_RGB2GRAY), cv2.CV_64F).var() * (200 / max(w, 1)) ** 2
    if sharp < 8:
        raise FaceError("The photo is blurry. Hold the phone still and tap to focus on your face.")
    if f[14] < 0.85:
        tips.append("Face detection was not fully sure: a straight, well-lit selfie gives steadier scores.")
    return f, tips


def _align(rgb: np.ndarray, f) -> np.ndarray:
    """Upright face, eyes EYE px apart, eye midpoint at (200, 170) of a 400 x 440 image."""
    import cv2

    re, le = f[4:6].astype(np.float64), f[6:8].astype(np.float64)
    ang = np.degrees(np.arctan2(le[1] - re[1], le[0] - re[0]))
    scale = EYE / max(np.hypot(*(le - re)), 1)
    mid = (re + le) / 2
    M = cv2.getRotationMatrix2D((float(mid[0]), float(mid[1])), float(ang), float(scale))
    M[0, 2] += 200 - mid[0]
    M[1, 2] += 170 - mid[1]
    return cv2.warpAffine(rgb, M, (400, 440), flags=cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE)


# regions in the aligned image (x0, y0, x1, y1); eyes at (140,170) and (260,170)
REGIONS = {
    "forehead": (135, 60, 265, 128),
    "cheek_r": (100, 215, 165, 285),     # the person's right cheek (left in the photo)
    "cheek_l": (235, 215, 300, 285),
    "undereye_r": (112, 188, 168, 212),
    "undereye_l": (232, 188, 288, 212),
    "nose": (182, 190, 218, 262),
    "chin": (165, 318, 235, 360),
    "crow_r": (78, 150, 108, 200),
    "crow_l": (292, 150, 322, 200),
}


def _skin_mask(lab: np.ndarray, ref: tuple[float, float, float]) -> np.ndarray:
    """Pixels that look like this person's skin (not hair, brows, glasses, background)."""
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    return (np.abs(L - ref[0]) < 28) & (np.abs(a - ref[1]) < 16) & (np.abs(b - ref[2]) < 18)


def measure(rgb_aligned: np.ndarray) -> dict:
    import cv2

    lab = cv2.cvtColor(rgb_aligned, cv2.COLOR_RGB2LAB).astype(np.float32)
    lab[..., 0] *= 100 / 255
    lab[..., 1] -= 128
    lab[..., 2] -= 128
    R = {k: lab[y0:y1, x0:x1] for k, (x0, y0, x1, y1) in REGIONS.items()}
    cheeks = np.concatenate([R["cheek_r"].reshape(-1, 3), R["cheek_l"].reshape(-1, 3)])
    ref = tuple(float(v) for v in np.median(cheeks, axis=0))
    skin = _skin_mask(lab, ref)
    face_keys = ("forehead", "cheek_r", "cheek_l", "nose", "chin")

    def px(k):
        x0, y0, x1, y1 = REGIONS[k]
        m = skin[y0:y1, x0:x1]
        return R[k][m] if m.mean() > 0.25 else R[k].reshape(-1, 3)

    # --- redness: share of skin clearly redder than the person's own calm skin (their 30th percentile) ---
    a_all = np.concatenate([px(k)[:, 1] for k in face_keys])
    a_base = float(np.percentile(a_all, 30))
    red_frac = float(np.mean(a_all > a_base + 7))
    redness = red_frac * 220

    # local contrast maps (scale-free: everything is relative to the skin around each point)
    L, A = lab[..., 0], lab[..., 1]
    L_bg = cv2.GaussianBlur(L, (0, 0), 9)
    A_bg = cv2.GaussianBlur(A, (0, 0), 9)
    dL, dA = L - L_bg, A - A_bg
    face_mask = np.zeros(L.shape, bool)
    for k in face_keys:
        x0, y0, x1, y1 = REGIONS[k]
        face_mask[y0:y1, x0:x1] = True
    face_mask &= skin
    spread = float(np.std(L[face_mask])) if face_mask.any() else 10.0

    # --- acne / spots: small raised red blobs ---
    # thresholds follow the photo's own noise (a grainy low-light photo must not count its grain as spots)
    mad = lambda v: float(np.median(np.abs(v - np.median(v)))) * 1.4826 if v.size else 1.0  # noqa: E731
    nA, nL = mad(dA[face_mask]), mad(dL[face_mask])
    blob = ((dA > max(5.5, 3.2 * nA)) & face_mask).astype(np.uint8)
    n, lbl, stats, _ = cv2.connectedComponentsWithStats(blob, 8)
    spots = [i for i in range(1, n) if 6 <= stats[i, cv2.CC_STAT_AREA] <= 450]
    acne = len(spots) * 7

    # --- pigmentation: darker-than-surrounding patches that are not red (sun spots, melasma, marks) ---
    pig = (dL < -max(5.0, 0.55 * spread, 3.2 * nL)) & (dA < 3) & face_mask
    pig = cv2.morphologyEx(pig.astype(np.uint8), cv2.MORPH_OPEN, np.ones((2, 2), np.uint8)).astype(bool)
    pigmentation = float(pig.sum()) / max(1, face_mask.sum()) * 900

    # --- wrinkles: thin dark lines on the forehead (horizontal) and at the outer eye corners ---
    def lines(k, horizontal: bool):
        x0, y0, x1, y1 = REGIONS[k]
        g = cv2.GaussianBlur(L[y0:y1, x0:x1], (0, 0), 1.0)
        hp = g - cv2.GaussianBlur(g, (0, 0), 3)
        gy = np.abs(cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3))
        gx = np.abs(cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3))
        orient = gy > gx * 1.3 if horizontal else np.ones_like(gy, bool)
        m = skin[y0:y1, x0:x1]
        return float(np.mean((hp < -1.6) & orient & m)) if m.mean() > 0.2 else 0.0

    wr = 0.6 * lines("forehead", True) + 0.2 * lines("crow_r", False) + 0.2 * lines("crow_l", False)
    wrinkles = wr * 700

    # --- dark circles: under-eyes darker than the person's own cheeks (in L units) ---
    ue = np.concatenate([px("undereye_r")[:, 0], px("undereye_l")[:, 0]])
    diff = ref[0] - float(np.median(ue))
    dark = (diff - 3.0) * 6.5

    raw = {"acne": acne, "pigmentation": pigmentation, "wrinkles": wrinkles, "dark_circles": dark, "redness": redness}
    scores = {k: int(round(min(100, max(0, v)))) for k, v in raw.items()}
    return {"scores": scores, "details": {"spots_counted": len(spots), "undereye_darker_by": round(diff, 1),
                                          "red_area_pct": round(red_frac * 100, 1)}}


def level(s: int) -> str:
    return "low" if s < 25 else "medium" if s < 55 else "high"


def routine(scores: dict, sensitive: bool = False, pregnant: bool = False) -> dict:
    """A simple morning/evening routine from the scores (general cosmetic advice)."""
    am = [{"step": "Gentle cleanser", "why": "Removes oil and sweat without drying the skin."}]
    pm = [{"step": "Gentle cleanser", "why": "Takes off sunscreen and the day's dirt."}]
    tips = []
    hi = {k for k, v in scores.items() if v >= 25}
    if "pigmentation" in hi or "redness" in hi:
        am.append({"step": "Niacinamide 4-5 % serum", "why": "Evens tone and calms redness."})
    if "pigmentation" in hi:
        am.append({"step": "Vitamin C serum", "why": "Fades dark marks and protects from sun damage."})
        pm.append({"step": "Azelaic acid 10 %", "why": "Lightens dark patches; safe for most skin."})
    if "acne" in hi:
        pm.append({"step": "Salicylic acid 2 % (BHA) or benzoyl peroxide 2.5 %", "why": "Clears pores and calms spots."})
        tips.append("Do not squeeze spots: it leaves dark marks, especially on darker skin.")
    if ("wrinkles" in hi or "acne" in hi) and not pregnant:
        pm.append({"step": "Retinoid (start 2-3 nights a week)", "why": "Smooths fine lines and unblocks pores. Not in pregnancy."})
    if "dark_circles" in hi:
        am.append({"step": "Caffeine eye cream", "why": "Can reduce puffiness and shadows."})
        tips.append("Dark circles are often inherited or from sleep, allergies and rubbing: sleep 7-8 h and treat a runny nose.")
    if "redness" in hi:
        tips.append("Avoid hot water, scrubs and fragranced products; they make redness worse.")
    am.append({"step": "Light moisturiser", "why": "Keeps the skin barrier healthy."})
    am.append({"step": "Sunscreen SPF 50, broad spectrum", "why": "The most effective anti-ageing and anti-pigmentation step. Reapply every 2-3 h outdoors."})
    pm.append({"step": "Moisturiser", "why": "Repairs the skin overnight."})
    if sensitive:
        tips.append("Sensitive skin: add one new product at a time and patch-test it on the inner arm for 2 days.")
    if scores.get("acne", 0) >= 55:
        tips.append("Many spots: see a dermatologist. Prescription treatment works better and prevents scars.")
    return {"morning": am, "evening": pm, "tips": tips}


def analyse(img: Image.Image, sensitive: bool = False, pregnant: bool = False) -> dict:
    if not available():
        raise FaceError("The face analysis model is not installed on this server.")
    im = img.convert("RGB")
    k = 1280 / max(im.size)
    if k < 1:
        im = im.resize((int(im.width * k), int(im.height * k)), Image.LANCZOS)
    rgb = np.asarray(im)
    faces = detect(rgb)
    f, tips = _gate(rgb, faces)
    m = measure(_align(rgb, f))
    s = m["scores"]
    overall = int(round(100 - (0.25 * s["acne"] + 0.2 * s["pigmentation"] + 0.2 * s["wrinkles"] + 0.15 * s["dark_circles"] + 0.2 * s["redness"])))
    x, y, w, h = [int(v) for v in f[:4]]
    return {
        "overall": max(0, min(100, overall)),
        "scores": s,
        "concerns": [{"key": c, "label": LABELS[c], "score": s[c], "level": level(s[c])} for c in sorted(CONCERNS, key=lambda c: -s[c])],
        "details": m["details"],
        "face_box": [x / rgb.shape[1], y / rgb.shape[0], w / rgb.shape[1], h / rgb.shape[0]],
        "routine": routine(s, sensitive, pregnant),
        "tips": tips,
        "note": "Cosmetic estimate, not a medical diagnosis. Compare photos taken the same way (same light, no make-up).",
    }
