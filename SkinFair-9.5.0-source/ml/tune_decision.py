"""Tune how the deployed ensemble turns probabilities into a decision, to raise balanced accuracy.

HAM10000 is dominated by melanocytic nevi (~67 %), so the models lean towards "nevus" and under-call rare
classes (melanoma, actinic keratosis, dermatofibroma). This script learns
  * the weight between the EfficientNet and DINOv2 members, and
  * one additive log-score correction per class ("class bias", like a prior / logit adjustment),
on the VALIDATION split only, with 5-fold cross-validation inside it to check that the gain is real
(fit on 4 folds, measure on the 5th). The correction is deployed only if the cross-validated objective
improves; the TEST split is used once, at the end, to report before/after numbers.

    python ml/tune_decision.py     (needs models/balanced/probs_{val,test}.npy and models/dino/probs_{val,test}.npy)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import balanced_accuracy_score, f1_score, recall_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

CLASSES = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]
STEPS = np.round(np.arange(-1.5, 1.51, 0.1), 2)


def temper(p, t):
    q = np.power(np.clip(p, 1e-12, 1), 1.0 / t)
    return q / q.sum(1, keepdims=True)


def apply_bias(p, b):
    q = p * np.exp(b)[None]
    return q / q.sum(1, keepdims=True)


def objective(p, y):
    pred = p.argmax(1)
    return balanced_accuracy_score(y, pred) + f1_score(y, pred, average="macro") + 0.5 * (pred == y).mean()


def fit_bias(p, y, rounds=4):
    """Coordinate ascent over one log-bias per class (nevus fixed at 0 as the reference)."""
    b = np.zeros(p.shape[1])
    best = objective(p, y)
    for _ in range(rounds):
        improved = False
        for k in range(p.shape[1]):
            if CLASSES[k] == "nv":
                continue
            for v in STEPS:
                c = b.copy()
                c[k] = v
                s = objective(apply_bias(p, c), y)
                if s > best + 1e-9:
                    best, b, improved = s, c, True
        if not improved:
            break
    return b


def report(p, y):
    pred = p.argmax(1)
    rec = recall_score(y, pred, average=None, labels=range(len(CLASSES)))
    return {"acc": round(float((pred == y).mean()), 4), "bal_acc": round(float(balanced_accuracy_score(y, pred)), 4),
            "macro_f1": round(float(f1_score(y, pred, average="macro")), 4),
            "recall": {c: round(float(r), 3) for c, r in zip(CLASSES, rec)}}


def main() -> None:
    y = {s: pd.read_csv(config.SPLIT_DIR / f"{s}.csv")["label"].to_numpy() for s in ("val", "test")}
    main_p = {s: np.load(config.MODELS_DIR / "balanced" / f"probs_{s}.npy") for s in ("val", "test")}
    dino_p = {s: np.load(config.MODELS_DIR / "dino" / f"probs_{s}.npy") for s in ("val", "test")}
    ens = json.loads((config.MODELS_DIR / "ensemble.json").read_text())
    T = float(ens.get("temperature", 1.0))

    def combine(s, w):
        return temper((w * main_p[s] + (1 - w) * dino_p[s]), T)

    current = {s: combine(s, float(ens.get("main_weight", 0.5)) / (ens["main_weight"] + ens["members"][0]["weight"]))
               for s in ("val", "test")}

    # 1) member weight, chosen by validation objective
    weights = np.round(np.arange(0.3, 0.71, 0.05), 2)
    w = max(weights, key=lambda x: objective(combine("val", x), y["val"]))

    # 2) class bias with 5-fold cross-validation inside the validation split
    pv, yv = combine("val", w), y["val"]
    rng = np.random.default_rng(42)
    idx = rng.permutation(len(yv))
    folds = np.array_split(idx, 5)
    cv_before, cv_after, biases = [], [], []
    for i in range(5):
        hold = folds[i]
        fit = np.concatenate([folds[j] for j in range(5) if j != i])
        b = fit_bias(pv[fit], yv[fit])
        biases.append(b)
        cv_before.append(objective(pv[hold], yv[hold]))
        cv_after.append(objective(apply_bias(pv[hold], b), yv[hold]))
    bias = np.mean(biases, axis=0)
    gain = float(np.mean(cv_after) - np.mean(cv_before))
    deploy = gain > 0.005
    print(f"weight {w}; cross-validated objective {np.mean(cv_before):.4f} -> {np.mean(cv_after):.4f} (gain {gain:+.4f})")

    final = {s: apply_bias(combine(s, w), bias) if deploy else combine(s, w) for s in ("val", "test")}
    out = {
        "method": "member weight + per-class log-bias, fitted on the validation split with 5-fold CV",
        "main_weight": float(w), "class_bias": {c: round(float(v), 3) for c, v in zip(CLASSES, bias)},
        "cv_objective_before": round(float(np.mean(cv_before)), 4), "cv_objective_after": round(float(np.mean(cv_after)), 4),
        "deployed": bool(deploy),
        "test_before": report(current["test"], y["test"]), "test_after": report(final["test"], y["test"]),
        "val_before": report(current["val"], y["val"]), "val_after": report(final["val"], y["val"]),
    }
    print(json.dumps(out, indent=1))
    (config.RESULTS_DIR / "decision_tuning.json").write_text(json.dumps(out, indent=2))
    if deploy:
        ens["main_weight"] = float(w)
        ens["members"][0]["weight"] = round(1 - float(w), 4)
        ens["class_bias"] = [round(float(v), 4) for v in bias]
        (config.MODELS_DIR / "ensemble.json").write_text(json.dumps(ens, indent=2))
        print("deployed to models/ensemble.json")


if __name__ == "__main__":
    main()
