"""Evaluate synthetic image quality (Prompt 1B).

* FID (pytorch-fid / InceptionV3 pool3) between real training images and
  generated images — overall and per class. Real images are resized to the
  generator resolution first so FID measures content, not resolution.
* SSIM / PSNR of every synthetic image against its nearest real neighbour of
  the same class: high similarity = realistic, ~1.0 = memorised copy.

Writes results/metrics.json (key ``diffusion``).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from PIL import Image
from scipy import linalg
from pytorch_fid.inception import InceptionV3
from skimage.metrics import peak_signal_noise_ratio, structural_similarity

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402


@torch.no_grad()
def inception_feats(imgs: np.ndarray, model, dev, bs: int = 64) -> np.ndarray:
    feats = []
    for i in range(0, len(imgs), bs):
        x = torch.from_numpy(imgs[i:i + bs]).permute(0, 3, 1, 2).float().div(255).to(dev)
        feats.append(model(x)[0].squeeze(-1).squeeze(-1).cpu().numpy())
    return np.concatenate(feats)


def calculate_frechet_distance(mu1, sigma1, mu2, sigma2, eps: float = 1e-6) -> float:
    """Fréchet distance between two Gaussians (same formula as pytorch-fid, SciPy-version independent)."""
    diff = mu1 - mu2
    covmean = linalg.sqrtm(sigma1.dot(sigma2))
    if not np.isfinite(covmean).all():
        offset = np.eye(sigma1.shape[0]) * eps
        covmean = linalg.sqrtm((sigma1 + offset).dot(sigma2 + offset))
    covmean = np.real(covmean)
    return float(diff.dot(diff) + np.trace(sigma1) + np.trace(sigma2) - 2 * np.trace(covmean))


def fid(a: np.ndarray, b: np.ndarray) -> float:
    return calculate_frechet_distance(a.mean(0), np.cov(a, rowvar=False), b.mean(0), np.cov(b, rowvar=False))


def main() -> dict:
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    size = config.DIFF_IMG_SIZE
    train = pd.read_csv(config.SPLIT_DIR / "train.csv")
    real = np.load(config.CACHE_DIR / f"train_{size}.npy")
    model = InceptionV3([InceptionV3.BLOCK_INDEX_BY_DIM[2048]]).to(dev).eval()

    syn, syn_lbl = [], []
    for c in config.CLASSES:
        for p in sorted((config.SYNTHETIC_DIR / c).glob("*.png")):
            syn.append(np.asarray(Image.open(p).convert("RGB").resize((size, size))))
            syn_lbl.append(c)
    if not syn:
        raise SystemExit("no synthetic images — run generate.py first")
    syn, syn_lbl = np.stack(syn), np.array(syn_lbl)

    rng = np.random.default_rng(0)
    real_sub = rng.choice(len(real), min(3000, len(real)), replace=False)
    f_real = inception_feats(real[real_sub], model, dev)
    f_syn = inception_feats(syn, model, dev)
    res = {"overall_fid": fid(f_real, f_syn), "n_synthetic": int(len(syn)), "resolution": size, "per_class": {}}

    labels = train["dx"].to_numpy()
    for c in config.CLASSES:
        m_syn = syn_lbl == c
        if m_syn.sum() < 10:
            continue
        r_idx = np.flatnonzero(labels == c)
        f_r = inception_feats(real[r_idx], model, dev)
        ss, ps = [], []
        rg = real[r_idx].astype(np.float32)
        for s in syn[m_syn][:50]:  # nearest-neighbour SSIM/PSNR on up to 50 samples
            d = ((rg - s.astype(np.float32)) ** 2).mean(axis=(1, 2, 3))
            nn = real[r_idx][d.argmin()]
            ss.append(structural_similarity(nn, s, channel_axis=2, data_range=255))
            ps.append(peak_signal_noise_ratio(nn, s, data_range=255))
        res["per_class"][c] = {
            "fid": fid(f_r, f_syn[m_syn]) if len(r_idx) > 2 and m_syn.sum() > 2 else None,
            "n_real": int(len(r_idx)), "n_synthetic": int(m_syn.sum()),
            "ssim_nn": float(np.mean(ss)), "psnr_nn": float(np.mean(ps)),
        }
    # reference point: FID between two halves of the real data
    half = len(f_real) // 2
    res["real_vs_real_fid"] = fid(f_real[:half], f_real[half:])
    res["mean_ssim"] = float(np.mean([v["ssim_nn"] for v in res["per_class"].values()]))
    res["mean_psnr"] = float(np.mean([v["psnr_nn"] for v in res["per_class"].values()]))

    path = config.RESULTS_DIR / "metrics.json"
    allm = json.loads(path.read_text()) if path.exists() else {}
    allm["diffusion"] = res
    path.write_text(json.dumps(allm, indent=2))
    print(json.dumps(res, indent=2))
    return res


if __name__ == "__main__":
    main()
