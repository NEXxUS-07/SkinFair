"""Prompt 1C — fairness-constrained dataset balancing.

Step 1 (before generation) — compute per-class quotas and how many synthetic
images each class needs:

    python ml/fairness_balancer.py plan --strategy hybrid --target 800

Step 2 (after ``generate.py --plan results/fairness_report.json``) — build
``data/balanced_dataset.csv`` and measure the effect of balancing:

    python ml/fairness_balancer.py build

Strategies
    equal         every class gets ``target`` images (default = majority count)
    proportional  quota ∝ sqrt(class count), total size unchanged
                  (shrinks the majority, grows minorities)
    hybrid        minorities filled up to ``target``; majority capped at 2×target

Synthetic images never exceed ``max_synth_ratio`` of a class quota; the rest
of a minority quota is reached by oversampling real images with strong
augmentation. Before/after metrics: class distribution, dataset parity
difference, imbalance ratio and per-class recall of a ResNet50 linear probe.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from fairness_metrics import dataset_parity  # noqa: E402

REPORT = config.RESULTS_DIR / "fairness_report.json"
BALANCED_CSV = config.DATA_DIR / "balanced_dataset.csv"


def compute_quota(counts: dict[str, int], strategy: str, target: int | None) -> dict[str, int]:
    n = pd.Series(counts)
    if strategy == "equal":
        t = target or int(n.max())
        return {c: t for c in n.index}
    if strategy == "proportional":
        w = np.sqrt(n)
        return (w / w.sum() * n.sum()).round().astype(int).to_dict()
    if strategy == "hybrid":
        t = target or int(np.median(n))
        return {c: (min(int(v), 2 * t) if v > 2 * t else max(int(v), t)) for c, v in n.items()}
    raise ValueError(strategy)


def plan(strategy: str, target: int | None, max_synth_ratio: float) -> dict:
    train = pd.read_csv(config.SPLIT_DIR / "train.csv")
    counts = train["dx"].value_counts().reindex(config.CLASSES).astype(int).to_dict()
    quota = compute_quota(counts, strategy, target)
    needed = {c: int(min(max(quota[c] - counts[c], 0), int(max_synth_ratio * quota[c]))) for c in config.CLASSES}
    report = {
        "strategy": strategy, "target": target, "max_synth_ratio": max_synth_ratio,
        "real_counts": counts, "quota": quota, "synthetic_needed": needed,
        "before_balancing": dataset_parity(train["dx"], config.CLASSES),
    }
    REPORT.write_text(json.dumps(report, indent=2))
    print(json.dumps({k: report[k] for k in ("real_counts", "quota", "synthetic_needed")}, indent=2))
    return report


def build() -> pd.DataFrame:
    rep = json.loads(REPORT.read_text())
    splits = {s: pd.read_csv(config.SPLIT_DIR / f"{s}.csv") for s in ("train", "val", "test")}
    rows = []
    for s, df in splits.items():
        d = df.copy()
        d["source"], d["split"], d["cache_idx"] = "real", s, np.arange(len(d))
        rows.append(d)
    syn = []
    for c, n in rep["synthetic_needed"].items():
        files = sorted((config.SYNTHETIC_DIR / c).glob("*.png"))[:n]
        syn += [{"image_path": str(p), "image_id": p.stem, "lesion_id": p.stem, "dx": c,
                 "label": config.CLASS_TO_IDX[c], "sex": "unknown", "age_group": "unknown",
                 "source": "synthetic", "split": "train"} for p in files]
    rows.append(pd.DataFrame(syn))
    bal = pd.concat(rows, ignore_index=True)
    cols = ["image_path", "label", "source", "split", "dx", "lesion_id", "sex", "age_group", "cache_idx"]
    bal[cols].to_csv(BALANCED_CSV, index=False)

    # effective (per-epoch) distribution after balancing
    effective = pd.Series(rep["quota"]).reindex(config.CLASSES)
    after = dataset_parity(np.repeat(effective.index, effective.values), config.CLASSES)
    tr = bal[bal["split"] == "train"]
    after["real_vs_synthetic"] = {c: {"real": int(((tr.dx == c) & (tr.source == "real")).sum()),
                                      "synthetic": int(((tr.dx == c) & (tr.source == "synthetic")).sum())}
                                  for c in config.CLASSES}
    rep["after_balancing"] = after
    rep["generated_count_per_class"] = {c: v["synthetic"] for c, v in after["real_vs_synthetic"].items()}
    rep["probe"] = resnet_probe(bal, rep["quota"])
    REPORT.write_text(json.dumps(rep, indent=2))
    print(json.dumps({k: rep[k] for k in ("before_balancing", "after_balancing", "probe")}, indent=2))
    return bal


@torch.no_grad()
def _resnet_features(bal: pd.DataFrame) -> np.ndarray:
    import torchvision
    from PIL import Image

    m = torchvision.models.resnet50(weights="IMAGENET1K_V2")
    m.fc = torch.nn.Identity()
    m.eval()
    cs = config.CACHE_SIZE
    caches = {s: np.load(config.CACHE_DIR / f"{s}_{cs}.npy", mmap_mode="r") for s in ("train", "val")}
    mean = torch.tensor(config.IMAGENET_MEAN).view(1, 3, 1, 1)
    std = torch.tensor(config.IMAGENET_STD).view(1, 3, 1, 1)
    feats = []
    for i in range(0, len(bal), 64):
        chunk = bal.iloc[i:i + 64]
        imgs = [caches[r.split][int(r.cache_idx)] if r.source == "real"
                else np.asarray(Image.open(r.image_path).convert("RGB").resize((cs, cs), Image.BICUBIC))
                for r in chunk.itertuples()]
        x = torch.from_numpy(np.stack(imgs)).permute(0, 3, 1, 2).float().div(255)
        x = torch.nn.functional.interpolate(x, size=224, mode="bilinear", antialias=True)
        feats.append(m((x - mean) / std).numpy())
    return np.concatenate(feats)


def resnet_probe(bal: pd.DataFrame, quota: dict) -> dict:
    """Per-class validation recall of an ImageNet-ResNet50 linear probe,
    trained on the original vs the balanced training set."""
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import balanced_accuracy_score, recall_score
    from sklearn.preprocessing import StandardScaler

    use = bal[bal["split"].isin(["train", "val"])].reset_index(drop=True)
    f = _resnet_features(use)
    tr, va = (use["split"] == "train").to_numpy(), (use["split"] == "val").to_numpy()
    real = (use["source"] == "real").to_numpy()
    y = use["label"].to_numpy()
    rng = np.random.default_rng(config.SEED)
    bal_idx = np.concatenate([rng.choice(np.flatnonzero(tr & (y == config.CLASS_TO_IDX[c])), q,
                                         replace=(tr & (y == config.CLASS_TO_IDX[c])).sum() < q)
                              for c, q in quota.items()])
    out = {}
    for name, idx in (("before", np.flatnonzero(tr & real)), ("after", bal_idx)):
        sc = StandardScaler().fit(f[idx])
        clf = LogisticRegression(max_iter=2000, C=0.5).fit(sc.transform(f[idx]), y[idx])
        pred = clf.predict(sc.transform(f[va]))
        rec = recall_score(y[va], pred, average=None, labels=range(len(config.CLASSES)), zero_division=0)
        out[name] = {"per_class_recall": dict(zip(config.CLASSES, map(float, rec))),
                     "accuracy": float((pred == y[va]).mean()),
                     "balanced_accuracy": float(balanced_accuracy_score(y[va], pred))}
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["plan", "build"])
    ap.add_argument("--strategy", choices=["equal", "proportional", "hybrid"], default="hybrid")
    ap.add_argument("--target", type=int, default=800)
    ap.add_argument("--max-synth-ratio", type=float, default=0.5)
    a = ap.parse_args()
    plan(a.strategy, a.target, a.max_synth_ratio) if a.step == "plan" else build()
