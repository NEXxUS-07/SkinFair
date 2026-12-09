"""Train the class-conditional DDPM (Prompt 1B).

* 1000 timesteps, linear beta schedule, Adam lr=2e-4, batch 16 (paper setup)
* class-balanced sampling so rare classes (df, vasc, akiec) get as many
  gradient steps as nv — those are the classes we need to synthesise
* EMA weights (decay 0.999) are what gets saved for sampling
* bf16 autocast on CPUs with AMX / on CUDA, checkpoint every N epochs

GPU:   python ml/train_diffusion.py --img-size 128 --base 64 --epochs 200 --batch-size 16
CPU:   python ml/train_diffusion.py --img-size 64 --base 32 --max-minutes 120 --batch-size 32
"""
from __future__ import annotations

import argparse
import copy
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from torch.utils.data import DataLoader, WeightedRandomSampler

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from dataset import DiffusionDataset  # noqa: E402
from diffusion_model import ConditionalDDPM, save_checkpoint, to_pil  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--img-size", type=int, default=config.DIFF_IMG_SIZE)
    ap.add_argument("--base", type=int, default=32, help="U-Net base channel width")
    ap.add_argument("--epochs", type=int, default=config.DIFF_EPOCHS)
    ap.add_argument("--batch-size", type=int, default=config.DIFF_BATCH_SIZE)
    ap.add_argument("--lr", type=float, default=config.DIFF_LR)
    ap.add_argument("--ckpt-every", type=int, default=config.DIFF_CKPT_EVERY)
    ap.add_argument("--max-minutes", type=float, default=0, help="stop after this wall-clock budget")
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--resume", type=Path)
    a = ap.parse_args()

    torch.manual_seed(config.SEED)
    if a.threads:
        torch.set_num_threads(a.threads)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    out_dir = config.MODELS_DIR / "diffusion"
    out_dir.mkdir(parents=True, exist_ok=True)

    train = pd.read_csv(config.SPLIT_DIR / "train.csv")
    cache = np.load(config.CACHE_DIR / f"train_{a.img_size}.npy")
    ds = DiffusionDataset(cache, train["label"].to_numpy())
    counts = np.bincount(train["label"], minlength=len(config.CLASSES))
    sampler = WeightedRandomSampler(1.0 / counts[train["label"].to_numpy()], num_samples=len(ds), replacement=True)
    dl = DataLoader(ds, batch_size=a.batch_size, sampler=sampler, num_workers=0, drop_last=True)

    model = ConditionalDDPM(a.img_size, base=a.base).to(dev).to(memory_format=torch.channels_last)
    start_epoch, history = 0, []
    if a.resume:
        ck = torch.load(a.resume, map_location=dev, weights_only=False)
        model.unet.load_state_dict(ck["state_dict"])
        start_epoch, history = ck.get("epoch", 0), ck.get("history", [])
    ema = copy.deepcopy(model).eval().requires_grad_(False)
    opt = torch.optim.Adam(model.parameters(), lr=a.lr)
    warmup = 200
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / warmup))
    amp = torch.autocast(dev, dtype=torch.bfloat16)
    n_params = sum(p.numel() for p in model.parameters()) / 1e6
    print(f"DDPM {n_params:.1f}M params | {len(ds)} imgs @ {a.img_size}px | device={dev}", flush=True)

    t0, step = time.time(), 0
    for epoch in range(start_epoch, a.epochs):
        model.train()
        losses = []
        for x, y in dl:
            x, y = x.to(dev).contiguous(memory_format=torch.channels_last), y.to(dev)
            with amp:
                loss = model.loss(x, y)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            step += 1
            decay = min(0.999, (1 + step) / (10 + step))
            with torch.no_grad():
                for pe, pm in zip(ema.parameters(), model.parameters()):
                    pe.lerp_(pm, 1 - decay)
            losses.append(loss.item())
            if step % 50 == 0:
                print(f"  step {step} loss {np.mean(losses[-50:]):.4f} ({(time.time() - t0) / 60:.1f} min)", flush=True)
        history.append({"epoch": epoch + 1, "loss": float(np.mean(losses)), "minutes": (time.time() - t0) / 60})
        print(f"epoch {epoch + 1}: loss {history[-1]['loss']:.4f}", flush=True)

        over_budget = a.max_minutes and (time.time() - t0) / 60 > a.max_minutes
        if (epoch + 1) % a.ckpt_every == 0 or epoch + 1 == a.epochs or over_budget:
            save_checkpoint(ema, out_dir / f"ddpm_epoch{epoch + 1:03d}.pth", epoch=epoch + 1, history=history)
            save_checkpoint(ema, config.MODELS_DIR / "diffusion_checkpoint.pth", epoch=epoch + 1, history=history)
            labels = torch.arange(len(config.CLASSES)).repeat_interleave(4)
            imgs = to_pil(ema.sample(labels, steps=25, generator=torch.Generator().manual_seed(0)))
            grid = np.concatenate([np.concatenate([np.asarray(i) for i in imgs[r * 4:(r + 1) * 4]], 1)
                                   for r in range(len(config.CLASSES))], 0)
            from PIL import Image
            Image.fromarray(grid).save(config.RESULTS_DIR / "diffusion_samples_grid.png")
        if over_budget:
            print("time budget reached")
            break
    (config.RESULTS_DIR / "diffusion_history.json").write_text(json.dumps(history, indent=2))


if __name__ == "__main__":
    main()
