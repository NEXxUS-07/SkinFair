"""Download / unpack HAM10000 into ``data/images`` + ``data/HAM10000_metadata.csv``.

Two sources are supported:

1. The original Kaggle / Harvard Dataverse release (folders
   ``HAM10000_images_part_1``, ``HAM10000_images_part_2`` and
   ``HAM10000_metadata.csv``)::

       python ml/extract_ham10000.py --kaggle-dir /path/to/skin-cancer-mnist-ham10000

2. The Hugging Face parquet mirror ``marmal88/skin_cancer`` (no login needed)::

       python ml/extract_ham10000.py --download          # fetches ~3.7 GB
       python ml/extract_ham10000.py --parquet-dir raw/   # already downloaded
"""
from __future__ import annotations

import argparse
import shutil
import sys
import urllib.request
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

HF_REPO = "marmal88/skin_cancer"
HF_API = f"https://huggingface.co/api/datasets/{HF_REPO}/tree/main/data"
HF_FILE = f"https://huggingface.co/datasets/{HF_REPO}/resolve/main/data/{{}}"
META_COLS = ["lesion_id", "image_id", "dx", "dx_type", "age", "sex", "localization"]


def download_parquets(dest: Path) -> None:
    import json

    dest.mkdir(parents=True, exist_ok=True)
    files = json.load(urllib.request.urlopen(HF_API))
    for f in files:
        name = Path(f["path"]).name
        out = dest / name
        if out.exists() and out.stat().st_size == f["size"]:
            continue
        print(f"downloading {name} ({f['size'] / 1e6:.0f} MB)")
        with urllib.request.urlopen(HF_FILE.format(name)) as r, open(out, "wb") as w:
            shutil.copyfileobj(r, w)


def from_parquet(parquet_dir: Path) -> None:
    import pyarrow.parquet as pq

    config.IMAGE_DIR.mkdir(parents=True, exist_ok=True)
    rows = []
    for p in sorted(parquet_dir.glob("*.parquet")):
        pf = pq.ParquetFile(p)
        for batch in pf.iter_batches(batch_size=256):
            for rec in batch.to_pylist():
                img = rec["image"]
                out = config.IMAGE_DIR / f"{rec['image_id']}.jpg"
                if not out.exists():
                    out.write_bytes(img["bytes"])
                rows.append({k: rec.get(k) for k in META_COLS})
        print(f"{p.name}: {len(rows)} images so far")
    meta = pd.DataFrame(rows).drop_duplicates("image_id")
    # the HF mirror spells a couple of values differently from the original csv
    meta["dx"] = meta["dx"].replace(
        {
            "melanocytic_Nevi": "nv", "melanoma": "mel", "benign_keratosis-like_lesions": "bkl",
            "basal_cell_carcinoma": "bcc", "actinic_keratoses": "akiec",
            "vascular_lesions": "vasc", "dermatofibroma": "df",
        }
    )
    meta.to_csv(config.METADATA_CSV, index=False)
    print(f"wrote {len(meta)} rows -> {config.METADATA_CSV}")
    print(meta["dx"].value_counts())


def from_kaggle(kaggle_dir: Path) -> None:
    config.IMAGE_DIR.mkdir(parents=True, exist_ok=True)
    n = 0
    for jpg in kaggle_dir.rglob("ISIC_*.jpg"):
        out = config.IMAGE_DIR / jpg.name
        if not out.exists():
            shutil.copy(jpg, out)
        n += 1
    shutil.copy(next(kaggle_dir.rglob("HAM10000_metadata.csv")), config.METADATA_CSV)
    print(f"copied {n} images")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--kaggle-dir", type=Path)
    ap.add_argument("--parquet-dir", type=Path, default=config.DATA_DIR / "raw")
    ap.add_argument("--download", action="store_true")
    a = ap.parse_args()
    if a.kaggle_dir:
        from_kaggle(a.kaggle_dir)
    else:
        if a.download:
            download_parquets(a.parquet_dir)
        from_parquet(a.parquet_dir)
