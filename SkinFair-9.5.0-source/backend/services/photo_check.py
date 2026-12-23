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
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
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
        issues.append({"code": "dark", "advice": "Too dark. Move to daylight, switch on a lamp, or turn on the flash in the SkinFair camera."})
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
        lesion = {"area_pct": round(float(area), 1), "offset": round(off, 3)}
        if area < 2:
            issues.append({"code": "too_far", "advice": "The spot is very small in the photo. Move closer (about 10 cm) so it fills the middle."})
        elif area > 70:
            issues.append({"code": "too_close", "advice": "Too close: leave some normal skin around the spot."})
        if off > 0.25:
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


def add_gate(out: dict, image_type: str | None, scores: dict | None = None) -> dict:
    """9.13: add the AI image-type gate to a check. Not skin blocks the analysis (retake); an everyday skin photo
    (a rash, not one spot) does not need a single clear spot, so "no spot" stops blocking."""
    if not image_type:
        return out
    out["image_type"] = image_type
    if image_type == "not_skin":
        out["issues"].insert(0, {"code": "not_skin", "advice": "This does not look like skin. Point the camera at the skin, close up, in good light."})
        out["ok"] = False
        out["score"] = min(out["score"], 20)
    elif image_type == "skin_photo":
        out["issues"] = [i for i in out["issues"] if i["code"] not in ("no_spot", "too_far", "off_centre")]
        blocking = {"blurry", "dark", "unreadable", "not_skin"}
        weights = {"blurry": 35, "dark": 25, "bright": 20, "glare": 15, "too_close": 10, "low_resolution": 15}
        out["score"] = max(0, 100 - sum(weights.get(i["code"], 10) for i in out["issues"]))
        out["ok"] = not any(i["code"] in blocking for i in out["issues"]) and out["score"] >= 60
    return out
