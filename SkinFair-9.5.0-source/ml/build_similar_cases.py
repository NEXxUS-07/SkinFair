"""Reference pictures for "Similar cases": the photos closest to the user's photo, with their dermatologist label.

Pool (all labelled by dermatologists, licences in backend/similar/CREDITS.md):
* everyday skin photos: SCIN close-up phone photos (SCIN Data Use License; Google and Stanford Medicine 2024),
  up to PER_CLASS per condition, leaving out cases photographed at the genitals, groin, buttocks or front of the
  torso, and pictures with large blacked-out parts; plus the clinical photos of the condition library
  (backend/gallery: Fitzpatrick17k, SCIN, Wikimedia Commons);
* dermoscopy (lesions): HAM10000 held-out test-split images (CC BY-NC 4.0), PER_CLASS per type.
Each picture is described by the same CLIP ViT-B/32 embedding the app computes for every photo, so finding the
closest pictures costs one matrix product.

    python ml/build_similar_cases.py
Writes backend/similar/*.jpg (220 px), backend/similar/index.npz (embeddings) and backend/similar/index.json.
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402
from add_scin_photos import DIR as SCIN_DIR, MAP as SCIN_MAP, cases as scin_cases  # noqa: E402
from build_condition_gallery import masked  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "backend" / "similar"
GALLERY = ROOT / "backend" / "gallery"
PER_CLASS = 40
HAM_NAME = {"akiec": "Actinic keratosis", "bcc": "Basal cell carcinoma", "bkl": "Benign keratosis",
            "df": "Dermatofibroma", "mel": "Melanoma", "nv": "Melanocytic nevus (mole)", "vasc": "Vascular lesion"}
SCIN_CREDIT = "SCIN (Google, Stanford Medicine), SCIN Data Use License"
HAM_CREDIT = "HAM10000, Tschandl et al. 2018, CC BY-NC 4.0"
PRIVATE = ("body_parts_genitalia_or_groin", "body_parts_buttocks", "body_parts_torso_front")


def thumb(img: Image.Image, name: str) -> str:
    im = ImageOps.exif_transpose(img).convert("RGB")
    im.thumbnail((220, 220))
    im.save(OUT / name, quality=80, optimize=True)
    return name


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.jpg"):
        old.unlink()
    enc = ss.ClipEncoder()
    items, embs = [], []

    def add(img: Image.Image, meta: dict) -> None:
        e = enc.encode(enc.prep(img.convert("RGB"))[None])[0]
        embs.append(e / (np.linalg.norm(e) + 1e-8))
        items.append(meta)

    # 1. SCIN close-ups
    cs = pd.read_csv(SCIN_DIR / "scin_cases.csv")
    cs.index = cs.case_id.astype(str)
    per = defaultdict(int)
    for c in scin_cases():
        lab = c["label"]
        if per[lab] >= PER_CLASS:
            continue
        r = cs.loc[str(c["case"])]
        if any(str(r.get(k, "")).upper() == "YES" for k in PRIVATE):
            continue
        shots = [(r.get(f"image_{i}_path"), str(r.get(f"image_{i}_shot_type", ""))) for i in (1, 2, 3)]
        shots = [s for s in shots if isinstance(s[0], str)]
        shots.sort(key=lambda s: 0 if "CLOSE" in s[1].upper() else 1)
        local = SCIN_DIR / Path(shots[0][0]).name if shots else None
        if not local or not local.exists():
            continue
        try:
            img = Image.open(local)
            if masked(img):
                continue
        except Exception:  # noqa: BLE001
            continue
        name = thumb(img, f"scin-{len(items)}.jpg")
        add(img, {"file": name, "kind": "clinical", "label": lab,
                  "caption": "No visible skin condition" if c["scin"] == "<healthy>" else c["scin"], "credit": SCIN_CREDIT})
        per[lab] += 1

    # 2. the condition library's clinical photos (its slug -> the model's condition)
    sys.path.insert(0, str(ROOT / "backend"))
    from services.conditions_kb import CONDITIONS
    key = {c["slug"]: c.get("model_key") for c in CONDITIONS}
    manifest = json.loads((GALLERY / "manifest.json").read_text())
    for slug, pics in manifest.items():
        lab = key.get(slug)
        if lab not in ss.SKIN_CLASSES:
            continue
        for p in pics:
            if p.get("kind") == "dermoscopy" or not (GALLERY / p["file"]).exists():
                continue
            img = Image.open(GALLERY / p["file"])
            name = thumb(img, f"lib-{len(items)}.jpg")
            add(img, {"file": name, "kind": "clinical", "label": lab, "caption": p.get("caption") or lab,
                      "credit": f"{p.get('source', '')}, {p.get('license', '')}".strip(", ")})

    # 3. HAM10000 dermoscopy, held-out test split only
    df = pd.read_csv(config.DATA_DIR / "splits" / "test.csv")
    for dx, g in df.groupby("dx"):
        for _, r in g.sample(min(PER_CLASS, len(g)), random_state=3).iterrows():
            path = Path(r.image_path)
            if not path.exists():
                path = config.DATA_DIR / "images" / f"{r.image_id}.jpg"
            if not path.exists():
                continue
            img = Image.open(path)
            name = thumb(img, f"ham-{r.image_id}.jpg")
            where = str(r.localization) if isinstance(r.localization, str) and r.localization != "unknown" else ""
            add(img, {"file": name, "kind": "dermoscopy", "label": dx,
                      "caption": f"{HAM_NAME[dx]}{', ' + where if where else ''} ({r.dx_type})", "credit": HAM_CREDIT})

    np.savez_compressed(OUT / "index.npz", emb=np.stack(embs).astype(np.float16))
    (OUT / "index.json").write_text(json.dumps(items))
    (OUT / "CREDITS.md").write_text(
        "# Similar-case pictures\n\nShown as the closest labelled examples to a user's photo (decision support only).\n\n"
        "| Source | Licence |\n|---|---|\n"
        "| SCIN (Skin Condition Image Network), Ward et al., JAMA Netw Open 2024; Google and Stanford Medicine | "
        "SCIN Data Use License; re-identifying people shown is prohibited |\n"
        "| HAM10000 dermoscopy (held-out test split), Tschandl et al., Sci Data 2018 | CC BY-NC 4.0 |\n"
        "| Condition library pictures (see ../gallery/CREDITS.md) | per picture |\n\n"
        "Rebuild with `python ml/build_similar_cases.py`. Cases photographed at the genitals, groin, buttocks or front\n"
        "of the torso, and pictures with large blacked-out parts, are left out.\n")
    kinds = defaultdict(int)
    for it in items:
        kinds[it["kind"]] += 1
    print(f"{len(items)} pictures: {dict(kinds)}", flush=True)


if __name__ == "__main__":
    main()
