"""Train the EfficientNet classifier (Prompt 2A).

Two runs are compared in the project:

    # 1) baseline — real images only, plain cross-entropy, no balancing
    python ml/train_classifier.py --dataset baseline

    # 2) fairness-balanced — balanced_dataset.csv (real + synthetic) + weighted CE
    python ml/train_classifier.py --dataset balanced

    # 2b) CPU shortcut: decoupled re-balancing — fine-tune the baseline on the balanced data
    python ml/train_classifier.py --dataset balanced --init models/baseline/best_model.pth --epochs 5 --lr 1e-4

Setup: AdamW + cosine annealing (1 epoch warm-up), mixed precision (fp16 on
CUDA, bf16 on CPU), early stopping on validation macro-F1 (patience 10),
best checkpoint -> models/<dataset>/best_model.pth.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from contextlib import nullcontext
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import balanced_accuracy_score, f1_score
from torch.utils.data import DataLoader, Sampler

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from classifier import build_model, save_checkpoint  # noqa: E402
from dataset import HAMDataset  # noqa: E402


class QuotaSampler(Sampler):
    """Draws ``quota[c]`` samples of every class each epoch.

    Majority classes are *re-sampled every epoch* (so every real image is
    still used across training even though each epoch is capped), minority
    classes are oversampled with replacement when the pool is smaller than
    the quota.
    """

    def __init__(self, labels: np.ndarray, quota: dict[int, int], seed: int = 0):
        self.by_class = {c: np.flatnonzero(labels == c) for c in quota}
        self.quota = quota
        self.rng = np.random.default_rng(seed)

    def __len__(self) -> int:
        return int(sum(self.quota.values()))

    def __iter__(self):
        idx = []
        for c, q in self.quota.items():
            pool = self.by_class[c]
            idx.append(self.rng.choice(pool, q, replace=len(pool) < q))
        idx = np.concatenate(idx)
        self.rng.shuffle(idx)
        return iter(idx.tolist())


def class_weights(counts: np.ndarray, power: float) -> torch.Tensor:
    w = (counts.sum() / np.maximum(counts, 1)) ** power
    return torch.tensor(w / w.mean(), dtype=torch.float32)


@torch.no_grad()
def evaluate(model, dl, dev, amp) -> dict:
    model.eval()
    ys, ps = [], []
    for x, y, *_ in dl:
        with amp:
            p = model(x.to(dev).contiguous(memory_format=torch.channels_last)).float().softmax(-1)
        ys.append(y.numpy())
        ps.append(p.cpu().numpy())
    y, p = np.concatenate(ys), np.concatenate(ps)
    pred = p.argmax(1)
    return {"acc": float((pred == y).mean()), "bal_acc": float(balanced_accuracy_score(y, pred)),
            "macro_f1": float(f1_score(y, pred, average="macro"))}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", choices=["baseline", "balanced"], default="balanced")
    ap.add_argument("--backbone", default=config.BACKBONE)
    ap.add_argument("--img-size", type=int, default=config.IMG_SIZE)
    ap.add_argument("--epochs", type=int, default=config.EPOCHS)
    ap.add_argument("--patience", type=int, default=config.PATIENCE)
    ap.add_argument("--batch-size", type=int, default=config.BATCH_SIZE)
    ap.add_argument("--lr", type=float, default=config.LR)
    ap.add_argument("--weight-power", type=float, default=0.5,
                    help="class weight = (1/freq)^power; 1.0 = inverse frequency, 0 = unweighted")
    ap.add_argument("--init", type=Path, help="start from this checkpoint (decoupled re-balancing / fine-tuning)")
    ap.add_argument("--out-name", help="output folder under models/ (default: --dataset)")
    ap.add_argument("--max-minutes", type=float, default=0)
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--workers", type=int, default=config.NUM_WORKERS)
    a = ap.parse_args()

    torch.manual_seed(config.SEED)
    np.random.seed(config.SEED)
    if a.threads:
        torch.set_num_threads(a.threads)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    out = config.MODELS_DIR / (a.out_name or a.dataset)
    out.mkdir(parents=True, exist_ok=True)

    cs = config.cache_size(a.img_size)
    train_cache = np.load(config.CACHE_DIR / f"train_{cs}.npy", mmap_mode="r")
    val_cache = np.load(config.CACHE_DIR / f"val_{cs}.npy")
    val_ds = HAMDataset(config.SPLIT_DIR / "val.csv", cache=val_cache, size=a.img_size)

    if a.dataset == "baseline":
        train_df = pd.read_csv(config.SPLIT_DIR / "train.csv")
        train_df["cache_idx"] = np.arange(len(train_df))
        train_ds = HAMDataset(train_df, cache=train_cache, train=True, size=a.img_size)
        sampler, shuffle = None, True
        weights = None  # plain CE: this is the "no balancing" reference
    else:
        bal = pd.read_csv(config.DATA_DIR / "balanced_dataset.csv")
        bal = bal[bal["split"] == "train"].reset_index(drop=True)
        quota = json.loads((config.RESULTS_DIR / "fairness_report.json").read_text())["quota"]
        quota = {config.CLASS_TO_IDX[k]: int(v) for k, v in quota.items()}
        train_ds = HAMDataset(bal, cache=train_cache, train=True, size=a.img_size, mixed_quality=True)
        sampler, shuffle = QuotaSampler(bal["label"].to_numpy(), quota, config.SEED), False
        weights = class_weights(np.array([quota[c] for c in range(len(config.CLASSES))]), a.weight_power)

    dl_kw = dict(num_workers=a.workers, persistent_workers=a.workers > 0, pin_memory=dev == "cuda")
    train_dl = DataLoader(train_ds, batch_size=a.batch_size, shuffle=shuffle, sampler=sampler, drop_last=True, **dl_kw)
    val_dl = DataLoader(val_ds, batch_size=64, **dl_kw)

    model = build_model(a.backbone, pretrained=a.init is None).to(dev).to(memory_format=torch.channels_last)
    if a.init:
        model.load_state_dict(torch.load(a.init, map_location=dev, weights_only=False)["state_dict"])
        print(f"initialised from {a.init}", flush=True)
    if weights is None:
        # light inverse-frequency weighting is part of the balanced run only
        weights = torch.ones(len(config.CLASSES))
    crit = torch.nn.CrossEntropyLoss(weight=weights.to(dev), label_smoothing=0.1)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=config.WEIGHT_DECAY)
    steps_per_epoch = len(train_dl)
    total, warm = a.epochs * steps_per_epoch, steps_per_epoch
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: (s + 1) / warm if s < warm else 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, total - warm))))
    amp = torch.autocast(dev, dtype=torch.float16 if dev == "cuda" else torch.bfloat16)
    scaler = torch.amp.GradScaler("cuda") if dev == "cuda" else None

    print(f"{a.dataset}: {len(train_ds)} pool / {len(train_dl) * a.batch_size} per epoch | {a.backbone} @ {a.img_size} "
          f"| weights {np.round(weights.numpy(), 2).tolist()} | device {dev}", flush=True)
    history, best, bad = [], -1.0, 0
    t0 = time.time()
    for epoch in range(a.epochs):
        model.train()
        losses, correct, seen = [], 0, 0
        for i, (x, y, *_) in enumerate(train_dl):
            x, y = x.to(dev).contiguous(memory_format=torch.channels_last), y.to(dev)
            with amp:
                logits = model(x)
                loss = crit(logits.float(), y)
            opt.zero_grad(set_to_none=True)
            if scaler:
                scaler.scale(loss).backward()
                scaler.step(opt)
                scaler.update()
            else:
                loss.backward()
                opt.step()
            sched.step()
            losses.append(loss.item())
            correct += (logits.argmax(1) == y).sum().item()
            seen += len(y)
            if i % 50 == 0:
                print(f"  ep{epoch + 1} it{i}/{steps_per_epoch} loss {np.mean(losses[-50:]):.3f} "
                      f"({(time.time() - t0) / 60:.1f} min)", flush=True)
        val = evaluate(model, val_dl, dev, amp)
        rec = {"epoch": epoch + 1, "train_loss": float(np.mean(losses)), "train_acc": correct / seen,
               "val_acc": val["acc"], "val_bal_acc": val["bal_acc"], "val_macro_f1": val["macro_f1"],
               "lr": opt.param_groups[0]["lr"], "minutes": (time.time() - t0) / 60}
        history.append(rec)
        print(json.dumps(rec), flush=True)
        if val["macro_f1"] > best:
            best, bad = val["macro_f1"], 0
            save_checkpoint(model, out / "best_model.pth", a.backbone, a.img_size, epoch=epoch + 1,
                            val=val, dataset=a.dataset)
        else:
            bad += 1
        (out / "training_history.json").write_text(json.dumps(history, indent=2))
        if bad >= a.patience:
            print("early stopping")
            break
        if a.max_minutes and (time.time() - t0) / 60 > a.max_minutes:
            print("time budget reached")
            break
    print(f"best val macro-F1 {best:.4f}")


if __name__ == "__main__":
    main()
