"""More training photos for the 24-condition skin model from SCIN (Skin Condition Image Network, Google and
Stanford Medicine 2024; SCIN Data Use License): real phone photos, labelled by dermatologists.

It adds photos mainly for the conditions the model finds hardest (bacterial infections, herpes, scabies and
bites, psoriasis, contact dermatitis, lupus) and for common ones seen through phone cameras (eczema, hives,
fungal, acne, healthy skin). Only cases a dermatologist rated as good enough, with one label of weight >= 0.5,
mapped to the model's condition by the table below (labels that do not clearly belong to one condition are
left out). Cases are split 80 / 20 into training and test, by case (all photos of a person stay together).

    python ml/add_scin_photos.py            # downloads to data/scin_photos, features to data/screening_feats
Writes data/screening_feats/v2_scin_train.npz and v2_scin_test.npz (same features and views as
ml/improve_skin_head.py), and data/scin_photos/split.json.
"""
from __future__ import annotations

import ast
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import improve_skin_head as ih  # noqa: E402
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402

URL = "https://storage.googleapis.com/dx-scin-public-data/"
DIR = config.DATA_DIR / "scin_photos"
CACHE = config.DATA_DIR / "screening_feats"
HEALTHY_MAX = 300
# SCIN dermatologist label -> the model's condition (ml/skin_screening.py SKIN_CLASSES)
MAP = {
    "Impetigo": "Cellulitis, Impetigo and other Bacterial Infections",
    "Cellulitis": "Cellulitis, Impetigo and other Bacterial Infections",
    "Abscess": "Cellulitis, Impetigo and other Bacterial Infections",
    "Ecthyma": "Cellulitis, Impetigo and other Bacterial Infections",
    "Herpes Simplex": "Herpes, HPV and other STDs",
    "Insect Bite": "Scabies, Lyme Disease and other Infestations/Bites",
    "Scabies": "Scabies, Lyme Disease and other Infestations/Bites",
    "Cutaneous lupus": "Lupus and other Connective Tissue Diseases",
    "Psoriasis": "Psoriasis, Lichen Planus and related",
    "Lichen planus/lichenoid eruption": "Psoriasis, Lichen Planus and related",
    "Pityriasis rosea": "Psoriasis, Lichen Planus and related",
    "Allergic Contact Dermatitis": "Poison Ivy and other Contact Dermatitis",
    "Irritant Contact Dermatitis": "Poison Ivy and other Contact Dermatitis",
    "CD - Contact dermatitis": "Poison Ivy and other Contact Dermatitis",
    "Eczema": "Eczema",
    "Urticaria": "Urticaria (Hives)",
    "Tinea": "Tinea, Ringworm, Candidiasis (Fungal)",
    "Tinea Versicolor": "Tinea, Ringworm, Candidiasis (Fungal)",
    "Acne": "Acne and Rosacea",
    "Rosacea": "Acne and Rosacea",
    "Leukocytoclastic Vasculitis": "Vasculitis",
    "Drug Rash": "Exanthems and Drug Eruptions",
    "Viral Exanthem": "Exanthems and Drug Eruptions",
    "Molluscum Contagiosum": "Warts, Molluscum and other Viral Infections",
    "Verruca vulgaris": "Warts, Molluscum and other Viral Infections",
}


def cases() -> list[dict]:
    DIR.mkdir(parents=True, exist_ok=True)
    for name in ("scin_cases.csv", "scin_labels.csv"):
        if not (DIR / name).exists():
            urllib.request.urlretrieve(URL + "dataset/" + name, DIR / name)
    cs = pd.read_csv(DIR / "scin_cases.csv").set_index("case_id")
    lab = pd.read_csv(DIR / "scin_labels.csv").set_index("case_id")
    out, healthy = [], []
    for cid, r in lab.iterrows():
        if cid not in cs.index:
            continue
        imgs = [cs.loc[cid, f"image_{i}_path"] for i in (1, 2, 3)]
        imgs = [x for x in imgs if isinstance(x, str)]
        if not imgs:
            continue
        grade = str(r.dermatologist_gradable_for_skin_condition_1)
        if grade == "YES_IMAGE_QUALITY_SUFFICIENT_NO_DISCERNIBLE_PATHOLOGY":
            healthy.append({"case": str(cid), "images": imgs, "label": "Healthy skin", "scin": "<healthy>"})
            continue
        if not grade.endswith("QUALITY_SUFFICIENT"):
            continue
        w = ast.literal_eval(r.weighted_skin_condition_label) if isinstance(r.weighted_skin_condition_label, str) else {}
        if not w:
            continue
        top = max(w, key=w.get)
        if w[top] >= 0.5 and top in MAP:
            out.append({"case": str(cid), "images": imgs, "label": MAP[top], "scin": top})
    rng = np.random.default_rng(7)
    rng.shuffle(healthy)
    return out + healthy[:HEALTHY_MAX]


def fetch(path: str) -> Path | None:
    local = DIR / Path(path).name
    if not local.exists():
        try:
            urllib.request.urlretrieve(URL + path, local)
        except Exception:  # noqa: BLE001 - a missing photo is skipped
            return None
    return local


def main() -> None:
    import torch
    torch.set_num_threads(4)
    cs = cases()
    rng = np.random.default_rng(11)
    test = {c["case"] for c in cs if rng.random() < 0.2}
    with ThreadPoolExecutor(8) as ex:
        list(ex.map(fetch, [p for c in cs for p in c["images"]]))
    idx = {c: i for i, c in enumerate(ss.SKIN_CLASSES)}
    tr = [(DIR / Path(p).name, idx[c["label"]]) for c in cs if c["case"] not in test for p in c["images"]]
    te = [(DIR / Path(c["images"][0]).name, idx[c["label"]]) for c in cs if c["case"] in test]   # one photo per case
    tr = [(p, y) for p, y in tr if p.exists()]
    te = [(p, y) for p, y in te if p.exists()]
    (DIR / "split.json").write_text(json.dumps({"train_cases": len(cs) - len(test), "test_cases": len(test),
                                                "train_photos": len(tr), "test_photos": len(te),
                                                "labels": {c: sum(1 for x in cs if x["label"] == c) for c in ss.SKIN_CLASSES}}, indent=1))
    print(f"{len(cs)} cases: {len(tr)} training photos, {len(te)} test photos", flush=True)
    clip, dino = ss.ClipEncoder(), ih.load_dino_backbone()

    def stream(items):
        for p, y in items:
            try:
                yield Image.open(p).convert("RGB"), y
            except Exception:  # noqa: BLE001
                continue
    ih.extract("scin_train", stream(tr), len(tr), True, clip, dino, CACHE)
    ih.extract("scin_test", stream(te), len(te), False, clip, dino, CACHE)
    print("done", flush=True)


if __name__ == "__main__":
    main()
