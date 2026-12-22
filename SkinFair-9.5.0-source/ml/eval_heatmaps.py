"""9.8: which heat map points at the lesion? Checked against the HAM10000 expert lesion outlines.

For test images of the classifier's own split, each method's map for the predicted class is compared with the
lesion mask:
  * pointing game: the hottest point lies inside the lesion (a 4 px margin allowed)
  * energy in lesion: share of the map's total heat that falls inside the lesion
  * IoU: the hottest area (as large as the lesion) against the lesion
Methods: Grad-CAM (the app's map until 9.7), Grad-CAM++, LayerCAM and HiResCAM on the last layer, Grad-CAM and
LayerCAM one stage earlier (14 x 14, finer), and a fusion of the last two stages. Writes results/heatmap_eval.json.

  python ml/eval_heatmaps.py --masks /path/HAM10000_segmentations_lesion_tschandl --n 400
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from PIL import Image
from pytorch_grad_cam import GradCAM, GradCAMPlusPlus, HiResCAM, LayerCAM
from pytorch_grad_cam.utils.model_targets import ClassifierOutputTarget
from scipy.ndimage import binary_dilation

import ml_config as config
torch.set_num_threads(1)
from classifier import load_classifier, preprocess


def layers(model):
    last = model.conv_head
    stage = model.blocks[-2]          # 14 x 14 at 224 px
    return last, stage


def methods(model):
    last, stage = layers(model)
    return {
        "Grad-CAM (last layer, until 9.7)": [GradCAM(model, [last])],
        "Grad-CAM++ (last layer)": [GradCAMPlusPlus(model, [last])],
        "HiResCAM (last layer)": [HiResCAM(model, [last])],
        "LayerCAM (last layer)": [LayerCAM(model, [last])],
        "Grad-CAM (14x14 stage)": [GradCAM(model, [stage])],
        "LayerCAM (14x14 stage)": [LayerCAM(model, [stage])],
        "Fusion: LayerCAM 14x14 x Grad-CAM++ last": [LayerCAM(model, [stage]), GradCAMPlusPlus(model, [last])],
    }


def run_method(cams, x, cls):
    t = [ClassifierOutputTarget(cls)]
    maps = []
    with torch.enable_grad():
        for c in cams:
            maps.append(c(input_tensor=x, targets=t)[0])
    if len(maps) == 1:
        return maps[0]
    m = np.sqrt(np.clip(maps[0], 0, None) * np.clip(maps[1], 0, None))
    return m / (m.max() + 1e-8)


def score(cam: np.ndarray, mask: np.ndarray) -> dict:
    cam = np.clip(cam, 0, None)
    near = binary_dilation(mask, iterations=4)
    y, x = np.unravel_index(cam.argmax(), cam.shape)
    k = max(1, int(mask.sum()))
    thr = np.partition(cam.ravel(), -k)[-k]
    top = cam >= thr
    return {"pointing": float(near[y, x]), "energy": float(cam[mask].sum() / (cam.sum() + 1e-8)),
            "iou": float((top & mask).sum() / ((top | mask).sum() + 1e-8)), "lesion_share": float(mask.mean())}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--masks", type=Path, required=True)
    ap.add_argument("--n", type=int, default=400)
    a = ap.parse_args()
    model, ck = load_classifier(config.MODELS_DIR / "best_model.pth", "cpu")
    model.eval()
    size = ck["img_size"]
    df = pd.read_csv(config.SPLIT_DIR / "test.csv").sample(frac=1, random_state=0).head(a.n)
    ms = methods(model)
    res = {k: [] for k in ms}
    for j, r in enumerate(df.itertuples()):
        img = Image.open(r.image_path).convert("RGB")
        mask = np.asarray(Image.open(a.masks / f"{r.image_id}_segmentation.png").convert("L").resize((size, size), Image.NEAREST)) > 127
        x = preprocess(img, size)
        with torch.no_grad():
            cls = int(model(x).argmax(1))
        for k, cams in ms.items():
            res[k].append(score(run_method(cams, x, cls), mask))
        if j % 50 == 0:
            print(j, {k: round(np.mean([s["pointing"] for s in v]), 3) for k, v in res.items()}, flush=True)
    summary = {}
    for k, v in res.items():
        summary[k] = {m: round(float(np.mean([s[m] for s in v])), 4) for m in ("pointing", "energy", "iou")}
    base = float(np.mean([s["lesion_share"] for s in res[next(iter(res))]]))
    best = max(summary, key=lambda k: summary[k]["energy"] + summary[k]["pointing"] + summary[k]["iou"])
    out = {"n_images": len(df), "mean_lesion_share_of_image": round(base, 4),
           "note": "energy above the lesion share means the map prefers the lesion over the surrounding skin",
           "methods": summary, "chosen": best}
    print(json.dumps(out, indent=1))
    (config.RESULTS_DIR / "heatmap_eval.json").write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
