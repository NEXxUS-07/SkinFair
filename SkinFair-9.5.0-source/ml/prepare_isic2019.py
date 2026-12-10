"""Training data for 9.7: ISIC 2019 (25,331 dermoscopic images: HAM10000 + BCN20000 + MSK) in the app's 7 classes.

The HAM10000 validation and test splits stay exactly as before (ml/notebooks/ham10000_holdout.csv), so results
compare directly with earlier versions. Every ISIC 2019 image of a lesion in those splits is left out of training
(same lesion_id), so no lesion is seen in both. AK -> akiec; SCC and UNK are left out (not one of the 7 classes).

    DATA_DIR=/path/to/data ISIC2019_DIR=/path/to/isic2019 python ml/prepare_isic2019.py
writes DATA_DIR/splits/{train,val,test}.csv and the uint8 caches the training scripts read.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from preprocessing import CACHE_SIZE, build_cache  # noqa: E402

MAP = {"MEL": "mel", "NV": "nv", "BCC": "bcc", "AK": "akiec", "BKL": "bkl", "DF": "df", "VASC": "vasc"}


def main() -> None:
    src = Path(os.environ["ISIC2019_DIR"])
    gt = pd.read_csv(src / "ISIC_2019_Training_GroundTruth.csv")
    meta = pd.read_csv(src / "ISIC_2019_Training_Metadata.csv")
    gt["dx"] = gt.drop(columns="image").idxmax(axis=1)
    df = gt[["image", "dx"]].merge(meta[["image", "lesion_id"]], on="image")
    df = df[df["dx"].isin(MAP)].copy()
    df["dx"] = df["dx"].map(MAP)
    df["label"] = df["dx"].map(config.CLASS_TO_IDX)
    df["image_id"] = df["image"]
    df["image_path"] = [str(src / "ISIC_2019_Training_Input" / f"{i}.jpg") for i in df["image"]]

    hold = pd.read_csv(Path(__file__).resolve().parent / "notebooks" / "ham10000_holdout.csv")
    held_lesions = set(hold["lesion_id"])
    held_images = set(hold["image_id"])
    train = df[~df["lesion_id"].isin(held_lesions) & ~df["image_id"].isin(held_images)]
    config.SPLIT_DIR.mkdir(parents=True, exist_ok=True)
    cols = ["image_id", "lesion_id", "dx", "label", "image_path"]
    train[cols].to_csv(config.SPLIT_DIR / "train.csv", index=False)
    for s in ("val", "test"):
        # labels from HAM10000 itself (ISIC 2019 relabels some HAM akiec as SCC); only the photo comes from ISIC 2019
        h = hold[hold["split"] == s][["image_id", "lesion_id", "dx"]].copy()
        h["label"] = h["dx"].map(config.CLASS_TO_IDX)
        h["image_path"] = [str(src / "ISIC_2019_Training_Input" / f"{i}.jpg") for i in h["image_id"]]
        assert all(Path(x).is_file() for x in h["image_path"]), f"{s}: holdout image missing from ISIC 2019"
        h[cols].to_csv(config.SPLIT_DIR / f"{s}.csv", index=False)
    print("train", len(train), train["dx"].value_counts().to_dict())
    for s in ("val", "test", "train"):
        build_cache(pd.read_csv(config.SPLIT_DIR / f"{s}.csv"), CACHE_SIZE, s)


if __name__ == "__main__":
    main()
