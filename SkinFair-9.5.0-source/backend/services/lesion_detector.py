"""Spot finder: RF-DETR-Base skin-lesion detector (ONNX) that draws a box around each lesion in a photo.

Model: Kauhsik/rfdetr-base-skin-lesion-detection-tr (EVREN benchmark, CC BY 4.0, credit below), 4 classes
(acne, bcc, melanoma, nevus), 560x560 input, ImageNet normalisation; mAP@50 81.2% on the authors' validation set.
It runs separately from the diagnosis (the result shows at once, boxes are added a moment later) and is cached per
analysis. Decision support only.
"""
from __future__ import annotations

import json
import logging
import threading

import numpy as np

from config import settings

log = logging.getLogger("skinfair.detector")
CREDIT = ("Spot finder: RF-DETR-Base skin-lesion detection by Kenan Tabak / EVREN benchmark "
          "(huggingface.co/Kauhsik/rfdetr-base-skin-lesion-detection-tr), CC BY 4.0")
LABELS = {"acne": "Acne", "bcc": "Basal cell carcinoma", "melanoma": "Melanoma", "nevus": "Mole (nevus)"}
RISK = {"acne": "low", "bcc": "high", "melanoma": "high", "nevus": "low"}
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
_sess = None
_classes: list[str] = []
_lock = threading.Lock()


def path():
    # best_fp16w.onnx (ml/shrink_onnx.py): the same detector with its weights stored in half precision, maths still in
    # float32. Half the size and faster to load; same spots on 99 of 100 test photos (one borderline extra box).
    d = settings.MODELS_DIR / "detector"
    return d / "best_fp16w.onnx" if (d / "best_fp16w.onnx").is_file() else d / "best.onnx"


def available() -> bool:
    return path().is_file()


def _session():
    global _sess, _classes
    with _lock:
        if _sess is None:
            import onnxruntime as ort
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = max(1, settings.TORCH_THREADS)
            _sess = ort.InferenceSession(str(path()), opts, providers=["CPUExecutionProvider"])
            cj = path().with_name("classes.json")
            _classes = json.loads(cj.read_text()) if cj.exists() else ["acne", "bcc", "melanoma", "nevus"]
        return _sess


def detect(img, min_score: float = 0.35, max_boxes: int = 8) -> list[dict]:
    """PIL image -> [{box: [x1, y1, x2, y2] as fractions of width/height, label, name, score, risk}], best first."""
    sess = _session()
    size = sess.get_inputs()[0].shape[-1] or 560
    arr = np.asarray(img.convert("RGB").resize((size, size)), dtype=np.float32) / 255.0
    inp = ((arr - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)
    dets, logits = sess.run(None, {sess.get_inputs()[0].name: inp})
    n = len(_classes)
    probs = 1.0 / (1.0 + np.exp(-np.clip(logits[0][:, :n], -60, 60)))
    cls = probs.argmax(1)
    score = probs[np.arange(len(cls)), cls]
    keep = np.argsort(-score)
    out: list[dict] = []
    for i in keep:
        if score[i] < min_score or len(out) >= max_boxes:
            break
        cx, cy, w, h = (float(v) for v in dets[0][i])
        box = [max(0.0, cx - w / 2), max(0.0, cy - h / 2), min(1.0, cx + w / 2), min(1.0, cy + h / 2)]
        if box[2] - box[0] < 0.01 or box[3] - box[1] < 0.01:
            continue
        if any(_iou(box, o["box"]) > 0.6 for o in out):   # same spot found twice
            continue
        k = _classes[int(cls[i])]
        out.append({"box": [round(v, 4) for v in box], "label": k, "name": LABELS.get(k, k), "score": round(float(score[i]), 3),
                    "risk": RISK.get(k, "low")})
    return out


def _iou(a, b) -> float:
    x1, y1, x2, y2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0
