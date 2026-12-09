"""Compare classifier exports on the same lesion- or patient-disjoint cases.

Use separate runs for dermoscopy and ordinary phone photos. Thresholds and
temperature are fitted on validation cases. This script writes an evaluation,
without changing the app's inference configuration.
"""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

import numpy as np
from scipy.optimize import minimize_scalar
from scipy.special import softmax
from sklearn.metrics import roc_curve


def read_csv(path: Path, required: set[str]) -> tuple[list[dict[str, str]], list[str]]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        fields = reader.fieldnames or []
        if len(set(fields)) != len(fields) or not required.issubset(fields):
            raise ValueError(f"{path}: missing or duplicate columns (expected {sorted(required)})")
        rows = list(reader)
    if not rows or any(None in row or any(not (row.get(key) or "").strip() for key in required) for row in rows):
        raise ValueError(f"{path}: empty input or malformed row")
    return rows, fields


def keyed(rows: list[dict[str, str]], path: Path) -> dict[str, dict[str, str]]:
    by_id = {row["image_id"]: row for row in rows}
    if len(by_id) != len(rows):
        raise ValueError(f"{path}: duplicate image_id")
    return by_id


def load_cases(path: Path, training_groups: Path) -> list[dict[str, str]]:
    rows, _ = read_csv(path, {"image_id", "group_id", "split", "label"})
    keyed(rows, path)
    split_groups = {
        split: {row["group_id"] for row in rows if row["split"] == split}
        for split in ("validation", "test")
    }
    if set(row["split"] for row in rows) != set(split_groups):
        raise ValueError("Cases must contain both validation and test splits only")
    if split_groups["validation"] & split_groups["test"]:
        raise ValueError("A group_id appears in both validation and test")
    train, _ = read_csv(training_groups, {"group_id"})
    if ({row["group_id"] for row in train} & set.union(*split_groups.values())):
        raise ValueError("A training group_id also appears in validation or test")
    return rows


def load_scores(path: Path, ids: list[str], labels: list[str]) -> np.ndarray:
    columns = [f"p_{label}" for label in labels]
    rows, fields = read_csv(path, {"image_id", *columns})
    if {field for field in fields if field.startswith("p_")} != set(columns):
        raise ValueError(f"{path}: the probability columns do not match the case labels")
    lookup = keyed(rows, path)
    if lookup.keys() != set(ids):
        raise ValueError(f"{path}: image IDs must exactly match the case manifest")
    scores = np.asarray([[float(lookup[key][col]) for col in columns] for key in ids])
    if not np.isfinite(scores).all() or ((scores < 0) | (scores > 1)).any():
        raise ValueError(f"{path}: expected finite probabilities in [0, 1]")
    if not np.allclose(scores.sum(axis=1), 1, atol=1e-4, rtol=0):
        raise ValueError(f"{path}: probabilities must sum to one per image")
    return scores


def nll(scores: np.ndarray, truth: np.ndarray) -> float:
    return float(-np.log(np.clip(scores[np.arange(len(truth)), truth], 1e-12, 1)).mean())


def ratio(a: int, b: int) -> float | None:
    return float(a / b) if b else None


def summarize(
    scores: np.ndarray, truth: np.ndarray, labels: list[str], answered: np.ndarray,
    flagged: np.ndarray | None, review_index: int | None,
) -> dict:
    predictions = scores.argmax(axis=1)
    correct = predictions == truth
    per_class = {}
    for index, label in enumerate(labels):
        actual = truth == index
        predicted = predictions == index
        tp = int((actual & predicted).sum())
        support = int(actual.sum())
        predicted_count = int(predicted.sum())
        per_class[label] = {
            "support": support,
            "recall": ratio(tp, support),
            "precision": ratio(tp, predicted_count),
            "f1": ratio(2 * tp, support + predicted_count),
        }
    recalls = [item["recall"] for item in per_class.values() if item["recall"] is not None]
    f1s = [item["f1"] or 0 for item in per_class.values() if item["support"]]
    result = {
        "n": len(truth),
        "accuracy": float(correct.mean()),
        "balanced_accuracy_present_classes": float(np.mean(recalls)),
        "macro_f1_present_classes": float(np.mean(f1s)),
        "negative_log_likelihood": nll(scores, truth),
        "per_class": per_class,
        "coverage": float(answered.mean()),
        "answered_n": int(answered.sum()),
        "answered_accuracy": ratio(int((correct & answered).sum()), int(answered.sum())),
    }
    if flagged is not None:
        positive = truth == review_index
        positives = int(positive.sum())
        negatives = int((~positive).sum())
        result["review"] = {
            "positives": positives,
            "negatives": negatives,
            "flagged_n": int(flagged.sum()),
            "sensitivity": ratio(int((flagged & positive).sum()), positives),
            "false_alert_rate": ratio(int((flagged & ~positive).sum()), negatives),
        }
    return result


def evaluate(
    scores: np.ndarray, truth: np.ndarray, labels: list[str], validation: np.ndarray,
    review_index: int | None, max_false_alert: float, min_coverage: float,
    groups: dict[str, np.ndarray],
) -> dict:
    test = ~validation
    log_scores = np.log(np.clip(scores, 1e-12, 1))
    fitted = minimize_scalar(
        lambda t: nll(softmax(log_scores[validation] / t, axis=1), truth[validation]),
        bounds=(0.1, 10), method="bounded",
    )
    if not fitted.success:
        raise ValueError("Temperature fitting did not converge")
    calibrated = softmax(log_scores / fitted.x, axis=1)
    confidence = calibrated.max(axis=1)
    val_confidence = np.sort(confidence[validation])[::-1]
    cutoff = float(val_confidence[int(np.ceil(min_coverage * len(val_confidence))) - 1])
    answered = confidence >= cutoff

    threshold = None
    flagged = None
    if review_index is not None:
        review_score = calibrated[:, review_index]
        fpr, tpr, steps = roc_curve(truth[validation] == review_index, review_score[validation],
                                    drop_intermediate=False)
        allowed = np.flatnonzero(fpr <= max_false_alert)
        best = max(allowed, key=lambda i: (tpr[i], -fpr[i], steps[i]))
        threshold = float(steps[best]) if np.isfinite(steps[best]) else None
        flagged = review_score >= threshold if threshold is not None else np.zeros(len(truth), dtype=bool)

    def metrics(mask: np.ndarray) -> dict:
        return summarize(calibrated[mask], truth[mask], labels, answered[mask],
                         flagged[mask] if flagged is not None else None, review_index)

    return {
        "validation_fitted": {
            "temperature": float(fitted.x),
            "answer_threshold": cutoff,
            "review_threshold": threshold,
            "raw_validation_negative_log_likelihood": nll(scores[validation], truth[validation]),
            **metrics(validation),
        },
        "test": {
            "raw_negative_log_likelihood": nll(scores[test], truth[test]),
            **metrics(test),
        },
        "test_subgroups": {
            field: {str(value): metrics(test & (values == value)) for value in np.unique(values[test])}
            for field, values in groups.items()
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cohort", required=True)
    parser.add_argument("--cases", type=Path, required=True)
    parser.add_argument("--training-groups", type=Path, required=True)
    parser.add_argument("--scores", action="append", required=True, metavar="NAME=CSV")
    parser.add_argument("--review-label", help="Ground-truth class to flag for review, such as mel")
    parser.add_argument("--max-false-alert", type=float, default=0.1)
    parser.add_argument("--min-coverage", type=float, default=0.9)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    try:
        if not 0 <= args.max_false_alert <= 1 or not 0 < args.min_coverage <= 1:
            raise ValueError("Invalid false-alert or coverage target")
        rows = load_cases(args.cases, args.training_groups)
        labels = sorted({row["label"] for row in rows})
        validation = np.asarray([row["split"] == "validation" for row in rows])
        truth = np.asarray([labels.index(row["label"]) for row in rows])
        if len(labels) < 2 or any(len(set(truth[mask])) != len(labels) for mask in (validation, ~validation)):
            raise ValueError("At least two classes are required, and every class must appear in both splits")
        review_index = labels.index(args.review_label) if args.review_label else None
        ids = [row["image_id"] for row in rows]
        subgroups = {
            key: np.asarray([(row.get(key) or "").strip() or "unknown" for row in rows])
            for key in ("skin_tone", "device")
            if key in rows[0]
        }
        models = {}
        for item in args.scores:
            name, separator, path = item.partition("=")
            if not separator or not name.strip() or not path or name in models:
                raise ValueError("--scores entries must have unique names and use NAME=CSV")
            models[name] = evaluate(load_scores(Path(path), ids, labels), truth, labels, validation,
                                    review_index, args.max_false_alert, args.min_coverage, subgroups)
        if len(models) < 2:
            raise ValueError("Supply the existing model and at least one candidate for comparison")
        report = {
            "cohort": args.cohort,
            "labels": labels,
            "review_label": args.review_label,
            "validation_targets": {
                "max_false_alert_rate": args.max_false_alert,
                "min_coverage": args.min_coverage,
            },
            "models": models,
        }
        with args.output.open("x", encoding="utf-8") as stream:
            json.dump(report, stream, indent=2, allow_nan=False)
            stream.write("\n")
    except (ValueError, OSError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
