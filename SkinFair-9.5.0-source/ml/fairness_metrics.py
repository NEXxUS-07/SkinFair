"""Fairness metrics shared by the balancer, the evaluator and the report.

Two notions of fairness are measured:

* **Class fairness** — is every lesion type served equally well?
  ``recall_gap`` = max per-class recall − min per-class recall.
* **Group fairness** across a sensitive attribute (patient sex / age group;
  HAM10000 has no skin-tone labels), one-vs-rest per class:
    - Demographic parity difference (DPD):  max_g P(ŷ=c | g) − min_g P(ŷ=c | g)
    - Equal opportunity difference (EOD):   max_g TPR_c(g) − min_g TPR_c(g)
  averaged over classes.

``fairness_score`` (0–1, higher is fairer) used on the dashboard:
    1 − ½·recall_gap − ½·mean EOD
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def _groups(sensitive, min_size: int = 30):
    s = pd.Series(sensitive).astype(str)
    keep = [g for g, n in s.value_counts().items() if g != "unknown" and n >= min_size]
    return s, keep


def demographic_parity_difference(y_pred, sensitive, n_classes: int) -> dict:
    s, groups = _groups(sensitive)
    y_pred = np.asarray(y_pred)
    per_class = []
    for c in range(n_classes):
        rates = [np.mean(y_pred[(s == g).to_numpy()] == c) for g in groups]
        per_class.append(float(max(rates) - min(rates)) if len(rates) > 1 else 0.0)
    return {"per_class": per_class, "mean": float(np.mean(per_class)), "max": float(np.max(per_class))}


def equal_opportunity_difference(y_true, y_pred, sensitive, n_classes: int, min_pos: int = 5) -> dict:
    s, groups = _groups(sensitive)
    y_true, y_pred = np.asarray(y_true), np.asarray(y_pred)
    per_class = []
    for c in range(n_classes):
        tprs = []
        for g in groups:
            m = (s == g).to_numpy() & (y_true == c)
            if m.sum() >= min_pos:
                tprs.append(np.mean(y_pred[m] == c))
        per_class.append(float(max(tprs) - min(tprs)) if len(tprs) > 1 else 0.0)
    return {"per_class": per_class, "mean": float(np.mean(per_class)), "max": float(np.max(per_class))}


def recall_gap(per_class_recall) -> float:
    r = np.asarray(per_class_recall, dtype=float)
    return float(r.max() - r.min())


def fairness_score(per_class_recall, eod_mean: float) -> float:
    return float(np.clip(1 - 0.5 * recall_gap(per_class_recall) - 0.5 * eod_mean, 0, 1))


def dataset_parity(labels, classes) -> dict:
    """Class-level parity of a *dataset* (used before/after balancing)."""
    counts = pd.Series(labels).value_counts().reindex(classes).fillna(0)
    share = counts / counts.sum()
    return {
        "class_distribution": counts.astype(int).to_dict(),
        "imbalance_ratio": float(counts.max() / max(counts.min(), 1)),
        # how far each class is from the uniform share 1/K (0 = perfectly balanced)
        "demographic_parity_difference": float(share.max() - share.min()),
    }


def mcnemar(correct_a, correct_b) -> dict:
    """McNemar's test (exact binomial for small counts, chi² with continuity otherwise)."""
    from scipy.stats import binomtest, chi2

    a, b = np.asarray(correct_a, bool), np.asarray(correct_b, bool)
    n01 = int(np.sum(a & ~b))   # A right, B wrong
    n10 = int(np.sum(~a & b))   # A wrong, B right
    n = n01 + n10
    if n == 0:
        return {"b": n01, "c": n10, "statistic": 0.0, "p_value": 1.0}
    if n < 25:
        p = binomtest(min(n01, n10), n, 0.5).pvalue
        stat = float(min(n01, n10))
    else:
        stat = (abs(n01 - n10) - 1) ** 2 / n
        p = float(chi2.sf(stat, 1))
    return {"b": n01, "c": n10, "statistic": float(stat), "p_value": float(min(p, 1.0))}
