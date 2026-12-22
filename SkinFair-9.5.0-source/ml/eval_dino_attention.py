"""9.8: does the DINOv2 model's own attention (CLS token -> image patches, last block, mean over heads) point at the
lesion? Same 300 test photos and metrics as eval_heatmaps.py; the result is added to results/heatmap_eval.json.

    DATA_DIR=... python ml/eval_dino_attention.py --masks /path/HAM10000_segmentations_lesion_tschandl --n 300
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn.functional as F
from PIL import Image

import ml_config as config
from eval_heatmaps import score
from train_dino_head import MEAN, SIZE, STD, load_backbone, to_tensor

torch.set_num_threads(1)


def cls_attention(model, x: torch.Tensor) -> np.ndarray:
    """(1,3,S,S) -> (S,S) attention of the CLS token on the patches in the last block, upsampled, 0..1."""
    blk = model.blocks[-1]
    got = {}

    def hook(_m, inp, _out):
        got["x"] = inp[0]
    h = blk.attn.register_forward_hook(hook)
    with torch.no_grad():
        model.forward_features(x)
    h.remove()
    a = blk.attn
    t = got["x"]
    B, N, C = t.shape
    qkv = a.qkv(t).reshape(B, N, 3, a.num_heads, C // a.num_heads).permute(2, 0, 3, 1, 4)
    q, k = qkv[0], qkv[1]
    q, k = a.q_norm(q), a.k_norm(k)
    att = ((q * a.scale) @ k.transpose(-2, -1)).softmax(-1)          # B, heads, N, N
    p = model.num_prefix_tokens
    cls = att[0, :, 0, p:].mean(0)
    g = int(round(cls.numel() ** 0.5))
    m = cls.reshape(1, 1, g, g)
    m = F.interpolate(m, size=SIZE, mode="bilinear", align_corners=False)[0, 0].detach().numpy()
    m = m - m.min()
    return m / (m.max() + 1e-8)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--masks", type=Path, required=True)
    ap.add_argument("--n", type=int, default=300)
    a = ap.parse_args()
    model = load_backbone()
    df = pd.read_csv(config.SPLIT_DIR / "test.csv").sample(frac=1, random_state=0).head(a.n)
    res = []
    for r in df.itertuples():
        img = np.asarray(Image.open(r.image_path).convert("RGB").resize((SIZE, SIZE), Image.BICUBIC))[None]
        x = (to_tensor(img) - MEAN) / STD
        mask = np.asarray(Image.open(a.masks / f"{r.image_id}_segmentation.png").convert("L").resize((SIZE, SIZE), Image.NEAREST)) > 127
        res.append(score(cls_attention(model, x), mask))
    s = {m: round(float(np.mean([x[m] for x in res])), 4) for m in ("pointing", "energy", "iou")}
    print(json.dumps(s))
    f = config.RESULTS_DIR / "heatmap_eval.json"
    d = json.loads(f.read_text())
    d["methods"]["DINOv2 attention (CLS, last block)"] = s
    d["dino_note"] = "the DINOv2 member of the ensemble; attention is class-agnostic (where it looks, not why)"
    f.write_text(json.dumps(d, indent=1))


if __name__ == "__main__":
    main()
