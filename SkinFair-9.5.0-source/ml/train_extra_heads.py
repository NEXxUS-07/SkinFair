"""Trained skin-lesion heads for the extra image-and-text models (AI models page): MONET, SigLIP so400m, MedSigLIP...

Out of the box an extra model only compares the photo with a sentence per lesion type (zero-shot). That is a weak
guess, so the app caps all such models together at 15 % of the result. This script makes them real members:

 1. image features from the model, computed exactly as the app does (models/extra/<key>, same processor and size);
 2. a logistic-regression head on HAM10000 (lesion-grouped train split, regularisation chosen on validation);
 3. the share in the final result that helps most on the validation split, with the current combined model
    (EfficientNet + DINOv2 + CLIP head + PanDerm) as the base, never lowering melanoma recall;
 4. before/after on the untouched test split.

A head is bundled as models/extra_heads/<repo>.npz and is used whenever that model is installed in the app.

    DATA_DIR=/path/with/models/extra python ml/train_extra_heads.py --keys suinleelab-monet google-siglip-so400m-patch14-384
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ml"))
sys.path.insert(0, str(ROOT / "backend"))
import ml_config as config  # noqa: E402

OUT = config.MODELS_DIR / "extra_heads"
FEATS = Path(os.environ.get("EXTRA_FEATS", ROOT / "data" / "extra_feats"))
MEL = config.CLASSES.index("mel")
SPLITS = Path(os.environ.get("HAM_SPLITS", ROOT / "data" / "splits"))   # DATA_DIR points at the app's data here


def split(name: str, train_cap: int | None = None) -> pd.DataFrame:
    d = pd.read_csv(SPLITS / f"{name}.csv")
    if train_cap:
        d = pd.concat([g.sample(min(len(g), train_cap), random_state=0) for _, g in d.groupby("label")])
    return d.reset_index(drop=True)


def features(key: str, df: pd.DataFrame, tag: str, bs: int = 8) -> np.ndarray:
    f = FEATS / f"{key}_{tag}.npy"
    if f.exists():
        return np.load(f)
    import torch
    from services import model_registry as mr
    model, proc, *_ = mr._load(key)
    size = getattr(getattr(model.config, "vision_config", None), "image_size", None)
    part = FEATS / f"{key}_{tag}.part.npy"   # saved as it goes, so a restart resumes
    out = [np.load(part)] if part.exists() else []
    first = len(out[0]) if out else 0
    t0 = time.time()
    for i in range(first, len(df), bs):
        imgs = [Image.open(p).convert("RGB") for p in df.image_path[i:i + bs]]
        with torch.no_grad():
            pv = proc(images=imgs, return_tensors="pt")["pixel_values"]
            if size and pv.shape[-1] != size:
                pv = torch.nn.functional.interpolate(pv, size=(size, size), mode="bilinear", align_corners=False)
            e = mr._tensor(model.get_image_features(pixel_values=pv))
            out.append((e / e.norm(dim=-1, keepdim=True)).numpy().astype(np.float32))
        if (i // bs) % 50 == 0:
            done = i + len(imgs)
            print(f"  {key} {tag}: {done}/{len(df)}  {(time.time() - t0) / max(done - first, 1) * (len(df) - done) / 60:.1f} min left", flush=True)
            FEATS.mkdir(parents=True, exist_ok=True)
            np.save(part, np.concatenate(out))
    x = np.concatenate(out)
    FEATS.mkdir(parents=True, exist_ok=True)
    np.save(f, x)
    part.unlink(missing_ok=True)
    return x


def base_probs(df: pd.DataFrame, tag: str) -> np.ndarray:
    """The current combined model's probabilities (no extra models), as the app computes them."""
    f = FEATS / f"base_{tag}.npy"
    if f.exists():
        return np.load(f)
    from services.ml_service import MLService
    svc = MLService.instance()
    svc.load()
    if not svc.is_ready():
        raise SystemExit(f"model did not load: {svc.error}")
    import services.model_registry as mr
    real = mr.shares
    mr.shares = lambda: {}          # the base: extra models off
    out, t0 = [], time.time()
    try:
        for i, p in enumerate(df.image_path):
            r = svc.predict(Image.open(p).convert("RGB"))
            out.append([r["all_class_scores"][c] for c in config.CLASSES])
            if i % 100 == 0 and i:
                print(f"  base {tag}: {i}/{len(df)}  {(time.time() - t0) / i * (len(df) - i) / 60:.1f} min left", flush=True)
    finally:
        mr.shares = real
    x = np.asarray(out, np.float32)
    FEATS.mkdir(parents=True, exist_ok=True)
    np.save(f, x)
    return x


def metrics(p: np.ndarray, y: np.ndarray) -> dict:
    from sklearn.metrics import balanced_accuracy_score, f1_score
    pred = p.argmax(1)
    return {"accuracy": round(float((pred == y).mean()), 4), "balanced_accuracy": round(float(balanced_accuracy_score(y, pred)), 4),
            "macro_f1": round(float(f1_score(y, pred, average="macro")), 4),
            "melanoma_recall": round(float((pred[y == MEL] == MEL).mean()), 4)}


def softmax(z):
    z = z - z.max(1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(1, keepdims=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--keys", nargs="+", required=True)
    ap.add_argument("--train-cap", type=int, default=700, help="photos per lesion type from the train split")
    ap.add_argument("--val-cap", type=int, default=0, help="photos per lesion type from the validation split (0 = all)")
    ap.add_argument("--sample", type=int, default=0, help="quick run: use only this many validation and test photos (random)")
    a = ap.parse_args()
    from sklearn.linear_model import LogisticRegression
    from services import model_registry as mr
    tr, va, te = split("train", a.train_cap), split("val", a.val_cap or None), split("test")
    ytr, yva, yte = tr.label.to_numpy(), va.label.to_numpy(), te.label.to_numpy()
    bva, bte = base_probs(va, "val"), base_probs(te, "test")
    vtag, ttag = "val", "test"
    if a.sample:   # same random photos for the base and the extra model
        rng = np.random.default_rng(0)
        iv = np.sort(rng.choice(len(va), min(a.sample, len(va)), replace=False))
        it = np.sort(rng.choice(len(te), min(a.sample, len(te)), replace=False))
        va, bva, yva = va.iloc[iv].reset_index(drop=True), bva[iv], yva[iv]
        te, bte, yte = te.iloc[it].reset_index(drop=True), bte[it], yte[it]
        vtag, ttag = f"val{a.sample}", f"test{a.sample}"
    report = {"n_val": int(len(yva)), "n_test": int(len(yte)), "base": {"val": metrics(bva, yva), "test": metrics(bte, yte)}, "models": {}}
    print("base test", report["base"]["test"], flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    heads = {}
    for key in a.keys:
        repo = json.loads((mr.path(key) / "config.json").read_text()).get("_name_or_path") or key
        xtr, xva, xte = features(key, tr, "train"), features(key, va, vtag), features(key, te, ttag)
        best = None
        for C in (0.5, 1, 2, 4, 8, 16):
            clf = LogisticRegression(C=C, max_iter=5000, class_weight="balanced").fit(xtr, ytr)
            s = metrics(clf.predict_proba(xva), yva)["balanced_accuracy"]
            if best is None or s > best[0]:
                best = (s, C, clf)
        clf = best[2]
        W, b = clf.coef_.astype(np.float32), clf.intercept_.astype(np.float32)
        pva, pte = softmax(xva @ W.T + b), softmax(xte @ W.T + b)
        heads[key] = (pva, pte)
        np.savez(OUT / f"{key}.npz", W=W, b=b, classes=np.array(config.CLASSES), key=key, C=best[1])
        report["models"][key] = {"repo": repo, "C": best[1], "alone": {"val": metrics(pva, yva), "test": metrics(pte, yte)},
                                 "dim": int(W.shape[1]), "n_train": int(len(ytr))}
        print(key, "alone test", report["models"][key]["alone"]["test"], flush=True)

    # shares that help most on validation (joint grid), never below the base melanoma recall
    keys = list(heads)
    grid = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4]
    base_mel = report["base"]["val"]["melanoma_recall"]
    best = (report["base"]["val"]["balanced_accuracy"], tuple(0 for _ in keys))
    import itertools
    for ws in itertools.product(grid, repeat=len(keys)):
        if sum(ws) > 0.5:
            continue
        p = bva * (1 - sum(ws)) + sum(w * heads[k][0] for w, k in zip(ws, keys))
        m = metrics(p, yva)
        if m["melanoma_recall"] >= base_mel - 1e-9 and m["balanced_accuracy"] > best[0] + 1e-9:
            best = (m["balanced_accuracy"], ws)
    ws = dict(zip(keys, best[1]))
    mix = lambda base, i: base * (1 - sum(ws.values())) + sum(ws[k] * heads[k][i] for k in keys)  # noqa: E731 - as the app mixes
    report["combined"] = {"shares": ws, "val": metrics(mix(bva, 0), yva), "test": metrics(mix(bte, 1), yte)}
    for k in keys:
        report["models"][k]["share"] = ws[k]
    (OUT / "heads.json").write_text(json.dumps(report, indent=2))
    (config.RESULTS_DIR / "extra_model_heads.json").write_text(json.dumps(report, indent=2))
    print("combined test", report["combined"]["test"], "shares", ws, flush=True)


if __name__ == "__main__":
    main()
