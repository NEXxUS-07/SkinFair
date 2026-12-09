"""Prompt 1A — HAM10000 preprocessing, EDA and bias analysis.

* class distribution + imbalance ratio
* demographic breakdown (sex / age group) used later as sensitive attributes
* leakage-free 70/15/15 split: stratified on ``dx`` and grouped on
  ``lesion_id`` (HAM10000 contains several photos of the same lesion, a plain
  random split leaks them across train/test and inflates accuracy)
* uint8 numpy caches of resized images so CPU training is not I/O bound

Run:  python ml/preprocessing.py
"""
from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import seaborn as sns  # noqa: E402
from PIL import Image  # noqa: E402
from sklearn.model_selection import StratifiedGroupKFold  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

CACHE_SIZE = config.CACHE_SIZE  # images are cached at this size and randomly cropped to IMG_SIZE


def age_group(age) -> str:
    if pd.isna(age):
        return "unknown"
    if age < 40:
        return "<40"
    if age < 60:
        return "40-59"
    return "60+"


def load_metadata() -> pd.DataFrame:
    df = pd.read_csv(config.METADATA_CSV)
    df = df[df["dx"].isin(config.CLASSES)].copy()
    df["label"] = df["dx"].map(config.CLASS_TO_IDX)
    df["image_path"] = df["image_id"].map(lambda i: str(config.IMAGE_DIR / f"{i}.jpg"))
    df["sex"] = df["sex"].fillna("unknown").str.lower()
    df["age_group"] = df["age"].map(age_group)
    return df.reset_index(drop=True)


def class_stats(df: pd.DataFrame) -> dict:
    counts = df["dx"].value_counts().reindex(config.CLASSES).fillna(0).astype(int)
    return {
        "total": int(len(df)),
        "counts": counts.to_dict(),
        "percent": (counts / counts.sum() * 100).round(2).to_dict(),
        "imbalance_ratio": float(counts.max() / max(counts.min(), 1)),
        "majority_class": counts.idxmax(),
        "minority_class": counts.idxmin(),
    }


def eda_plots(df: pd.DataFrame) -> None:
    out = config.EDA_DIR
    sns.set_theme(style="whitegrid")
    palette = sns.color_palette("Blues_r", len(config.CLASSES))

    counts = df["dx"].value_counts().reindex(config.CLASSES)
    fig, ax = plt.subplots(figsize=(9, 5))
    bars = ax.bar(counts.index, counts.values, color=palette)
    ax.bar_label(bars, fmt="%d")
    ax.set_title(f"HAM10000 class distribution (imbalance ratio {counts.max() / counts.min():.1f}:1)")
    ax.set_ylabel("images")
    fig.tight_layout()
    fig.savefig(out / "class_distribution.png", dpi=120)
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(9, 5))
    ax.bar(counts.index, counts.values, color=palette)
    ax.set_yscale("log")
    ax.set_title("Class distribution (log scale)")
    fig.tight_layout()
    fig.savefig(out / "class_distribution_log.png", dpi=120)
    plt.close(fig)

    for attr in ("sex", "age_group", "localization"):
        ct = pd.crosstab(df[attr], df["dx"]).reindex(columns=config.CLASSES)
        fig, ax = plt.subplots(figsize=(10, 5))
        (ct.div(ct.sum(axis=1), axis=0) * 100).plot(kind="bar", stacked=True, ax=ax, colormap="tab10")
        ax.set_ylabel("% of images")
        ax.set_title(f"Class mix by {attr} (bias analysis)")
        ax.legend(bbox_to_anchor=(1.01, 1), loc="upper left")
        fig.tight_layout()
        fig.savefig(out / f"bias_by_{attr}.png", dpi=120)
        plt.close(fig)

    fig, ax = plt.subplots(figsize=(9, 5))
    sns.boxplot(data=df, x="dx", y="age", order=config.CLASSES, ax=ax, color="#1A56B0")
    ax.set_title("Patient age per class")
    fig.tight_layout()
    fig.savefig(out / "age_per_class.png", dpi=120)
    plt.close(fig)


def make_splits(df: pd.DataFrame) -> pd.DataFrame:
    """70/15/15 stratified-group split (no lesion appears in two splits)."""
    df = df.copy()
    df["split"] = "train"
    sgkf = StratifiedGroupKFold(n_splits=20, shuffle=True, random_state=config.SEED)
    folds = np.zeros(len(df), dtype=int)
    for k, (_, idx) in enumerate(sgkf.split(df, df["label"], groups=df["lesion_id"])):
        folds[idx] = k
    df.loc[np.isin(folds, [0, 1, 2]), "split"] = "val"     # 3/20 = 15 %
    df.loc[np.isin(folds, [3, 4, 5]), "split"] = "test"    # 3/20 = 15 %
    for s in ("train", "val", "test"):
        df[df["split"] == s].to_csv(config.SPLIT_DIR / f"{s}.csv", index=False)
    df.to_csv(config.SPLIT_DIR / "all.csv", index=False)
    return df


def _load_resized(path: str, size: int) -> np.ndarray:
    with Image.open(path) as im:
        return np.asarray(im.convert("RGB").resize((size, size), Image.BICUBIC), dtype=np.uint8)


def build_cache(df: pd.DataFrame, size: int, name: str) -> Path:
    out = config.CACHE_DIR / f"{name}_{size}.npy"
    if out.exists():
        return out
    with ThreadPoolExecutor(8) as ex:
        arr = np.stack(list(ex.map(lambda p: _load_resized(p, size), df["image_path"])))
    np.save(out, arr)
    print(f"cache {out.name}: {arr.shape}")
    return out


def main() -> None:
    df = load_metadata()
    stats = class_stats(df)
    print(json.dumps(stats, indent=2))
    eda_plots(df)
    df = make_splits(df)

    summary = {"overall": stats}
    for s in ("train", "val", "test"):
        part = df[df["split"] == s]
        summary[s] = class_stats(part)
        summary[s]["lesions"] = int(part["lesion_id"].nunique())
    summary["sex"] = df["sex"].value_counts().to_dict()
    summary["age_group"] = df["age_group"].value_counts().to_dict()
    (config.RESULTS_DIR / "dataset_summary.json").write_text(json.dumps(summary, indent=2))

    for s in ("train", "val", "test"):
        build_cache(df[df["split"] == s], CACHE_SIZE, s)
    build_cache(df[df["split"] == "train"], config.DIFF_IMG_SIZE, "train")
    print("done — splits in", config.SPLIT_DIR, "plots in", config.EDA_DIR)


if __name__ == "__main__":
    main()
