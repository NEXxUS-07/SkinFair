"""Version 8 data: PAD-UFES-20 (smartphone lesion photos), Fitzpatrick17k (clinical photos with skin types), ISIC 2019
(dermoscopy, without the HAM10000 images the app is tested on) and a varied "not skin" set (everyday scenes, food,
documents, website screenshots, textures, pets). Computes one CLIP ViT-B/32 embedding per photo (the same encoder the
app uses) for the image-type check and the CLIP lesion head.

    python ml/prepare_v8_data.py --root /path/to/downloads
Writes data/v8/<name>.npz (emb float16, y, split, key) and data/v8/manifest.json.

Splits: PAD-UFES-20 by patient (20 % of patients test); Fitzpatrick17k uses its own leak-free train/val/test split
(images it marks "excluded" are left out); ISIC 2019 images that are HAM10000 photos (found by picture fingerprint)
are removed, the rest is 85/15 train/test; "not skin" 70/30 per source.
"""
from __future__ import annotations

import argparse
import glob
import io
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402

OUT = config.DATA_DIR / "v8"
IDX = {c: i for i, c in enumerate(ss.SKIN_CLASSES)}
# Fitzpatrick17k diagnosis -> the app's 24 groups (only labels that clearly belong to one group)
FITZ = {
    "Acne and Rosacea": ["acne vulgaris", "acne", "rosacea", "rhinophyma", "perioral dermatitis"],
    "Actinic Keratosis, BCC and other Malignant Lesions": ["squamous cell carcinoma", "basal cell carcinoma", "actinic keratosis",
                                                           "solid cystic basal cell carcinoma", "basal cell carcinoma morpheiform"],
    "Bullous Disease": ["epidermolysis bullosa", "acquired autoimmune bullous diseaseherpes gestationis"],
    "Eczema": ["eczema", "dyshidrotic eczema", "lichen simplex"],
    "Exanthems and Drug Eruptions": ["drug eruption", "fixed eruptions", "stevens johnson syndrome"],
    "Light Diseases and Disorders of Pigmentation": ["vitiligo", "photodermatoses", "sun damaged skin", "drug induced pigmentary changes"],
    "Lupus and other Connective Tissue Diseases": ["lupus erythematosus", "lupus subacute", "scleroderma", "dermatomyositis"],
    "Melanoma, Nevi and Moles": ["melanoma", "superficial spreading melanoma ssm", "malignant melanoma", "lentigo maligna",
                                 "nevocytic nevus", "congenital nevus", "halo nevus"],
    "Nail Fungus and other Nail Disease": ["paronychia"],
    "Poison Ivy and other Contact Dermatitis": ["allergic contact dermatitis"],
    "Psoriasis, Lichen Planus and related": ["psoriasis", "pustular psoriasis", "lichen planus", "pityriasis rosea", "pityriasis rubra pilaris"],
    "Scabies, Lyme Disease and other Infestations/Bites": ["scabies", "lyme disease", "tick bite", "tungiasis", "myiasis", "nematode infection"],
    "Seborrheic Keratoses and other Benign Tumors": ["seborrheic keratosis", "dermatofibroma", "pilar cyst", "syringoma"],
    "Systemic Disease": ["sarcoidosis", "necrobiosis lipoidica", "xanthomas"],
    "Urticaria (Hives)": ["urticaria"],
    "Vascular Tumors": ["pyogenic granuloma", "granuloma pyogenic", "port wine stain", "lymphangioma", "kaposi sarcoma"],
    "Vasculitis": ["erythema elevatum diutinum"],
}
FITZ_MAP = {lab: grp for grp, labs in FITZ.items() for lab in labs}
# PAD-UFES-20 diagnosis -> the app's 24 groups (skin photos) and HAM10000 codes (lesion types)
PAD = {"ACK": ("Actinic Keratosis, BCC and other Malignant Lesions", "akiec"), "BCC": ("Actinic Keratosis, BCC and other Malignant Lesions", "bcc"),
       "SCC": ("Actinic Keratosis, BCC and other Malignant Lesions", "akiec"), "MEL": ("Melanoma, Nevi and Moles", "mel"),
       "NEV": ("Melanoma, Nevi and Moles", "nv"), "SEK": ("Seborrheic Keratoses and other Benign Tumors", "bkl")}
# ISIC 2019 label -> HAM10000 code (SCC goes with akiec, as in HAM10000's "akiec": AK and Bowen's disease)
ISIC = {0: "mel", 1: "nv", 2: "bcc", 3: "akiec", 4: "bkl", 5: "df", 6: "vasc", 7: "akiec"}


def dhash(img: Image.Image, n: int = 8) -> int:
    g = np.asarray(img.convert("L").resize((n + 1, n), Image.BILINEAR), np.int16)
    bits = (g[:, 1:] > g[:, :-1]).flatten()
    return int("".join("1" if b else "0" for b in bits), 2)


def embed(enc, items, name):
    """items: iterable of (key, PIL image, y, split). Saves data/v8/<name>.npz."""
    f = OUT / f"{name}.npz"
    if f.exists():
        return
    E, Y, S, K, buf = [], [], [], [], []

    def flush():
        x = np.stack([enc.prep(im) for _, im, _, _ in buf])
        e = enc.encode(x)
        E.append((e / np.linalg.norm(e, axis=1, keepdims=True)).astype(np.float16))
        for k, _, y, s in buf:
            K.append(k); Y.append(y); S.append(s)
        buf.clear()
    for n, it in enumerate(items):
        try:
            buf.append((it[0], it[1].convert("RGB"), it[2], it[3]))
        except Exception:  # noqa: BLE001 - an unreadable image is skipped
            continue
        if len(buf) == 32:
            flush()
        if n and n % 2000 == 0:
            print(f"  {name}: {n}", flush=True)
    if buf:
        flush()
    np.savez(f, emb=np.concatenate(E), y=np.array(Y, dtype=object), split=np.array(S), key=np.array(K))
    print(f"{name}: {len(K)} photos", flush=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", type=Path, required=True)
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    enc = ss.ClipEncoder()
    rng = np.random.default_rng(8)

    # not skin: everyday scenes, food, documents, screenshots, textures, pets (70 / 30 per source)
    def neg():
        for src in sorted((a.root / "neg").iterdir()):
            fs = sorted(src.glob("*.jpg"))
            for i, p in enumerate(fs):
                yield f"{src.name}/{p.name}", Image.open(p), src.name, "test" if i % 10 >= 7 else "train"
    embed(enc, neg(), "not_skin")

    # PAD-UFES-20: smartphone photos of lesions, split by patient
    meta = pd.read_csv(a.root / "pad" / "metadata.csv")
    pats = meta.patient_id.unique()
    test_pats = set(rng.choice(pats, int(len(pats) * 0.2), replace=False))
    paths = {Path(p).name: p for p in glob.glob(str(a.root / "pad" / "all_images" / "*" / "*.png"))}

    def pad():
        for r in meta.itertuples():
            p = paths.get(r.img_id)
            if p and r.diagnostic in PAD:
                yield r.img_id, Image.open(p), r.diagnostic, "test" if r.patient_id in test_pats else "train"
    embed(enc, pad(), "pad")

    # Fitzpatrick17k: mapped diagnoses, the dataset's own leak-free split
    def fitz():
        import pyarrow.parquet as pq
        for f in sorted(glob.glob(str(a.root / "fitz" / "data" / "*.parquet"))):
            pf = pq.ParquetFile(f)
            for batch in pf.iter_batches(batch_size=64, columns=["image", "label", "split", "md5hash", "fitzpatrick_scale"]):
                for row in batch.to_pylist():
                    grp = FITZ_MAP.get(row["label"])
                    if grp is None or row["split"] not in ("train", "val", "test"):
                        continue
                    sp = "test" if row["split"] == "test" else "train"
                    yield f"{row['md5hash']}|{row['fitzpatrick_scale']}|{row['label']}", Image.open(io.BytesIO(row["image"]["bytes"])), grp, sp
    embed(enc, fitz(), "fitz")

    # HAM10000 (the app's own lesion data): fingerprints, to remove these photos from ISIC 2019
    ham = pd.read_csv(config.SPLIT_DIR / "all.csv")
    hf = OUT / "ham_dhash.npy"
    if not hf.exists():
        hs = []
        for p in ham.image_path:
            try:
                hs.append(dhash(Image.open(p).resize((224, 224))))
            except Exception:  # noqa: BLE001
                pass
        np.save(hf, np.array(hs, dtype=np.uint64))
    ham_arr = np.load(hf).astype(np.uint64)

    def is_ham(h: int) -> bool:   # same picture, allowing small resizing differences (<= 6 of 64 bits)
        x = (ham_arr ^ np.uint64(h)).view(np.uint8).reshape(-1, 8)
        return bool((np.unpackbits(x, axis=1).sum(1) <= 6).any())

    def isic():
        z = zipfile.ZipFile(a.root / "isic19" / "data.zip")
        meta = [json.loads(line) for line in z.read("data/metadata.jsonl").decode().splitlines()]
        dropped = 0
        for m in meta:
            lab = int(m["label"])
            if lab not in ISIC:
                continue
            im = Image.open(io.BytesIO(z.read("data/" + m["file_name"])))
            im.load()
            h = dhash(im)
            if is_ham(h):
                dropped += 1
                continue
            yield m["file_name"], im, ISIC[lab], "test" if rng.random() < 0.15 else "train"
        print(f"  ISIC 2019: {dropped} HAM10000 photos left out", flush=True)
    embed(enc, isic(), "isic19")

    # HAM10000 itself, with the app's split (for the image-type check and the CLIP lesion head)
    def hamit():
        for r in ham.itertuples():
            yield r.image_id, Image.open(r.image_path), r.dx, r.split
    embed(enc, hamit(), "ham")
    (OUT / "manifest.json").write_text(json.dumps({n: int(len(np.load(OUT / f"{n}.npz", allow_pickle=True)["key"]))
                                                   for n in ("not_skin", "pad", "fitz", "isic19", "ham")}, indent=1))


if __name__ == "__main__":
    main()
