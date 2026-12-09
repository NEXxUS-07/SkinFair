"""Prompt 2B — SHAP explanations (GradientExplainer = expected gradients).

* per-image SHAP value maps for the predicted / top classes
* top-3 contributing image regions (on a 7×7 grid) per prediction
* aggregate per-class importance maps over the validation set:

    python ml/shap_analysis.py --n-per-class 10
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

BACKGROUND = config.MODELS_DIR / "shap_background.pt"
GRID = 7


def make_background(n: int = 16, size: int = config.IMG_SIZE) -> torch.Tensor:
    """Small stratified background set from the validation split."""
    import pandas as pd

    from dataset import eval_transform

    val = pd.read_csv(config.SPLIT_DIR / "val.csv")
    cache = np.load(config.CACHE_DIR / f"val_{config.cache_size(size)}.npy", mmap_mode="r")
    rng = np.random.default_rng(0)
    idx = np.concatenate([rng.choice(np.flatnonzero(val.label == k), max(1, n // len(config.CLASSES)), replace=False)
                          for k in range(len(config.CLASSES))])[:n]
    t = eval_transform(size)
    bg = torch.stack([t(image=np.ascontiguousarray(cache[i]))["image"] for i in idx])
    torch.save(bg, BACKGROUND)
    return bg


class ShapExplainer:
    def __init__(self, model: torch.nn.Module, background: torch.Tensor | None = None, nsamples: int = 24):
        import shap

        if background is None:
            background = torch.load(BACKGROUND) if BACKGROUND.exists() else make_background()
        self.model = model.eval()
        self.nsamples = nsamples
        self.explainer = shap.GradientExplainer(self.model, background)

    def values(self, x: torch.Tensor, top_k: int = 3, smooth: float = 7.0) -> tuple[np.ndarray, np.ndarray]:
        """Returns (shap maps (N,top_k,H,W) summed over channels, class indices (N,top_k)).

        Pixel-level expected-gradient maps are noisy; a light Gaussian blur
        (``smooth`` = sigma in pixels) makes the regions readable.
        """
        with torch.enable_grad():
            sv, idx = self.explainer.shap_values(x, ranked_outputs=top_k, nsamples=self.nsamples)
        sv = np.asarray(sv)
        # shap returns (N,C,H,W,top_k) in recent versions, list[top_k] of (N,C,H,W) in older ones
        if sv.ndim == 5 and sv.shape[-1] == top_k:
            sv = np.moveaxis(sv, -1, 1)
        else:
            sv = np.moveaxis(sv, 0, 1)
        sv = sv.sum(axis=2)
        if smooth:
            from scipy.ndimage import gaussian_filter
            sv = gaussian_filter(sv, sigma=(0, 0, smooth, smooth))
        return sv, np.asarray(idx)

    @staticmethod
    def top_regions(m: np.ndarray, k: int = 3) -> list[dict]:
        """Top-k grid cells by positive SHAP mass."""
        h, w = m.shape
        cells = []
        for r in range(GRID):
            for c in range(GRID):
                y0, y1 = r * h // GRID, (r + 1) * h // GRID
                x0, x1 = c * w // GRID, (c + 1) * w // GRID
                cells.append((float(np.clip(m[y0:y1, x0:x1], 0, None).sum()), (x0, y0, x1, y1)))
        cells.sort(key=lambda t: -t[0])
        total = sum(v for v, _ in cells) or 1.0
        return [{"box": list(b), "share": v / total} for v, b in cells[:k]]


def render(rgb: np.ndarray, maps: np.ndarray, classes: list[str], probs: list[float], path: Path,
           regions: list[dict] | None = None) -> None:
    """Original + one SHAP map per class (red = pushes towards the class, blue = against)."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.patches as patches
    import matplotlib.pyplot as plt

    n = len(classes)
    fig, axes = plt.subplots(1, n + 1, figsize=(3.2 * (n + 1), 3.4))
    axes[0].imshow(rgb)
    axes[0].set_title("input")
    if regions:
        for i, rg in enumerate(regions):
            x0, y0, x1, y1 = rg["box"]
            sx, sy = rgb.shape[1] / maps.shape[2], rgb.shape[0] / maps.shape[1]
            axes[0].add_patch(patches.Rectangle((x0 * sx, y0 * sy), (x1 - x0) * sx, (y1 - y0) * sy,
                                                fill=False, ec="#facc15", lw=2))
            axes[0].text(x0 * sx + 3, y0 * sy + 14, str(i + 1), color="#facc15", fontsize=11, weight="bold")
    lim = np.percentile(np.abs(maps), 99.5) or 1e-8
    gray = rgb.mean(-1)
    for ax, mp, c, p in zip(axes[1:], maps, classes, probs):
        ax.imshow(gray, cmap="gray", alpha=0.35, extent=(0, mp.shape[1], mp.shape[0], 0))
        im = ax.imshow(mp, cmap="bwr", vmin=-lim, vmax=lim, alpha=0.8)
        ax.set_title(f"{c}  {p * 100:.1f}%")
    for ax in axes:
        ax.axis("off")
    fig.colorbar(im, ax=axes, fraction=0.015, pad=0.01, label="SHAP value")
    fig.savefig(path, dpi=100, bbox_inches="tight")
    plt.close(fig)


def aggregate(n_per_class: int) -> None:
    """Mean |SHAP| map of the true class over validation images, per class."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import pandas as pd

    from classifier import load_classifier
    from dataset import eval_transform

    model, ck = load_classifier(config.MODELS_DIR / "best_model.pth")
    exp = ShapExplainer(model)
    val = pd.read_csv(config.SPLIT_DIR / "val.csv")
    cache = np.load(config.CACHE_DIR / f"val_{config.cache_size(ck['img_size'])}.npy", mmap_mode="r")
    t = eval_transform(ck["img_size"])
    rng = np.random.default_rng(1)
    out = {}
    fig, axes = plt.subplots(1, len(config.CLASSES), figsize=(3 * len(config.CLASSES), 3.3))
    for ax, (k, c) in zip(axes, enumerate(config.CLASSES)):
        idx = rng.choice(np.flatnonzero(val.label == k), min(n_per_class, (val.label == k).sum()), replace=False)
        x = torch.stack([t(image=np.ascontiguousarray(cache[i]))["image"] for i in idx])
        sv, cls = exp.values(x, top_k=len(config.CLASSES))
        maps = np.stack([np.abs(sv[n, list(cls[n]).index(k)]) for n in range(len(idx))]).mean(0)
        g = maps.reshape(GRID, maps.shape[0] // GRID, GRID, maps.shape[1] // GRID).sum((1, 3))
        center = g[2:5, 2:5].sum() / g.sum()
        out[c] = {"n_images": int(len(idx)), "center_mass_share": float(center), "grid_importance": g.tolist()}
        ax.imshow(maps, cmap="magma")
        ax.set_title(f"{c} (centre {center * 100:.0f}%)")
        ax.axis("off")
        print(c, out[c]["center_mass_share"], flush=True)
    fig.suptitle("Mean |SHAP| per class (validation) — mass in the central 3×3 cells = lesion focus")
    fig.tight_layout()
    fig.savefig(config.RESULTS_DIR / "shap_class_importance.png", dpi=110)
    (config.RESULTS_DIR / "shap_class_importance.json").write_text(json.dumps(out, indent=2))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--n-per-class", type=int, default=10)
    ap.add_argument("--background-only", action="store_true")
    a = ap.parse_args()
    make_background() if a.background_only else aggregate(a.n_per_class)
