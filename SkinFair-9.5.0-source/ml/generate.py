"""Generate synthetic lesion images with the trained DDPM (Prompt 1B).

    python ml/generate.py --class-label df --num-images 64
    python ml/generate.py --plan results/fairness_report.json   # what the balancer needs
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import torch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from diffusion_model import load_checkpoint, to_pil  # noqa: E402

_MODEL = None


def get_model(ckpt: Path = config.MODELS_DIR / "diffusion_checkpoint.pth"):
    global _MODEL
    if _MODEL is None:
        _MODEL = load_checkpoint(ckpt, "cuda" if torch.cuda.is_available() else "cpu")
    return _MODEL


def generate_samples(class_label: str, num_images: int, steps: int = config.DIFF_SAMPLE_STEPS,
                     guidance: float = 2.0, seed: int | None = None, batch: int = 64) -> list[Image.Image]:
    """Return ``num_images`` PIL images of lesion class ``class_label``."""
    model = get_model()
    idx = config.CLASS_TO_IDX[class_label]
    g = torch.Generator().manual_seed(seed) if seed is not None else None
    out: list[Image.Image] = []
    while len(out) < num_images:
        n = min(batch, num_images - len(out))
        out += to_pil(model.sample(torch.full((n,), idx), steps=steps, guidance=guidance, generator=g))
    return out


def save_samples(class_label: str, images: list[Image.Image], root: Path = config.SYNTHETIC_DIR,
                 start: int = 0) -> list[Path]:
    d = root / class_label
    d.mkdir(parents=True, exist_ok=True)
    paths = []
    for i, im in enumerate(images, start):
        p = d / f"syn_{class_label}_{i:05d}.png"
        im.save(p)
        paths.append(p)
    return paths


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--class-label", choices=config.CLASSES)
    ap.add_argument("--num-images", type=int, default=16)
    ap.add_argument("--plan", type=Path, help="fairness_report.json with 'synthetic_needed' per class")
    ap.add_argument("--steps", type=int, default=config.DIFF_SAMPLE_STEPS)
    ap.add_argument("--guidance", type=float, default=2.0)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()

    plan = {a.class_label: a.num_images} if a.class_label else json.loads(a.plan.read_text())["synthetic_needed"]
    for i, (cls, n) in enumerate(plan.items()):
        if n <= 0:
            continue
        existing = len(list((config.SYNTHETIC_DIR / cls).glob("*.png")))
        todo = max(0, n - existing) if a.plan else n
        t = time.time()
        imgs = generate_samples(cls, todo, a.steps, a.guidance, seed=a.seed + i)
        save_samples(cls, imgs, start=existing)
        print(f"{cls}: +{todo} images ({time.time() - t:.0f}s)", flush=True)
