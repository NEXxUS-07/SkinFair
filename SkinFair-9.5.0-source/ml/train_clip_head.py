"""A third ensemble member that costs almost nothing at analysis time: a logistic-regression head on the CLIP image
embedding the app already computes for every photo (skin screening). Adopted only if it improves balanced accuracy
on the HAM10000 validation split; the test split is scored once, for the report.

    python ml/train_clip_head.py            # -> models/clip_head.npz + models/ensemble.json "clip_head" (if adopted)
Results: results/clip_head.json
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "ml"), str(ROOT / "backend")]
import ml_config as config  # noqa: E402

MIN_GAIN = 0.005


def bal_acc(p, y):
    pred = p.argmax(1)
    return float(np.mean([(pred[y == c] == c).mean() for c in np.unique(y)]))


def main() -> None:
    from PIL import Image
    from services.ml_service import MLService
    from sklearn.linear_model import LogisticRegression

    ms = MLService.instance()
    ms.load()
    if ms.onnx:
        ms.onnx["extra"] = []
    enc = ms.screener
    splits = {s: pd.read_csv(config.SPLIT_DIR / f"{s}.csv") for s in ("train", "val", "test")}
    cache = config.CACHE_DIR / "clip_emb.npz"
    if cache.exists():
        z = np.load(cache)
        emb = {s: z[s] for s in splits}
    else:
        emb = {}
        t = time.time()
        train_imgs = np.load(config.CACHE_DIR / "train_256.npy", mmap_mode="r")
        emb["train"] = np.stack([enc.embed(Image.fromarray(np.asarray(train_imgs[i]))).numpy()[0] for i in range(len(splits["train"]))])
        print(f"train embeddings {emb['train'].shape} in {time.time() - t:.0f}s", flush=True)
        for s in ("val", "test"):   # exactly as the app: from the original files
            emb[s] = np.stack([enc.embed(Image.open(p).convert("RGB")).numpy()[0] for p in splits[s]["image_path"]])
            print(s, "embeddings", emb[s].shape, flush=True)
        np.savez(cache, **emb)
    y = {s: splits[s]["label"].to_numpy() for s in splits}

    # head: choose C on validation balanced accuracy
    best = None
    for C in (0.1, 0.3, 1.0, 3.0, 10.0):
        clf = LogisticRegression(C=C, max_iter=3000, class_weight="balanced")
        clf.fit(emb["train"], y["train"])
        s = bal_acc(clf.predict_proba(emb["val"]), y["val"])
        print(f"C={C}: val bal-acc {s:.4f}", flush=True)
        if best is None or s > best[0]:
            best = (s, C, clf)
    head_val, C, clf = best
    p_head = {s: clf.predict_proba(emb[s]) for s in ("val", "test")}

    # the current app ensemble on the same images
    cur = {}
    for s in ("val", "test"):
        t = time.time()
        cur[s] = np.stack([ms._probs(Image.open(p).convert("RGB")) for p in splits[s]["image_path"]])
        print(f"current ensemble on {s}: {time.time() - t:.0f}s", flush=True)
    grid = [round(w, 2) for w in np.arange(0, 0.61, 0.05)]
    val = {w: bal_acc(cur["val"] * (1 - w) + p_head["val"] * w, y["val"]) for w in grid}
    w = max(grid, key=lambda k: (round(val[k], 4), -k))
    gain = val[w] - val[0.0]
    mix = cur["test"] * (1 - w) + p_head["test"] * w
    acc = lambda p, t: float((p.argmax(1) == t).mean())  # noqa: E731
    report = {
        "C": C, "weight": w, "min_gain": MIN_GAIN,
        "val": {"current_bal_acc": round(val[0.0], 4), "head_alone_bal_acc": round(head_val, 4), "mixed_bal_acc": round(val[w], 4),
                "by_weight": {str(k): round(v, 4) for k, v in val.items()}},
        "test (reported once)": {"current": {"acc": round(acc(cur["test"], y["test"]), 4), "bal_acc": round(bal_acc(cur["test"], y["test"]), 4)},
                                 "mixed": {"acc": round(acc(mix, y["test"]), 4), "bal_acc": round(bal_acc(mix, y["test"]), 4)}},
    }
    adopt = w > 0 and gain >= MIN_GAIN
    report["decision"] = "adopted" if adopt else f"rejected: validation gain {gain * 100:+.2f} points"
    print(json.dumps(report, indent=1))
    (config.RESULTS_DIR / "clip_head.json").write_text(json.dumps(report, indent=1))
    if adopt:
        np.savez(config.MODELS_DIR / "clip_head.npz", W=clf.coef_.astype(np.float32), b=clf.intercept_.astype(np.float32),
                 classes=np.array(config.CLASSES))
        ens_p = config.MODELS_DIR / "ensemble.json"
        ens = json.loads(ens_p.read_text())
        ens["clip_head"] = {"file": "clip_head.npz", "weight": w, "val_bal_acc": report["val"]["mixed_bal_acc"]}
        ens_p.write_text(json.dumps(ens, indent=2))
        print("adopted: models/clip_head.npz, ensemble.json updated")


if __name__ == "__main__":
    main()
