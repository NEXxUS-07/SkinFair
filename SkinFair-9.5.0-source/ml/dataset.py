"""PyTorch datasets for HAM10000 (real + synthetic images).

``HAMDataset`` returns ``(image_tensor, label, lesion_id, sensitive_attr)``.
HAM10000 has no skin-tone annotation, so the sensitive attribute used for
fairness analysis is the patient's sex (``age_group`` is also available).
Minority classes get a stronger albumentations pipeline.
"""
from __future__ import annotations

import sys
from pathlib import Path

import albumentations as A
import numpy as np
import pandas as pd
import torch
from albumentations.pytorch import ToTensorV2
from PIL import Image
from torch.utils.data import Dataset

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

MINORITY = {"akiec", "bcc", "df", "vasc", "mel"}


def train_transform(size: int = config.IMG_SIZE, strong: bool = False, mixed_quality: bool = False) -> A.Compose:
    t = [
        A.RandomResizedCrop(size=(size, size), scale=(0.6 if strong else 0.75, 1.0), ratio=(0.85, 1.18)),
        A.HorizontalFlip(),
        A.VerticalFlip(),
        A.RandomRotate90(),
        A.Affine(rotate=(-30, 30), scale=(0.9, 1.1), p=0.5),
        A.ColorJitter(0.2, 0.2, 0.15, 0.03, p=0.7 if strong else 0.5),
    ]
    if mixed_quality:
        # synthetic images are generated at low resolution; degrading a share of
        # *all* images stops the classifier from using sharpness as a class cue
        t += [A.Downscale(scale_range=(0.25, 0.5), p=0.25)]
    if strong:
        t += [A.GaussNoise(p=0.2), A.CoarseDropout(num_holes_range=(1, 4), hole_height_range=(8, 24),
                                                  hole_width_range=(8, 24), p=0.3)]
    t += [A.Normalize(config.IMAGENET_MEAN, config.IMAGENET_STD), ToTensorV2()]
    return A.Compose(t)


def eval_transform(size: int = config.IMG_SIZE) -> A.Compose:
    return A.Compose([A.Resize(size, size), A.Normalize(config.IMAGENET_MEAN, config.IMAGENET_STD), ToTensorV2()])


class HAMDataset(Dataset):
    """HAM10000 dataset.

    Args:
        csv: split CSV (``image_path,label,dx,lesion_id,sex,...``) or DataFrame.
        cache: optional uint8 array ``(N,H,W,3)`` aligned with the csv rows of
            real images. Rows with ``source == 'synthetic'`` are always read from disk.
        train: use augmentation (strong for minority classes).
    """

    def __init__(self, csv, cache: np.ndarray | None = None, train: bool = False,
                 size: int = config.IMG_SIZE, sensitive: str = "sex", mixed_quality: bool = False):
        self.df = (pd.read_csv(csv) if not isinstance(csv, pd.DataFrame) else csv).reset_index(drop=True)
        if "source" not in self.df:
            self.df["source"] = "real"
        for col in ("lesion_id", sensitive):
            if col not in self.df:
                self.df[col] = "unknown"
        self.cache = cache
        self.cache_idx = self.df.get("cache_idx")
        self.train = train
        self.size = size
        self.sensitive = sensitive
        self.t_weak = train_transform(size, mixed_quality=mixed_quality) if train else eval_transform(size)
        self.t_strong = train_transform(size, True, mixed_quality) if train else self.t_weak

    def __len__(self) -> int:
        return len(self.df)

    def _image(self, i: int) -> np.ndarray:
        row = self.df.iloc[i]
        if self.cache is not None and row["source"] == "real":
            j = int(self.cache_idx[i]) if self.cache_idx is not None else i
            return self.cache[j]
        with Image.open(row["image_path"]) as im:
            c = config.cache_size(self.size)
            return np.asarray(im.convert("RGB").resize((c, c), Image.BICUBIC))

    def __getitem__(self, i: int):
        row = self.df.iloc[i]
        tf = self.t_strong if row["dx"] in MINORITY else self.t_weak
        x = tf(image=self._image(i))["image"]
        return x, int(row["label"]), str(row["lesion_id"]), str(row[self.sensitive])

    def class_counts(self) -> np.ndarray:
        return np.bincount(self.df["label"], minlength=len(config.CLASSES))


class DiffusionDataset(Dataset):
    """Low-resolution images in [-1, 1] + class labels for DDPM training."""

    def __init__(self, cache: np.ndarray, labels: np.ndarray):
        self.x = torch.from_numpy(cache).permute(0, 3, 1, 2)  # uint8 NCHW
        self.y = torch.as_tensor(labels, dtype=torch.long)

    def __len__(self) -> int:
        return len(self.y)

    def __getitem__(self, i: int):
        x = self.x[i].float() / 127.5 - 1.0
        if torch.rand(1) < 0.5:
            x = x.flip(-1)
        if torch.rand(1) < 0.5:
            x = x.flip(-2)
        return x, self.y[i]
