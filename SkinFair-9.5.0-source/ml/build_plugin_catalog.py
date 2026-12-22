"""9.9: the built-in plugin catalogue (models the admin can browse, install, compare and roll back).

Entries are real SkinFair models packaged as plugins (ONNX + manifest):
* "SkinFair lesion type (EfficientNet-B0)"
    1.0  the first model (models/baseline)
    2.0  the fairness-balanced model (models/balanced), which is also the model the app uses (same weights)
* "SkinFair lesion type (DINOv2 ViT-S/14, int8)" 1.0 (models/onnx/dino_int8.onnx)

Each is scored the way a plugin runs (photo squashed to 224 px, ImageNet normalisation, one view) on the 1,503
held-out HAM10000 test photos. A small labelled test set (20 test photos per type, 300 px) is bundled so an admin can
compare versions inside the app (models/catalog/testset/<label>/).

  DATA_DIR=/data python ml/build_plugin_catalog.py
Writes models/catalog/*.onnx, models/catalog/catalog.json and models/catalog/testset/.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
import pandas as pd
import torch
from PIL import Image
from sklearn.metrics import balanced_accuracy_score

import ml_config as config
from classifier import load_classifier

OUT = config.MODELS_DIR / "catalog"
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
CLASSES = config.CLASSES
NAMES = {"akiec": "actinic keratosis / Bowen's", "bcc": "basal cell carcinoma", "bkl": "benign keratosis",
         "df": "dermatofibroma", "mel": "melanoma", "nv": "mole (naevus)", "vasc": "vascular lesion"}


def export_pth(src: Path, dst: Path) -> None:
    model, _ = load_classifier(src)
    x = torch.randn(1, 3, 224, 224)
    torch.onnx.export(model, (x,), str(dst), input_names=["input"], output_names=["logits"], opset_version=17,
                      dynamic_axes={"input": {0: "batch"}, "logits": {0: "batch"}}, dynamo=False)


def prep(path: str) -> np.ndarray:
    x = np.asarray(Image.open(path).convert("RGB").resize((224, 224)), np.float32) / 255.0
    return ((x - MEAN) / STD).transpose(2, 0, 1)


def score(onnx_path: Path, test: pd.DataFrame) -> dict:
    o = ort.SessionOptions()
    o.intra_op_num_threads = 4
    s = ort.InferenceSession(str(onnx_path), o, providers=["CPUExecutionProvider"])
    name = s.get_inputs()[0].name
    pred, t0 = [], time.time()
    for i in range(0, len(test), 32):
        x = np.stack([prep(p) for p in test.image_path.iloc[i:i + 32]])
        pred.extend(np.asarray(s.run(None, {name: x})[0]).argmax(1).tolist())
    y = test.label.to_numpy()
    pred = np.array(pred)
    mel = CLASSES.index("mel")
    return {"n": int(len(y)), "accuracy": round(float((pred == y).mean()), 4),
            "balanced_accuracy": round(float(balanced_accuracy_score(y, pred)), 4),
            "melanoma_recall": round(float((pred[y == mel] == mel).mean()), 4),
            "ms_per_photo": round((time.time() - t0) * 1000 / len(y), 1)}


def sha(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    test = pd.read_csv(config.DATA_DIR / "splits" / "test.csv")
    effnet_name = "SkinFair lesion type (EfficientNet-B0)"
    entries = [
        {"key": "effnet-1", "name": effnet_name, "version": "1.0", "file": "effnet_v1.onnx", "released": "8.0",
         "description": "The first SkinFair lesion model (HAM10000, class-weighted training).",
         "_src": ("pth", config.MODELS_DIR / "baseline" / "best_model.pth")},
        {"key": "effnet-2", "name": effnet_name, "version": "2.0", "file": "effnet_v2.onnx", "released": "8.5",
         "description": "Trained with fairness balancing (skin tone, age and sex groups re-weighted). The model the app uses today.",
         "_src": ("pth", config.MODELS_DIR / "balanced" / "best_model.pth")},
        {"key": "dino-1", "name": "SkinFair lesion type (DINOv2 ViT-S/14, int8)", "version": "1.0", "file": "dino_v1_int8.onnx",
         "released": "9.0", "description": "DINOv2 small vision transformer fine-tuned on HAM10000, int8 weights.",
         "_src": ("onnx", config.MODELS_DIR / "onnx" / "dino_int8.onnx")},
    ]
    for e in entries:
        kind, src = e.pop("_src")
        dst = OUT / e["file"]
        if not dst.exists():
            export_pth(src, dst) if kind == "pth" else shutil.copy(src, dst)
        e.update({"labels": CLASSES, "label_names": NAMES, "input_size": 224, "mean": MEAN.tolist(), "std": STD.tolist(),
                  "output": "softmax", "applies_to": ["dermoscopic"], "credit": "SkinFair; trained on HAM10000 (CC BY-NC 4.0)",
                  "sha256": sha(dst), "size_mb": round(dst.stat().st_size / 1048576, 1)})
        e["metrics"] = score(dst, test)
        print(e["key"], e["metrics"], flush=True)
    ts = OUT / "testset"
    shutil.rmtree(ts, ignore_errors=True)
    for c in CLASSES:
        (ts / c).mkdir(parents=True)
        rows = test[test.dx == c].sample(n=min(20, int((test.dx == c).sum())), random_state=7)
        for _, r in rows.iterrows():
            im = Image.open(r.image_path).convert("RGB")
            im.thumbnail((300, 300))
            im.save(ts / c / f"{r.image_id}.jpg", quality=90)
    cat = {"name": "SkinFair built-in catalogue", "version": "9.9",
           "note": "Scores: one view, photo squashed to 224 px (how plugins run), 1,503 held-out HAM10000 test photos.",
           "testset": {"path": "testset", "photos_per_label": 20, "labels": CLASSES}, "entries": entries}
    (OUT / "catalog.json").write_text(json.dumps(cat, indent=1))


if __name__ == "__main__":
    main()
