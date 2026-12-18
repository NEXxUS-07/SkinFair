"""Fast photo check before an analysis (no AI model): is this photo good enough for a reliable result?

Used by "Take photo" / "Upload" (retake prompt) and the guided camera (coaching). Thresholds were set on the
sample photos: sharp photos score 17–900 on the sharpness measure, the same photos blurred score about 2.
"""
from __future__ import annotations

import math

import cv2
import numpy as np

from services import lesion_change

MIN_SIDE = 400


def check(data: bytes) -> dict:
    from services.analysis_checks import decode
    try:
        img = cv2.cvtColor(np.asarray(decode(data)), cv2.COLOR_RGB2BGR)
    except (OSError, ValueError, SyntaxError):
        return {"ok": False, "score": 0, "issues": [{"code": "unreadable", "advice": "This file is not a photo we can read. Use a JPG or PNG."}]}
    h, w = img.shape[:2]
    small = cv2.resize(img, (512, max(1, int(512 * h / w))), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    brightness = float(gray.mean())
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    glare = float(((hsv[:, :, 2] > 245) & (hsv[:, :, 1] < 30)).mean())
    issues = []
    if min(h, w) < MIN_SIDE:
        issues.append({"code": "low_resolution", "advice": "The photo is small. Use the phone camera's full resolution."})
    if sharpness < 8:
        issues.append({"code": "blurry", "advice": "The photo is blurry. Hold the phone still and tap the spot on the screen to focus."})
    if brightness < 55:
        issues.append({"code": "dark", "advice": "Too dark. Move to daylight or switch on a lamp (avoid the flash if it causes glare)."})
    elif brightness > 215:
        issues.append({"code": "bright", "advice": "Too bright. Avoid direct sunlight or the flash."})
    if glare > 0.015:
        issues.append({"code": "glare", "advice": "Shiny reflections on the skin. Tilt the phone slightly or switch off the flash."})
    lesion = None
    try:
        side = min(h, w)
        crop = img[(h - side) // 2:(h + side) // 2, (w - side) // 2:(w + side) // 2]
        mask = lesion_change.segment(cv2.resize(crop, (lesion_change.SIZE, lesion_change.SIZE), interpolation=cv2.INTER_AREA))
        m = cv2.moments(mask, binaryImage=True)
        area = 100 * mask.sum() / mask.size
        off = math.hypot(m["m10"] / m["m00"] / lesion_change.SIZE - 0.5, m["m01"] / m["m00"] / lesion_change.SIZE - 0.5)
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        poly = cv2.approxPolyDP(max(contours, key=cv2.contourArea), 2, True).reshape(-1, 2)
        lesion = {"area_pct": round(float(area), 1), "offset": round(off, 3),
                  "centre": [round(m[k] / m["m00"] / lesion_change.SIZE, 4) for k in ("m10", "m01")],
                  "outline": (poly / lesion_change.SIZE).round(4).tolist()}
        if area < 2:
            issues.append({"code": "too_far", "advice": "The spot is very small in the photo. Move closer (about 10 cm) so it fills the middle."})
        elif area > 70:
            issues.append({"code": "too_close", "advice": "Too close: leave some normal skin around the spot."})
        if off > 0.13:
            issues.append({"code": "off_centre", "advice": "Put the spot in the middle of the photo."})
    except lesion_change.LesionNotFound:
        issues.append({"code": "no_spot", "advice": "No clear spot found. Point the camera at the spot, close up, on plain skin."})
    weights = {"blurry": 35, "dark": 25, "bright": 20, "glare": 15, "no_spot": 30, "too_far": 20, "too_close": 10,
               "off_centre": 10, "low_resolution": 15}
    score = max(0, 100 - sum(weights.get(i["code"], 10) for i in issues))
    blocking = {"blurry", "dark", "unreadable", "no_spot"}
    return {"ok": not any(i["code"] in blocking for i in issues) and score >= 60, "score": score, "issues": issues,
            "measures": {"brightness": round(brightness), "sharpness": round(sharpness, 1), "glare_pct": round(glare * 100, 2),
                         "width": w, "height": h, "lesion": lesion}}
