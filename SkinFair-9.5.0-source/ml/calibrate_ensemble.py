"""Choose the deployed model combination and calibrate its confidence.

1. Compute TTA probabilities of every candidate checkpoint on the validation and test splits.
2. On VALIDATION only: grid-search ensemble weights (single models, pairs, triple) for the best
   macro-F1, then fit a temperature T that minimises the negative log-likelihood (calibration).
3. Report the chosen configuration on TEST (accuracy, balanced accuracy, macro-F1, AUC, ECE
   before/after calibration) and write models/ensemble.json, which the backend loads.

    python ml/calibrate_ensemble.py
"""
from __future__ import annotations

import itertools
import json
import shutil
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import balanced_accuracy_score, f1_score, roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from evaluate_classifier import compute_metrics, predict  # noqa: E402

CANDIDATES = ["balanced", "balanced_ft", "baseline"]


def ece(prob: np.ndarray, y: np.ndarray, bins: int = 15) -> float:
    """Expected calibration error: |confidence − accuracy| averaged over confidence bins."""
    conf, pred = prob.max(1), prob.argmax(1)
    edges = np.linspace(0, 1, bins + 1)
    e = 0.0
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (conf > lo) & (conf <= hi)
        if m.any():
            e += m.mean() * abs((pred[m] == y[m]).mean() - conf[m].mean())
    return float(e)


def temper(prob: np.ndarray, t: float) -> np.ndarray:
    z = np.log(np.clip(prob, 1e-8, 1)) / t
    z -= z.max(1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(1, keepdims=True)


def fit_temperature(prob: np.ndarray, y: np.ndarray) -> float:
    grid = np.arange(0.5, 3.01, 0.05)
    nll = [-np.log(temper(prob, t)[np.arange(len(y)), y] + 1e-12).mean() for t in grid]
    return float(grid[int(np.argmin(nll))])


def score(prob, y):
    pred = prob.argmax(1)
    return {"acc": float((pred == y).mean()), "bal_acc": float(balanced_accuracy_score(y, pred)),
            "macro_f1": float(f1_score(y, pred, average="macro")),
            "macro_auc": float(np.mean([roc_auc_score((y == k).astype(int), prob[:, k]) for k in range(prob.shape[1])]))}


def main() -> None:
    torch.set_num_threads(4)
    runs = [r for r in CANDIDATES if (config.MODELS_DIR / r / "best_model.pth").exists()]
    splits = {}
    for s in ("val", "test"):
        df = pd.read_csv(config.SPLIT_DIR / f"{s}.csv")
        cache = np.load(config.CACHE_DIR / f"{s}_{config.CACHE_SIZE}.npy")
        splits[s] = (df, df["label"].to_numpy(), {r: predict(r, df, cache) for r in runs})
        print(f"{s}: probabilities for {runs}", flush=True)

    _, yv, pv = splits["val"]
    best = None
    weights = np.round(np.arange(0, 1.01, 0.1), 2)
    for w in itertools.product(weights, repeat=len(runs)):
        if sum(w) == 0:
            continue
        p = sum(wi * pv[r] for wi, r in zip(w, runs)) / sum(w)
        sc = score(p, yv)
        key = (round(sc["macro_f1"], 4), round(sc["bal_acc"], 4), -sum(x > 0 for x in w))  # prefer fewer models on ties
        if best is None or key > best[0]:
            best = (key, w, sc)
    _, w, val_sc = best
    combo = {r: float(wi) for r, wi in zip(runs, w) if wi > 0}
    pv_best = sum(wi * pv[r] for r, wi in combo.items()) / sum(combo.values())
    t = fit_temperature(pv_best, yv)
    print("chosen on validation:", combo, "T =", t, val_sc, flush=True)

    df_t, yt, pt = splits["test"]
    raw = sum(wi * pt[r] for r, wi in combo.items()) / sum(combo.values())
    cal = temper(raw, t)
    singles = {r: score(pt[r], yt) for r in runs}
    out = {
        "selected_on": "validation macro-F1", "weights": combo, "temperature": t, "validation": val_sc,
        "test": {**score(cal, yt), "ece_before": ece(raw, yt), "ece_after": ece(cal, yt)},
        "test_single_models": singles,
    }
    # latency of one TTA prediction per member (CPU)
    from classifier import load_classifier, predict_tta
    x = torch.randn(1, 3, config.IMG_SIZE, config.IMG_SIZE)
    t0 = time.perf_counter()
    for r in combo:
        m, _ = load_classifier(config.MODELS_DIR / r / "best_model.pth")
        predict_tta(m, x)
        t1 = time.perf_counter()
        predict_tta(m, x)
        out.setdefault("latency_ms", {})[r] = round((time.perf_counter() - t1) * 1000)
    print(json.dumps(out, indent=2))

    # deployment: heaviest member becomes models/best_model.pth, the rest are extra members
    main = max(combo, key=combo.get)
    shutil.copy(config.MODELS_DIR / main / "best_model.pth", config.MODELS_DIR / "best_model.pth")
    ens = {"main": main, "main_weight": combo[main], "temperature": t,
           "members": [{"ckpt": f"{r}/best_model.pth", "weight": wi} for r, wi in combo.items() if r != main]}
    (config.MODELS_DIR / "ensemble.json").write_text(json.dumps(ens, indent=2))
    (config.RESULTS_DIR / "ensemble_metrics.json").write_text(json.dumps(out, indent=2))
    # full metrics of the deployed (calibrated) configuration, used by the dashboard
    m = compute_metrics(yt, cal, df_t)
    (config.RESULTS_DIR / "deployed_metrics.json").write_text(json.dumps(m, indent=2))
    print("deployed:", ens)


if __name__ == "__main__":
    main()
