"""Central configuration for the ML pipeline.

All paths are relative to the project root so the pipeline runs the same way
locally, on Colab/Kaggle, or inside Docker. Override any value with an
environment variable of the same name (e.g. ``IMG_SIZE=300``).
"""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _env(name: str, default):
    val = os.getenv(name)
    if val is None:
        return default
    return type(default)(val)


# ---------------------------------------------------------------- paths
DATA_DIR = Path(os.getenv("DATA_DIR", ROOT / "data"))
IMAGE_DIR = DATA_DIR / "images"                     # HAM10000 jpgs (ISIC_xxxxxxx.jpg)
METADATA_CSV = DATA_DIR / "HAM10000_metadata.csv"
SPLIT_DIR = DATA_DIR / "splits"
SYNTHETIC_DIR = DATA_DIR / "synthetic"              # generated/<class>/*.png
CACHE_DIR = DATA_DIR / "cache"                      # resized uint8 numpy caches

MODELS_DIR = Path(os.getenv("MODELS_DIR", ROOT / "models"))
RESULTS_DIR = Path(os.getenv("RESULTS_DIR", ROOT / "results"))
EDA_DIR = RESULTS_DIR / "eda_plots"

# ---------------------------------------------------------------- dataset
CLASSES = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]
CLASS_TO_IDX = {c: i for i, c in enumerate(CLASSES)}
CLASS_NAMES = {
    "akiec": "Actinic keratoses / Bowen's disease",
    "bcc": "Basal cell carcinoma",
    "bkl": "Benign keratosis-like lesions",
    "df": "Dermatofibroma",
    "mel": "Melanoma",
    "nv": "Melanocytic nevi",
    "vasc": "Vascular lesions",
}
IMAGENET_MEAN = (0.485, 0.456, 0.406)
IMAGENET_STD = (0.229, 0.224, 0.225)
SEED = _env("SEED", 42)

# ---------------------------------------------------------------- classifier
# The paper setup is EfficientNet-B3 @ 300px on a GPU.  On CPU-only machines
# use efficientnet_b0 @ 224 (≈5x faster) — the code path is identical.
BACKBONE = os.getenv("BACKBONE", "efficientnet_b0.ra_in1k")
IMG_SIZE = _env("IMG_SIZE", 224)


def cache_size(img_size: int = IMG_SIZE) -> int:
    """Resolution images are stored at before the random/centre resize to img_size."""
    return max(256, img_size + 32)


CACHE_SIZE = cache_size()
BATCH_SIZE = _env("BATCH_SIZE", 32)
EPOCHS = _env("EPOCHS", 50)
PATIENCE = _env("PATIENCE", 10)
LR = _env("LR", 3e-4)
WEIGHT_DECAY = _env("WEIGHT_DECAY", 1e-4)
NUM_WORKERS = _env("NUM_WORKERS", 4)

# ---------------------------------------------------------------- diffusion
DIFF_IMG_SIZE = _env("DIFF_IMG_SIZE", 64)         # 224 on GPU, 64 on CPU
DIFF_TIMESTEPS = _env("DIFF_TIMESTEPS", 1000)
DIFF_BATCH_SIZE = _env("DIFF_BATCH_SIZE", 16)
DIFF_LR = _env("DIFF_LR", 2e-4)
DIFF_EPOCHS = _env("DIFF_EPOCHS", 100)
DIFF_CKPT_EVERY = _env("DIFF_CKPT_EVERY", 10)
DIFF_SAMPLE_STEPS = _env("DIFF_SAMPLE_STEPS", 50)  # DDIM steps at inference

for _d in (DATA_DIR, SPLIT_DIR, SYNTHETIC_DIR, CACHE_DIR, MODELS_DIR, RESULTS_DIR, EDA_DIR):
    _d.mkdir(parents=True, exist_ok=True)
