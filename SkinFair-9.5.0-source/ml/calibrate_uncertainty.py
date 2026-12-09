"""Calibrate when the model should say "not sure" instead of giving a diagnosis.

    python ml/calibrate_uncertainty.py

Signals (all thresholds are fitted on the VALIDATION split, then reported on TEST):
  1. confidence   calibrated top-class probability of the deployed ensemble (abstain below t_conf)
  2. disagreement EfficientNet and DINOv2 disagree on the top class while the ensemble confidence is below t_dis
  3. ood          Mahalanobis distance of the image's CLIP embedding to the HAM10000 training classes
                  (class means + shared, shrunk covariance; abstain above the 99th percentile of validation)
  4. quality      blur / exposure / contrast checks (computed per image at run time, see ml/uncertainty.py)

t_conf is chosen so that ~90 % of validation images are answered (coverage target); the test report shows how
much more accurate the answered cases are than the abstained ones (a selective-prediction risk/coverage check).
Writes models/uncertainty.json + models/uncertainty_ood.npz and results/uncertainty_metrics.json.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from PIL import Image
from sklearn.metrics import balanced_accuracy_score, roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

COVERAGE = 0.90
OOD_PCT = 99.0


def clip_embeddings(enc, cache: np.ndarray, bs: int = 64) -> np.ndarray:
    out = []
    for s in range(0, len(cache), bs):
        batch = np.stack([enc.prep(Image.fromarray(a)) for a in cache[s:s + bs]])
        out.append(enc.encode(batch))
    return np.concatenate(out)


def fit_gaussian(emb: np.ndarray, y: np.ndarray, k: int, shrink: float = 0.1):
    means = np.stack([emb[y == c].mean(0) for c in range(k)])
    centred = emb - means[y]
    cov = centred.T @ centred / len(emb)
    cov = (1 - shrink) * cov + shrink * np.trace(cov) / cov.shape[0] * np.eye(cov.shape[0])
    return means.astype(np.float32), np.linalg.inv(cov).astype(np.float32)


def mahalanobis(emb: np.ndarray, means: np.ndarray, prec: np.ndarray) -> np.ndarray:
    d = emb[:, None, :] - means[None]
    return np.sqrt(np.einsum("nkd,de,nke->nk", d, prec, d).min(1))


def temper(p, t):
    z = np.log(np.clip(p, 1e-8, 1)) / t
    z -= z.max(1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(1, keepdims=True)


def main() -> None:
    torch.set_num_threads(4)
    from evaluate_classifier import predict
    from skin_screening import ClipEncoder

    ens = json.loads((config.MODELS_DIR / "ensemble.json").read_text())
    t = float(ens.get("temperature", 1.0))
    k = len(config.CLASSES)
    enc = ClipEncoder("cpu")
    data = {}
    for split in ("train", "val", "test"):
        df = pd.read_csv(config.SPLIT_DIR / f"{split}.csv")
        cache = np.load(config.CACHE_DIR / f"{split}_{config.CACHE_SIZE}.npy", mmap_mode="r")
        emb = clip_embeddings(enc, cache)
        entry = {"y": df["label"].to_numpy(), "emb": emb}
        if split != "train":
            cnn = predict(ens["main"] if (config.MODELS_DIR / ens["main"]).exists() else "balanced", df, np.asarray(cache))
            dino = np.load(config.MODELS_DIR / "dino" / f"probs_{split}.npy")
            w = float(ens.get("main_weight", 1.0))
            mw = sum(m["weight"] for m in ens.get("members", []))
            entry.update(cnn=cnn, dino=dino, ens=temper((w * cnn + mw * dino) / (w + mw), t))
        data[split] = entry
        print(split, "embeddings", emb.shape, flush=True)

    means, prec = fit_gaussian(data["train"]["emb"], data["train"]["y"], k)
    for s in ("val", "test"):
        data[s]["ood"] = mahalanobis(data[s]["emb"], means, prec)
    t_ood = float(np.percentile(data["val"]["ood"], OOD_PCT))

    v = data["val"]
    conf_v = v["ens"].max(1)
    t_conf = float(np.quantile(conf_v, 1 - COVERAGE))
    disagree_v = v["cnn"].argmax(1) != v["dino"].argmax(1)
    # disagreement only matters when the ensemble is not clearly confident: pick the cut that keeps coverage >= 85 %
    t_dis = 0.0
    for cand in np.arange(0.5, 0.95, 0.05):
        abst = (conf_v < t_conf) | (disagree_v & (conf_v < cand)) | (v["ood"] > t_ood)
        if 1 - abst.mean() >= 0.85:
            t_dis = float(cand)

    def evaluate(s):
        d = data[s]
        conf = d["ens"].max(1)
        pred = d["ens"].argmax(1)
        dis = d["cnn"].argmax(1) != d["dino"].argmax(1)
        abst = (conf < t_conf) | (dis & (conf < t_dis)) | (d["ood"] > t_ood)
        keep = ~abst
        y = d["y"]
        mel = config.CLASSES.index("mel")
        out = {"coverage": float(keep.mean()),
               "accuracy_all": float((pred == y).mean()), "accuracy_answered": float((pred[keep] == y[keep]).mean()),
               "accuracy_abstained": float((pred[abst] == y[abst]).mean()) if abst.any() else None,
               "balanced_accuracy_all": float(balanced_accuracy_score(y, pred)),
               "balanced_accuracy_answered": float(balanced_accuracy_score(y[keep], pred[keep])),
               "errors_caught": float(((pred != y) & abst).sum() / max(1, (pred != y).sum())),
               "melanoma_flagged_or_detected": float(((pred == mel) | abst)[y == mel].mean()),
               "reasons": {"low_confidence": float((conf < t_conf).mean()), "disagreement": float((dis & (conf < t_dis)).mean()),
                           "out_of_distribution": float((d["ood"] > t_ood).mean())},
               # wrong answers should look less confident: AUROC of (1 - confidence) for detecting an error
               "error_detection_auroc": float(roc_auc_score((pred != y).astype(int), 1 - conf))}
        return out

    # OOD sanity check: HAM test (in-distribution) vs. corrupted / non-dermoscopic inputs
    rng = np.random.default_rng(0)
    test_cache = np.load(config.CACHE_DIR / f"test_{config.CACHE_SIZE}.npy", mmap_mode="r")
    idx = rng.choice(len(test_cache), 200, replace=False)
    from PIL import ImageFilter
    corrupt = {
        "heavy_blur": [Image.fromarray(test_cache[i]).filter(ImageFilter.GaussianBlur(12)) for i in idx],
        "grayscale_flat": [Image.fromarray(np.full((256, 256, 3), int(test_cache[i].mean()), np.uint8)) for i in idx],
        "random_noise": [Image.fromarray(rng.integers(0, 255, (256, 256, 3), dtype=np.uint8)) for _ in idx],
    }
    assets = Path(__file__).resolve().parents[1] / "backend" / "tests" / "assets"
    extra = [Image.open(p).convert("RGB") for p in sorted(assets.glob("*.jpg")) if not p.name.startswith("mel")]
    if extra:
        corrupt["clinical_photos_and_objects"] = extra
    ood_rep = {}
    for name, imgs in corrupt.items():
        emb = enc.encode(np.stack([enc.prep(i) for i in imgs]))
        sc = mahalanobis(emb, means, prec)
        ind = data["test"]["ood"]
        ood_rep[name] = {"n": len(imgs), "flagged": float((sc > t_ood).mean()),
                         "auroc_vs_ham_test": float(roc_auc_score(np.r_[np.zeros(len(ind)), np.ones(len(sc))], np.r_[ind, sc]))}

    cfg = {"t_conf": t_conf, "t_disagree": t_dis, "t_ood": t_ood, "coverage_target": COVERAGE, "ood_percentile": OOD_PCT,
           "quality": {"min_blur_var": 25.0, "min_mean": 35, "max_mean": 230, "min_std": 12}}
    (config.MODELS_DIR / "uncertainty.json").write_text(json.dumps(cfg, indent=2))
    np.savez_compressed(config.MODELS_DIR / "uncertainty_ood.npz", means=means, prec=prec)
    report = {"thresholds": cfg, "validation": evaluate("val"), "test": evaluate("test"), "ood_check": ood_rep}
    (config.RESULTS_DIR / "uncertainty_metrics.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
