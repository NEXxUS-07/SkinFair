"""PAD-UFES-20 (smartphone photos of lesions) and Fitzpatrick17k (clinical photos, mapped diagnoses) for the
24-condition skin model: CLIP + DINOv2 features with the same views as ml/improve_skin_head.py (4 per training photo,
2 per test photo), with the splits of ml/prepare_v8_data.py (PAD-UFES-20 by patient; Fitzpatrick17k's own split).

    python ml/add_v8_skin_photos.py --root /path/to/downloads
Writes data/screening_feats/v2_{pad,fitz}_{train,test}.npz.
"""
from __future__ import annotations

import argparse
import glob
import io
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import improve_skin_head as ih  # noqa: E402
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402
from prepare_v8_data import FITZ_MAP, PAD  # noqa: E402

CACHE = config.DATA_DIR / "screening_feats"
IDX = {c: i for i, c in enumerate(ss.SKIN_CLASSES)}


def main() -> None:
    import torch
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", type=Path, required=True)
    a = ap.parse_args()
    torch.set_num_threads(4)
    clip, dino = ss.ClipEncoder(), ih.load_dino_backbone()
    # PAD-UFES-20, split by patient exactly as in prepare_v8_data.py
    meta = pd.read_csv(a.root / "pad" / "metadata.csv")
    rng = np.random.default_rng(8)
    pats = meta.patient_id.unique()
    test_pats = set(rng.choice(pats, int(len(pats) * 0.2), replace=False))
    paths = {Path(p).name: p for p in glob.glob(str(a.root / "pad" / "all_images" / "*" / "*.png"))}

    def pad(test):
        for r in meta.itertuples():
            p = paths.get(r.img_id)
            if p and r.diagnostic in PAD and ((r.patient_id in test_pats) == test):
                yield Image.open(p).convert("RGB"), IDX[PAD[r.diagnostic][0]]
    ih.extract("pad_train", pad(False), 1850, True, clip, dino, CACHE)
    ih.extract("pad_test", pad(True), 450, False, clip, dino, CACHE)

    def fitz(test):
        import pyarrow.parquet as pq
        for f in sorted(glob.glob(str(a.root / "fitz" / "data" / "*.parquet"))):
            for batch in pq.ParquetFile(f).iter_batches(batch_size=64, columns=["image", "label", "split"]):
                for row in batch.to_pylist():
                    grp = FITZ_MAP.get(row["label"])
                    if grp is None or row["split"] not in ("train", "val", "test") or ((row["split"] == "test") != test):
                        continue
                    yield Image.open(io.BytesIO(row["image"]["bytes"])).convert("RGB"), IDX[grp]
    ih.extract("fitz_train", fitz(False), 1800, False, clip, dino, CACHE, limit=1800)   # 2 views (original, mirrored): faster
    ih.extract("fitz_test", fitz(True), 600, False, clip, dino, CACHE, limit=600)
    print("done", flush=True)


if __name__ == "__main__":
    main()
