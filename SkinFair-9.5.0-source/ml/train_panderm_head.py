"""Add PanDerm as an ensemble member: a logistic-regression head on frozen PanDerm_Base features.

Adopted only if it raises balanced accuracy on the HAM10000 validation split over the current app ensemble
(main + DINOv2 + CLIP head); the test split is scored once, for the report. PanDerm weights are used unchanged.

    python ml/train_panderm_head.py     # -> models/panderm_head.npz + ensemble.json "panderm" (if adopted)
Results: results/panderm_head.json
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
from panderm import CREDIT, VARIANTS, PanDerm  # noqa: E402

VARIANT = next((a.split("=", 1)[1] for a in sys.argv[1:] if a.startswith("--variant=")), "base")
CKPT_NAME = VARIANTS[VARIANT][0]
TAG = "" if VARIANT == "base" else f"_{VARIANT}"

MIN_GAIN = 0.005


def bal_acc(p, y):
    pred = p.argmax(1)
    return float(np.mean([(pred[y == c] == c).mean() for c in np.unique(y)]))


def softmax(z):
    q = np.exp(z - z.max(1, keepdims=True))
    return q / q.sum(1, keepdims=True)


def embed_all(splits) -> dict:
    from PIL import Image
    cache = config.CACHE_DIR / f"panderm{TAG}_emb.npz"
    if cache.exists():
        z = np.load(cache)
        return {s: z[s] for s in splits}
    enc = PanDerm(config.MODELS_DIR / "panderm" / CKPT_NAME, threads=4)
    emb = {}
    train_imgs = np.load(config.CACHE_DIR / "train_256.npy", mmap_mode="r")
    for s in ("train", "val", "test"):
        n, t = len(splits[s]), time.time()
        part = config.CACHE_DIR / f"panderm{TAG}_part_{s}.npy"   # resumable: progress survives a restart
        done = np.load(part) if part.exists() else np.zeros((0, 2 * enc.dim), np.float32)
        out = [done]
        for i in range(len(done), n, 32):
            if s == "train":
                batch = [Image.fromarray(np.asarray(train_imgs[j])) for j in range(i, min(n, i + 32))]
            else:   # exactly as the app: from the original files
                batch = [Image.open(p) for p in splits[s]["image_path"][i:i + 32]]
            out.append(enc.features(batch))
            if (i // 32) % 10 == 9:
                np.save(part, np.concatenate(out))
                print(f"{s} {i + 32}/{n} {time.time() - t:.0f}s", flush=True)
        emb[s] = np.concatenate(out)
        np.save(part, emb[s])
    np.savez(cache, **emb)
    return emb


def main() -> None:
    from PIL import Image
    from services.ml_service import MLService
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    splits = {s: pd.read_csv(config.SPLIT_DIR / f"{s}.csv") for s in ("train", "val", "test")}
    y = {s: splits[s]["label"].to_numpy() for s in splits}
    emb = embed_all(splits)

    best = None   # pooling (CLS / mean / both) and C chosen on validation
    D = emb["train"].shape[1] // 2
    for name, sl in (("cls", slice(0, D)), ("mean", slice(D, 2 * D)), ("both", slice(0, 2 * D))):
        sc = StandardScaler().fit(emb["train"][:, sl])
        X = {s: sc.transform(emb[s][:, sl]) for s in emb}
        for C in (0.01, 0.03, 0.1, 0.3, 1.0):
            clf = LogisticRegression(C=C, max_iter=4000, class_weight="balanced").fit(X["train"], y["train"])
            v = bal_acc(clf.predict_proba(X["val"]), y["val"])
            print(f"{name} C={C}: val bal-acc {v:.4f}", flush=True)
            if best is None or v > best[0]:
                best = (v, name, sl, C, clf, sc)
    head_val, pool, sl, C, clf, sc = best
    p_head = {s: clf.predict_proba(sc.transform(emb[s][:, sl])) for s in ("val", "test")}

    # the current app ensemble on the same images (main + DINOv2 member + CLIP head, as predict() does)
    ms = MLService.instance()
    ms.load()
    clip = np.load(config.CACHE_DIR / "clip_emb.npz")
    cur = {}
    for s in ("val", "test"):
        t = time.time()
        base = np.stack([ms._probs(Image.open(p).convert("RGB")) for p in splits[s]["image_path"]])
        if ms.clip_head:
            W, b, w = ms.clip_head
            base = base * (1 - w) + softmax(clip[s] @ W.T + b) * w
        cur[s] = base
        print(f"current ensemble on {s}: {time.time() - t:.0f}s", flush=True)
    grid = [round(w, 2) for w in np.arange(0, 0.71, 0.05)]
    val = {w: bal_acc(cur["val"] * (1 - w) + p_head["val"] * w, y["val"]) for w in grid}
    w = max(grid, key=lambda k: (round(val[k], 4), -k))
    gain = val[w] - val[0.0]
    mix = cur["test"] * (1 - w) + p_head["test"] * w
    acc = lambda p, t: float((p.argmax(1) == t).mean())  # noqa: E731
    report = {
        "model": CREDIT, "pooling": pool, "C": C, "weight": w, "min_gain": MIN_GAIN,
        "val": {"current_bal_acc": round(val[0.0], 4), "panderm_alone_bal_acc": round(head_val, 4),
                "mixed_bal_acc": round(val[w], 4), "by_weight": {str(k): round(v, 4) for k, v in val.items()}},
        "test (reported once)": {
            "current": {"acc": round(acc(cur["test"], y["test"]), 4), "bal_acc": round(bal_acc(cur["test"], y["test"]), 4)},
            "panderm_alone": {"acc": round(acc(p_head["test"], y["test"]), 4), "bal_acc": round(bal_acc(p_head["test"], y["test"]), 4)},
            "mixed": {"acc": round(acc(mix, y["test"]), 4), "bal_acc": round(bal_acc(mix, y["test"]), 4)}},
    }
    adopt = w > 0 and gain >= MIN_GAIN
    ens_p = config.MODELS_DIR / "ensemble.json"
    prev = json.loads(ens_p.read_text()).get("panderm") if ens_p.exists() else None
    if adopt and prev and prev.get("variant", "base") != VARIANT and val[w] < prev.get("val_bal_acc", 0) + MIN_GAIN:
        adopt = False   # another PanDerm size is already in use and does at least as well
        report["kept"] = f"{prev.get('variant', 'base')} (validation {prev.get('val_bal_acc')}) is as good or better"
    report["variant"] = VARIANT
    report["decision"] = "adopted" if adopt else f"rejected: validation gain {gain * 100:+.2f} points"
    print(json.dumps(report, indent=1))
    config.RESULTS_DIR.mkdir(exist_ok=True)
    (config.RESULTS_DIR / f"panderm{TAG}_head.json").write_text(json.dumps(report, indent=1))
    if adopt:
        np.savez(config.MODELS_DIR / f"panderm{TAG}_head.npz", W=clf.coef_.astype(np.float32), b=clf.intercept_.astype(np.float32),
                 mean=sc.mean_.astype(np.float32), scale=sc.scale_.astype(np.float32),
                 start=np.array(sl.start), stop=np.array(sl.stop), classes=np.array(config.CLASSES))
        ens = json.loads(ens_p.read_text())
        ens["panderm"] = {"variant": VARIANT, "file": f"panderm{TAG}_head.npz", "ckpt": f"panderm/{CKPT_NAME}", "weight": w,
                          "val_bal_acc": report["val"]["mixed_bal_acc"], "credit": CREDIT}
        ens_p.write_text(json.dumps(ens, indent=2))
        print(f"adopted: models/panderm{TAG}_head.npz, ensemble.json updated")


if __name__ == "__main__":
    main()
