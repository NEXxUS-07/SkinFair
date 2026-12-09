"""Evaluate trained classifiers on the held-out test split (Prompt 2A).

    python ml/evaluate_classifier.py                # baseline + balanced (whatever exists)
    python ml/evaluate_classifier.py --runs balanced

Per run -> results/<run>/: metrics.json (accuracy, precision, recall, F1,
one-vs-rest AUC-ROC per class, fairness metrics by sex and age group),
predictions.csv, confusion_matrix.png, roc_curves.png, training_curves.png.
Then results/comparison.png + results/<run>_metrics.json for the report.
TTA (flips) is used for the final numbers.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import seaborn as sns  # noqa: E402
import torch  # noqa: E402
from sklearn.metrics import (balanced_accuracy_score, confusion_matrix, precision_recall_fscore_support,  # noqa: E402
                             roc_auc_score, roc_curve)
from torch.utils.data import DataLoader  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
import fairness_metrics as fm  # noqa: E402
from classifier import load_classifier, predict_tta  # noqa: E402
from dataset import HAMDataset  # noqa: E402

C = config.CLASSES
K = len(C)


def predict(run: str, df: pd.DataFrame, cache: np.ndarray) -> np.ndarray:
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    model, ck = load_classifier(config.MODELS_DIR / run / "best_model.pth", dev)
    dl = DataLoader(HAMDataset(df, cache=cache, size=ck["img_size"]), batch_size=64, num_workers=2)
    probs = []
    for x, *_ in dl:
        with torch.autocast(dev, dtype=torch.bfloat16 if dev == "cpu" else torch.float16):
            probs.append(predict_tta(model, x.to(dev)).cpu().numpy())
    return np.concatenate(probs)


def compute_metrics(y: np.ndarray, prob: np.ndarray, df: pd.DataFrame) -> dict:
    pred = prob.argmax(1)
    p, r, f, s = precision_recall_fscore_support(y, pred, labels=range(K), zero_division=0)
    cm = confusion_matrix(y, pred, labels=range(K))
    per_class = {}
    for i, c in enumerate(C):
        yb = (y == i).astype(int)
        per_class[c] = {
            "precision": float(p[i]), "recall": float(r[i]), "f1": float(f[i]), "support": int(s[i]),
            "accuracy": float(((pred == i) == (y == i)).mean()),  # one-vs-rest accuracy
            "auc_roc": float(roc_auc_score(yb, prob[:, i])) if 0 < yb.sum() < len(yb) else None,
        }
    eod_sex = fm.equal_opportunity_difference(y, pred, df["sex"], K)
    eod_age = fm.equal_opportunity_difference(y, pred, df["age_group"], K)
    dpd_sex = fm.demographic_parity_difference(pred, df["sex"], K)
    dpd_age = fm.demographic_parity_difference(pred, df["age_group"], K)
    for i, c in enumerate(C):
        per_class[c]["demographic_parity_diff"] = dpd_sex["per_class"][i]
        per_class[c]["equal_opportunity_diff"] = eod_sex["per_class"][i]
    recalls = [per_class[c]["recall"] for c in C]
    grid = np.linspace(0, 1, 41)
    roc = {}
    for i, c in enumerate(C):
        fpr, tpr, _ = roc_curve((y == i).astype(int), prob[:, i])
        roc[c] = [{"fpr": round(float(f), 3), "tpr": round(float(t), 4)} for f, t in zip(grid, np.interp(grid, fpr, tpr))]
    return {
        "accuracy": float((pred == y).mean()),
        "balanced_accuracy": float(balanced_accuracy_score(y, pred)),
        "macro_precision": float(p.mean()), "macro_recall": float(r.mean()), "macro_f1": float(f.mean()),
        "weighted_f1": float(np.average(f, weights=s)),
        "macro_auc_roc": float(np.mean([v["auc_roc"] for v in per_class.values() if v["auc_roc"] is not None])),
        "per_class": per_class,
        "confusion_matrix": cm.tolist(),
        "fairness": {
            "recall_gap": fm.recall_gap(recalls),
            "min_class_recall": float(min(recalls)),
            "demographic_parity_difference": {"sex": dpd_sex, "age_group": dpd_age},
            "equal_opportunity_difference": {"sex": eod_sex, "age_group": eod_age},
            "fairness_score": fm.fairness_score(recalls, eod_sex["mean"]),
        },
        "roc_curve": roc,
        "n_test": int(len(y)),
    }


def plots(run: str, y, prob, m: dict, out: Path) -> None:
    cm = np.array(m["confusion_matrix"])
    fig, axes = plt.subplots(1, 2, figsize=(15, 6))
    sns.heatmap(cm, annot=True, fmt="d", cmap="Blues", xticklabels=C, yticklabels=C, ax=axes[0])
    axes[0].set(title=f"{run}: confusion matrix (counts)", xlabel="Predicted", ylabel="Actual")
    sns.heatmap(cm / cm.sum(1, keepdims=True), annot=True, fmt=".2f", cmap="Blues", xticklabels=C,
                yticklabels=C, ax=axes[1])
    axes[1].set(title="row-normalised (recall)", xlabel="Predicted", ylabel="Actual")
    fig.tight_layout()
    fig.savefig(out / "confusion_matrix.png", dpi=120)
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(7, 6))
    for i, c in enumerate(C):
        fpr, tpr, _ = roc_curve((y == i).astype(int), prob[:, i])
        ax.plot(fpr, tpr, label=f"{c} (AUC {m['per_class'][c]['auc_roc']:.3f})")
    ax.plot([0, 1], [0, 1], "k--", lw=0.8)
    ax.set(title=f"{run}: one-vs-rest ROC", xlabel="FPR", ylabel="TPR")
    ax.legend()
    fig.tight_layout()
    fig.savefig(out / "roc_curves.png", dpi=120)
    plt.close(fig)

    hist_p = config.MODELS_DIR / run / "training_history.json"
    if hist_p.exists():
        h = pd.DataFrame(json.loads(hist_p.read_text()))
        fig, axes = plt.subplots(1, 2, figsize=(12, 4))
        axes[0].plot(h.epoch, h.train_loss, "o-", label="train loss")
        axes[0].legend()
        for k in ("train_acc", "val_acc", "val_bal_acc", "val_macro_f1"):
            axes[1].plot(h.epoch, h[k], "o-", label=k)
        axes[1].legend()
        fig.suptitle(f"{run} training history")
        fig.tight_layout()
        fig.savefig(out / "training_curves.png", dpi=120)
        plt.close(fig)


def comparison_plot(results: dict) -> None:
    rows = [{"run": run, "class": c, "metric": k, "value": m["per_class"][c][k]}
            for run, m in results.items() for c in C for k in ("recall", "f1")]
    df = pd.DataFrame(rows)
    fig, axes = plt.subplots(1, 2, figsize=(15, 5))
    for ax, k in zip(axes, ("recall", "f1")):
        sns.barplot(df[df.metric == k], x="class", y="value", hue="run", ax=ax,
                    palette={"baseline": "#9CA3AF", "balanced": "#1A56B0"})
        ax.set(title=f"Per-class {k}: baseline vs fairness-balanced", ylim=(0, 1))
    fig.tight_layout()
    fig.savefig(config.RESULTS_DIR / "comparison.png", dpi=120)
    plt.close(fig)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", nargs="+", default=["baseline", "balanced"])
    a = ap.parse_args()
    test = pd.read_csv(config.SPLIT_DIR / "test.csv")
    cache = np.load(config.CACHE_DIR / f"test_{config.CACHE_SIZE}.npy")
    y = test["label"].to_numpy()
    results = {}
    for run in a.runs:
        if not (config.MODELS_DIR / run / "best_model.pth").exists():
            print(f"skip {run}: no checkpoint")
            continue
        prob = predict(run, test, cache)
        m = compute_metrics(y, prob, test)
        out = config.RESULTS_DIR / run
        out.mkdir(exist_ok=True)
        (out / "metrics.json").write_text(json.dumps(m, indent=2))
        (config.RESULTS_DIR / f"{run}_metrics.json").write_text(json.dumps(m, indent=2))
        pd.DataFrame(prob, columns=C).assign(image_id=test["image_id"], label=y, pred=prob.argmax(1)) \
            .to_csv(out / "predictions.csv", index=False)
        plots(run, y, prob, m, out)
        results[run] = m
        print(f"{run}: acc {m['accuracy']:.4f} | bal-acc {m['balanced_accuracy']:.4f} | macro-F1 {m['macro_f1']:.4f} "
              f"| macro-AUC {m['macro_auc_roc']:.4f} | fairness {m['fairness']['fairness_score']:.3f}")
    if len(results) == 2:
        comparison_plot(results)


if __name__ == "__main__":
    main()
