"""Train a research-only HAM10000 candidate from the mirror's training parquets.

The app does not load this artifact. Repartition the selected shards by lesion ID
to compare candidates and evaluate the selected model on a disjoint holdout.
"""
from __future__ import annotations

import argparse
from io import BytesIO
import json
from pathlib import Path

import joblib
import numpy as np
from PIL import Image, ImageOps
import pyarrow.parquet as pq
from sklearn.dummy import DummyClassifier
from sklearn.metrics import accuracy_score, balanced_accuracy_score, f1_score, recall_score
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC


LABELS = {
    "actinic_keratoses": "akiec",
    "basal_cell_carcinoma": "bcc",
    "benign_keratosis-like_lesions": "bkl",
    "dermatofibroma": "df",
    "melanoma": "mel",
    "melanocytic_Nevi": "nv",
    "vascular_lesions": "vasc",
}
CLASSES = sorted(LABELS.values())


def features(data: bytes) -> np.ndarray:
    with Image.open(BytesIO(data)) as image:
        rgb = np.asarray(ImageOps.fit(image.convert("RGB"), (48, 48)), dtype=np.float32) / 255
    tiles = rgb.reshape(4, 12, 4, 12, 3)
    luminance = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    dy, dx = np.gradient(luminance)
    gradient = np.hypot(dx, dy).reshape(4, 12, 4, 12)
    return np.concatenate([
        tiles.mean(axis=(1, 3)).ravel(),
        tiles.std(axis=(1, 3)).ravel(),
        gradient.mean(axis=(1, 3)).ravel(),
        gradient.std(axis=(1, 3)).ravel(),
        *(np.histogram(channel, bins=12, range=(0, 1))[0] / (48 * 48) for channel in rgb.transpose(2, 0, 1)),
    ])


def load(paths: list[Path]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    images = {}
    for path in paths:
        parquet = pq.ParquetFile(path)
        columns = ["image_id", "lesion_id", "dx", "image"]
        for batch in parquet.iter_batches(batch_size=64, columns=columns):
            for record in batch.to_pylist():
                key = record["image_id"]
                group = record["lesion_id"]
                label = LABELS.get(record["dx"], record["dx"])
                if key and group and label in CLASSES and key not in images:
                    images[key] = (features(record["image"]["bytes"]), label, group)
        print(f"{path.name}: {len(images)} unique images so far", flush=True)
    x, y, groups = zip(*images.values())
    return np.stack(x), np.asarray(y), np.asarray(groups)


def metrics(y: np.ndarray, prediction: np.ndarray) -> dict:
    return {
        "accuracy": float(accuracy_score(y, prediction)),
        "balanced_accuracy": float(balanced_accuracy_score(y, prediction)),
        "macro_f1": float(f1_score(y, prediction, labels=CLASSES, average="macro", zero_division=0)),
        "recall": dict(zip(CLASSES, recall_score(y, prediction, labels=CLASSES, average=None, zero_division=0).tolist())),
        "support": {label: int((y == label).sum()) for label in CLASSES},
    }


def candidate(c: float):
    return make_pipeline(StandardScaler(), SVC(C=c, class_weight="balanced"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("parquets", nargs="+", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    x, y, groups = load(args.parquets)
    outer = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=42)
    development, test = next(outer.split(x, y, groups))
    inner = StratifiedGroupKFold(n_splits=4, shuffle=True, random_state=43)
    train_index, validation_index = next(inner.split(x[development], y[development], groups[development]))
    train, validation = development[train_index], development[validation_index]
    splits = {"train": train, "validation": validation, "test": test}
    memberships = [set(groups[index]) for index in splits.values()]
    if len(set.union(*memberships)) != sum(map(len, memberships)):
        raise ValueError("Lesion IDs overlap across splits")
    if any(set(y[index]) != set(CLASSES) for index in splits.values()):
        raise ValueError("Each split must have examples of all seven classes")

    scores = {}
    for c in (0.5, 2.0, 8.0):
        model = candidate(c).fit(x[train], y[train])
        scores[c] = metrics(y[validation], model.predict(x[validation]))
    selected = max(scores, key=lambda c: scores[c]["balanced_accuracy"])
    model = candidate(selected).fit(x[development], y[development])
    baseline = DummyClassifier(strategy="most_frequent").fit(x[development], y[development])
    report = {
        "scope": "HAM10000 mirror training shards; internal lesion-disjoint holdout; research only",
        "images": len(x),
        "lesions": len(set(groups)),
        "split_sizes": {name: len(index) for name, index in splits.items()},
        "sources": [path.name for path in args.parquets],
        "selected_c": selected,
        "validation": scores,
        "test": metrics(y[test], model.predict(x[test])),
        "majority_baseline_test": metrics(y[test], baseline.predict(x[test])),
    }
    args.output.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, args.output / "cpu_candidate.joblib", compress=3)
    (args.output / "cpu_candidate_metrics.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report["test"], indent=2), flush=True)


if __name__ == "__main__":
    main()
