"""Lesion outline (segmentation) model for the automatic ABCDE check.

U-Net decoder on an ImageNet EfficientNet-B0 encoder, trained on the HAM10000 expert lesion masks
(Tschandl et al. 2020, "HAM10000 segmentations", CC BY-NC 4.0) for the images of the classifier's own splits,
so the test set is never seen. Reports Dice and Jaccard (IoU) on validation and test, then exports ONNX
(models/seg/lesion_seg.onnx, 224x224 RGB in, lesion probability out).

  python ml/train_lesion_seg.py --masks /path/HAM10000_segmentations_lesion_tschandl --epochs 8
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd
import timm
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image

import ml_config as config

SIZE = 224
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


class UNet(nn.Module):
    """EfficientNet-B0 encoder (5 stages) + light U-Net decoder; one output channel (lesion logit)."""

    def __init__(self, pretrained: bool = True):
        super().__init__()
        self.enc = timm.create_model("efficientnet_b0", pretrained=pretrained, features_only=True)
        ch = self.enc.feature_info.channels()          # [16, 24, 40, 112, 320] at strides 2..32
        dec = [192, 96, 48, 32]
        self.ups = nn.ModuleList()
        prev = ch[-1]
        for skip, out in zip(reversed(ch[:-1]), dec):
            self.ups.append(nn.Sequential(
                nn.Conv2d(prev + skip, out, 3, padding=1, bias=False), nn.BatchNorm2d(out), nn.ReLU(inplace=True),
                nn.Conv2d(out, out, 3, padding=1, bias=False), nn.BatchNorm2d(out), nn.ReLU(inplace=True)))
            prev = out
        self.head = nn.Conv2d(prev, 1, 1)

    def forward(self, x):
        f = self.enc(x)
        y = f[-1]
        for up, skip in zip(self.ups, reversed(f[:-1])):
            y = F.interpolate(y, size=skip.shape[-2:], mode="bilinear", align_corners=False)
            y = up(torch.cat([y, skip], 1))
        return F.interpolate(self.head(y), size=x.shape[-2:], mode="bilinear", align_corners=False)


def load_split(name: str, masks: Path) -> tuple[np.ndarray, np.ndarray]:
    df = pd.read_csv(config.SPLIT_DIR / f"{name}.csv")
    imgs = np.load(config.CACHE_DIR / f"{name}_256.npy", mmap_mode="r")
    keep, ms = [], []
    for i, iid in enumerate(df.image_id):
        p = masks / f"{iid}_segmentation.png"
        if p.exists():
            keep.append(i)
            ms.append(np.asarray(Image.open(p).convert("L").resize((SIZE, SIZE), Image.NEAREST)) > 127)
    x = np.stack([np.asarray(Image.fromarray(np.asarray(imgs[i])).resize((SIZE, SIZE), Image.BICUBIC)) for i in keep])
    return x, np.stack(ms).astype(np.uint8)


def to_tensor(x: np.ndarray) -> torch.Tensor:
    return torch.from_numpy(((x.astype(np.float32) / 255 - MEAN) / STD).transpose(0, 3, 1, 2).copy())


def augment(x: np.ndarray, m: np.ndarray, rng) -> tuple[np.ndarray, np.ndarray]:
    k = rng.integers(4)
    x, m = np.rot90(x, k, (1, 2)), np.rot90(m, k, (1, 2))
    if rng.random() < .5:
        x, m = x[:, :, ::-1], m[:, :, ::-1]
    x = x.astype(np.float32) * rng.uniform(.85, 1.15) + rng.uniform(-15, 15)      # light and contrast
    return np.clip(x, 0, 255), m


def dice_loss(logit, m):
    p = torch.sigmoid(logit)
    inter = (p * m).sum((1, 2, 3))
    return (1 - (2 * inter + 1) / (p.sum((1, 2, 3)) + m.sum((1, 2, 3)) + 1)).mean()


@torch.no_grad()
def evaluate(model, x, m, bs=32) -> dict:
    model.eval()
    dice, jac = [], []
    for i in range(0, len(x), bs):
        p = (torch.sigmoid(model(to_tensor(x[i:i + bs]))) > .5).numpy()[:, 0]
        t = m[i:i + bs].astype(bool)
        inter = (p & t).sum((1, 2)); uni = (p | t).sum((1, 2)); s = p.sum((1, 2)) + t.sum((1, 2))
        dice += list((2 * inter + 1e-6) / (s + 1e-6)); jac += list((inter + 1e-6) / (uni + 1e-6))
    jac = np.array(jac)
    # ISIC 2018 "thresholded Jaccard": a case below 0.65 counts as 0
    return {"dice": float(np.mean(dice)), "jaccard": float(jac.mean()),
            "thresholded_jaccard": float(np.where(jac < .65, 0, jac).mean()), "n": int(len(x))}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--masks", type=Path, required=True)
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--bs", type=int, default=16)
    a = ap.parse_args()
    torch.manual_seed(0)
    rng = np.random.default_rng(0)
    xtr, mtr = load_split("train", a.masks)
    xva, mva = load_split("val", a.masks)
    xte, mte = load_split("test", a.masks)
    print("train", xtr.shape, "val", xva.shape, "test", xte.shape, flush=True)
    model = UNet()
    opt = torch.optim.AdamW([{"params": model.enc.parameters(), "lr": 4e-4},
                             {"params": [p for n, p in model.named_parameters() if not n.startswith("enc.")], "lr": 2e-3}],
                            weight_decay=1e-4)
    steps = a.epochs * (len(xtr) // a.bs)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=[4e-4, 2e-3], total_steps=steps, pct_start=.1)
    out = config.MODELS_DIR / "seg"
    out.mkdir(parents=True, exist_ok=True)
    best, hist = -1, []
    for ep in range(a.epochs):
        model.train()
        order = rng.permutation(len(xtr))
        t0, tot = time.time(), 0.0
        for b in range(len(xtr) // a.bs):
            idx = np.sort(order[b * a.bs:(b + 1) * a.bs])
            x, m = augment(xtr[idx], mtr[idx], rng)
            x = to_tensor(x); m = torch.from_numpy(m.copy()).float()[:, None]
            logit = model(x)
            loss = F.binary_cross_entropy_with_logits(logit, m) + dice_loss(logit, m)
            opt.zero_grad(); loss.backward(); opt.step(); sched.step()
            tot += loss.item()
            if b % 100 == 0:
                print(f"ep {ep} step {b} loss {tot / (b + 1):.4f} {time.time() - t0:.0f}s", flush=True)
        v = evaluate(model, xva, mva)
        hist.append({"epoch": ep, "loss": tot / (len(xtr) // a.bs), **{f"val_{k}": x for k, x in v.items()}})
        print("epoch", ep, json.dumps(hist[-1]), flush=True)
        if v["jaccard"] > best:
            best = v["jaccard"]
            torch.save(model.state_dict(), out / "lesion_seg.pth")
    model.load_state_dict(torch.load(out / "lesion_seg.pth"))
    res = {"model": "U-Net (EfficientNet-B0 encoder)", "input": SIZE, "data": "HAM10000 lesion masks (Tschandl 2020, CC BY-NC 4.0)",
           "val": evaluate(model, xva, mva), "test": evaluate(model, xte, mte), "history": hist}
    print(json.dumps({k: res[k] for k in ("val", "test")}), flush=True)
    model.eval()
    torch.onnx.export(model, torch.zeros(1, 3, SIZE, SIZE), out / "lesion_seg.onnx", input_names=["image"],
                      output_names=["logit"], dynamic_axes={"image": {0: "n"}, "logit": {0: "n"}}, opset_version=17,
                      dynamo=False)
    (config.RESULTS_DIR / "lesion_seg.json").write_text(json.dumps(res, indent=1))
    print("saved", out / "lesion_seg.onnx", flush=True)


if __name__ == "__main__":
    main()
