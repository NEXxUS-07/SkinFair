"""Wound outline model, for the wound size and healing chart.

The same U-Net as the lesion outline model (ml/train_lesion_seg.py), trained on the Foot Ulcer Segmentation
Challenge (FUSeg 2021, 810 training photos with masks) and the Medetec foot-ulcer set (152), from the
uwm-bigdata/wound-segmentation repository. FUSeg's 200 validation photos are the test set; 10 % of the training
photos choose the best epoch. Exports models/seg/wound_seg.onnx.

  python ml/train_wound_seg.py --root /data/woundseg/data --epochs 12
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

import ml_config as config
from train_lesion_seg import SIZE, UNet, augment, dice_loss, evaluate, to_tensor


def load(img_dir: Path, lab_dir: Path) -> tuple[np.ndarray, np.ndarray]:
    xs, ms = [], []
    for p in sorted(img_dir.iterdir()):
        if p.suffix.lower() not in (".png", ".jpg", ".jpeg"):
            continue
        lab = next((q for q in (lab_dir / p.name, lab_dir / (p.stem + ".png")) if q.exists()), None)
        if lab is None:
            continue
        xs.append(np.asarray(Image.open(p).convert("RGB").resize((SIZE, SIZE), Image.BICUBIC)))
        ms.append(np.asarray(Image.open(lab).convert("L").resize((SIZE, SIZE), Image.NEAREST)) > 127)
    return np.stack(xs), np.stack(ms).astype(np.uint8)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", type=Path, required=True)
    ap.add_argument("--epochs", type=int, default=12)
    ap.add_argument("--bs", type=int, default=16)
    a = ap.parse_args()
    torch.manual_seed(0)
    rng = np.random.default_rng(0)
    fu = a.root / "Foot Ulcer Segmentation Challenge"
    x1, m1 = load(fu / "train" / "images", fu / "train" / "labels")
    x2, m2 = load(a.root / "Medetec_foot_ulcer_224" / "train" / "images", a.root / "Medetec_foot_ulcer_224" / "train" / "labels")
    xte, mte = load(fu / "validation" / "images", fu / "validation" / "labels")
    x, m = np.concatenate([x1, x2]), np.concatenate([m1, m2])
    va = rng.random(len(x)) < .1
    xtr, mtr, xva, mva = x[~va], m[~va], x[va], m[va]
    print("train", len(xtr), "val", len(xva), "test", len(xte), flush=True)
    model = UNet()
    lesion = config.MODELS_DIR / "seg" / "lesion_seg.pth"
    if lesion.exists():   # start from the lesion outline model: skin photos, similar task
        model.load_state_dict(torch.load(lesion))
    opt = torch.optim.AdamW(model.parameters(), lr=5e-4, weight_decay=1e-4)
    steps = a.epochs * (len(xtr) // a.bs)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=5e-4, total_steps=steps, pct_start=.1)
    out = config.MODELS_DIR / "seg"
    best, hist = -1, []
    for ep in range(a.epochs):
        model.train()
        order = rng.permutation(len(xtr))
        t0, tot = time.time(), 0.0
        for b in range(len(xtr) // a.bs):
            idx = order[b * a.bs:(b + 1) * a.bs]
            xb, mb = augment(xtr[idx], mtr[idx], rng)
            xb = to_tensor(xb); mb = torch.from_numpy(mb.copy()).float()[:, None]
            logit = model(xb)
            loss = F.binary_cross_entropy_with_logits(logit, mb) + dice_loss(logit, mb)
            opt.zero_grad(); loss.backward(); opt.step(); sched.step()
            tot += loss.item()
        v = evaluate(model, xva, mva)
        hist.append({"epoch": ep, "loss": tot / max(1, len(xtr) // a.bs), "seconds": round(time.time() - t0),
                     **{f"val_{k}": x for k, x in v.items()}})
        print("epoch", ep, json.dumps(hist[-1]), flush=True)
        if v["dice"] > best:
            best = v["dice"]
            torch.save(model.state_dict(), out / "wound_seg.pth")
    model.load_state_dict(torch.load(out / "wound_seg.pth"))
    res = {"model": "U-Net (EfficientNet-B0 encoder), started from the lesion outline model", "input": SIZE,
           "data": "FUSeg 2021 + Medetec foot ulcers (uwm-bigdata/wound-segmentation)",
           "val": evaluate(model, xva, mva), "test (FUSeg validation set)": evaluate(model, xte, mte), "history": hist}
    print(json.dumps({k: v for k, v in res.items() if k != "history"}), flush=True)
    model.eval()
    torch.onnx.export(model, torch.zeros(1, 3, SIZE, SIZE), out / "wound_seg.onnx", input_names=["image"],
                      output_names=["logit"], dynamic_axes={"image": {0: "n"}, "logit": {0: "n"}}, opset_version=17,
                      dynamo=False)
    (config.RESULTS_DIR / "wound_seg.json").write_text(json.dumps(res, indent=1))
    print("saved", out / "wound_seg.onnx", flush=True)


if __name__ == "__main__":
    main()
