"""Build the offline picture gallery for the condition library (backend/gallery/).

Sources (both labelled by dermatologists; credited in the app):
* HAM10000 dermoscopy images (CC BY-NC 4.0, Tschandl et al. 2018) for the 7 lesion types the classifier knows.
  Only held-out test-split images are used.
* Fitzpatrick17k clinical photos (CC BY-NC-SA 3.0, Groh et al. 2021; images from DermaAmin / Atlas Dermatologico)
  for the photo-based conditions, picked across Fitzpatrick skin types I-VI where available.
* SCIN clinical photos (SCIN Data Use License, Google & Stanford Medicine 2024) for the conditions the other two
  lack (fungal, warts, herpes, nail, hair loss, healthy skin) and to fill thin ones; dermatologist-labelled.

    python ml/build_condition_gallery.py      # ~4 MB of 320 px JPEGs + manifest.json
"""
from __future__ import annotations

import hashlib
import io
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

import pandas as pd
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "backend" / "gallery"
FITZ = ROOT / "data" / "fitz"
PER = 6
# reviewed by eye and left out: genitals visible, or a rash in a "healthy skin" picture (source ids below)
EXCLUDE: set[str] = {"1e16476c62415d971d4a31ba005a3d13", "a9f9306716b14ee7756b8402c690dd69",
                     "dataset/images/-3846342853110898780.png"}
HAM_CREDIT = {"source": "HAM10000 (dermoscopy)", "license": "CC BY-NC 4.0", "credit": "Tschandl et al., Sci Data 2018"}
FITZ_CREDIT = {"source": "Fitzpatrick17k (clinical photo)", "license": "CC BY-NC-SA 3.0",
               "credit": "Groh et al. 2021; DermaAmin / Atlas Dermatologico"}
SCIN_CREDIT = {"source": "SCIN (Google, Stanford Medicine)", "license": "SCIN Data Use License",
               "credit": "Ward et al. 2024, Skin Condition Image Network"}
SCIN_URL = "https://storage.googleapis.com/dx-scin-public-data/"
RARE_SCIN = {"Traction alopecia", "Frontal fibrosing alopecia"}  # accepted as top label at any weight
# dermatologist top label (weight >= 0.5) -> library condition; "<healthy>" = rated "no discernible pathology"
SCIN_LABELS = {
    "fungal": ["Tinea", "Tinea Versicolor", "Candida intertrigo", "Onychomycosis"],
    "viral-warts": ["Verruca vulgaris", "Molluscum Contagiosum"],
    "herpes-std": ["Herpes Zoster", "Herpes Simplex"],
    "nail-disease": ["Onychomycosis", "Paronychia", "Onychodystrophy", "Pincer nail deformity"],
    "hair-loss": ["Traction alopecia", "Frontal fibrosing alopecia"],
    "healthy-skin": ["<healthy>"],
    "atopic-dermatitis": ["Eczema"],
    "eczema": ["Eczema"],
    "bacterial-infection": ["Impetigo", "Cellulitis"],
    "infestations-bites": ["Scabies", "Insect Bite"],
}

HAM = {"melanoma": "mel", "basal-cell-carcinoma": "bcc", "actinic-keratosis": "akiec", "benign-keratosis": "bkl",
       "dermatofibroma": "df", "melanocytic-nevus": "nv", "vascular-lesion": "vasc"}
FITZ_LABELS = {
    "melanoma": ["melanoma", "malignant melanoma", "superficial spreading melanoma ssm", "lentigo maligna"],
    "basal-cell-carcinoma": ["basal cell carcinoma", "solid cystic basal cell carcinoma", "basal cell carcinoma morpheiform"],
    "actinic-keratosis": ["actinic keratosis"],
    "benign-keratosis": ["seborrheic keratosis"],
    "dermatofibroma": ["dermatofibroma"],
    "melanocytic-nevus": ["nevocytic nevus", "congenital nevus", "halo nevus", "becker nevus"],
    "vascular-lesion": ["pyogenic granuloma", "granuloma pyogenic"],
    "acne-rosacea": ["acne", "acne vulgaris", "rosacea", "rhinophyma", "perioral dermatitis"],
    "bcc-malignant": ["squamous cell carcinoma", "basal cell carcinoma", "actinic keratosis", "kaposi sarcoma", "mycosis fungoides"],
    "atopic-dermatitis": ["eczema", "neurodermatitis", "lichen simplex"],
    "bullous-disease": ["epidermolysis bullosa", "acquired autoimmune bullous diseaseherpes gestationis", "hailey hailey disease"],
    "bacterial-infection": ["folliculitis", "paronychia", "hidradenitis"],
    "eczema": ["eczema", "dyshidrotic eczema", "seborrheic dermatitis"],
    "exanthems-drug": ["drug eruption", "fixed eruptions", "erythema multiforme", "stevens johnson syndrome", "pityriasis rosea"],
    "pigmentation": ["vitiligo", "drug induced pigmentary changes", "photodermatoses", "acanthosis nigricans"],
    "lupus": ["lupus erythematosus", "lupus subacute", "dermatomyositis", "scleroderma"],
    "moles-melanoma-photo": ["melanoma", "nevocytic nevus", "congenital nevus", "malignant melanoma"],
    "nail-disease": ["paronychia"],
    "contact-dermatitis": ["allergic contact dermatitis"],
    "psoriasis": ["psoriasis", "pustular psoriasis", "lichen planus", "pityriasis rubra pilaris"],
    "infestations-bites": ["scabies", "lyme disease", "tick bite", "tungiasis", "myiasis", "nematode infection"],
    "seb-keratoses-benign": ["seborrheic keratosis", "pilar cyst", "syringoma", "milia", "keloid", "pilomatricoma"],
    "systemic-disease": ["sarcoidosis", "xanthomas", "necrobiosis lipoidica", "porphyria", "calcinosis cutis"],
    "urticaria": ["urticaria", "urticaria pigmentosa"],
    "vascular-tumors": ["port wine stain", "lymphangioma", "kaposi sarcoma", "telangiectases"],
    "vasculitis": ["erythema elevatum diutinum", "livedo reticularis", "erythema nodosum", "behcets disease"],
}


def save(img: Image.Image, name: str) -> str:
    img = ImageOps.exif_transpose(img).convert("RGB")
    img = ImageOps.fit(img, (320, 320), Image.Resampling.LANCZOS)
    img.save(OUT / name, "JPEG", quality=80, optimize=True)
    return name


def masked(img: Image.Image) -> bool:
    """SCIN blacks out faces and private areas; skip pictures where more than 8% is a solid black mask."""
    small = img.convert("RGB").resize((64, 64))
    px = list(small.getdata())
    return sum(1 for r, g, b in px if r < 6 and g < 6 and b < 6) / len(px) > 0.08


def add_scin(manifest: dict, rng: random.Random) -> None:
    """Fill conditions that still have fewer than PER pictures with SCIN photos (downloaded once, cached)."""
    import ast
    import urllib.request
    cache = ROOT / "data" / "scin"
    cache.mkdir(parents=True, exist_ok=True)
    for name in ("scin_cases.csv", "scin_labels.csv"):
        if not (cache / name).exists():
            urllib.request.urlretrieve(SCIN_URL + "dataset/" + name, cache / name)
    cases = pd.read_csv(cache / "scin_cases.csv").set_index("case_id")
    labels = pd.read_csv(cache / "scin_labels.csv").set_index("case_id")
    by_label: dict[str, list] = defaultdict(list)
    for cid, r in labels.iterrows():
        img = cases.loc[cid, "image_1_path"] if cid in cases.index else None
        if not isinstance(img, str) or img in EXCLUDE:
            continue
        fst = str(r.get("dermatologist_fitzpatrick_skin_type_label_1") or "")
        t = int(fst[-1]) if fst[-1:].isdigit() else 0
        grade = str(r.dermatologist_gradable_for_skin_condition_1)
        if grade == "YES_IMAGE_QUALITY_SUFFICIENT_NO_DISCERNIBLE_PATHOLOGY":
            by_label["<healthy>"].append((img, t))
            continue
        if not grade.endswith("QUALITY_SUFFICIENT"):
            continue
        w = ast.literal_eval(r.weighted_skin_condition_label) if isinstance(r.weighted_skin_condition_label, str) else {}
        if not w:
            continue
        top = max(w, key=w.get)
        if w[top] >= 0.5 or top in RARE_SCIN:
            by_label[top].append((img, t))
    for slug, labs in SCIN_LABELS.items():
        want = PER - len(manifest[slug])
        if want <= 0:
            continue
        by_type = defaultdict(list)
        for lab in labs:
            for img, t in by_label.get(lab, []):
                by_type[t].append((img, t, lab))
        for v in by_type.values():
            rng.shuffle(v)
        picked = []
        while len(picked) < want and any(by_type.values()):
            for t in sorted(by_type):
                if not by_type[t] or len(picked) >= want:
                    continue
                img, tt, lab = by_type[t].pop()
                local = cache / Path(img).name
                if not local.exists():
                    urllib.request.urlretrieve(SCIN_URL + img, local)
                if not masked(Image.open(local)):
                    picked.append((img, tt, lab))
        for i, (img, t, lab) in enumerate(picked):
            local = cache / Path(img).name
            name = save(Image.open(local), f"{slug}-scin-{i}.jpg")
            what = "No visible skin condition" if lab == "<healthy>" else lab
            st = f"skin type {t}" if t else "skin type not recorded"
            manifest[slug].append({"file": name, "kind": "clinical photo", "caption": f"{what}, {st}", "src": img, **SCIN_CREDIT})


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob("*.jpg"):
        f.unlink()
    rng = random.Random(7)
    manifest: dict[str, list[dict]] = defaultdict(list)

    # HAM10000 (test split only)
    test = pd.read_csv(ROOT / "data" / "splits" / "test.csv")
    for slug, dx in HAM.items():
        rows = test[test.dx == dx]
        rows = rows[rows.image_path.map(lambda p: Path(p).exists())]
        rows = rows.drop_duplicates("lesion_id")
        for r in rows.sample(min(3, len(rows)), random_state=3).itertuples():
            name = save(Image.open(r.image_path), f"{slug}-ham-{r.image_id}.jpg")
            manifest[slug].append({"file": name, "kind": "dermoscopy", "caption": f"Dermoscopy, {r.localization}",
                                   **HAM_CREDIT})

    # Fitzpatrick17k (clinical photos), spread over skin types
    meta = pd.read_parquet(FITZ / "meta.parquet").set_index("md5hash")
    by_label: dict[str, list[tuple[bytes, int]]] = defaultdict(list)
    seen = set()
    for part in ("train.parquet", "val.parquet"):
        if not (FITZ / part).exists():
            continue
        for x in pd.read_parquet(FITZ / part, columns=["image"]).image:
            b = x["bytes"]
            h = hashlib.md5(b).hexdigest()
            if h in seen or h not in meta.index:
                continue
            seen.add(h)
            if h not in EXCLUDE:
                by_label[meta.loc[h].label].append((b, int(meta.loc[h].fitzpatrick_scale), h))
    for slug, labels in FITZ_LABELS.items():
        want = PER - len(manifest[slug])
        pool = [(b, t, lab, h) for lab in labels for b, t, h in by_label.get(lab, [])]
        rng.shuffle(pool)
        # round-robin over skin types so lighter and darker skin both appear
        by_type = defaultdict(list)
        for item in pool:
            by_type[item[1]].append(item)
        picked = []
        while len(picked) < want and any(by_type.values()):
            for t in sorted(by_type):
                if by_type[t] and len(picked) < want:
                    picked.append(by_type[t].pop())
        for i, (b, t, lab, h) in enumerate(picked):
            name = save(Image.open(io.BytesIO(b)), f"{slug}-fitz-{i}.jpg")
            st = f"skin type {t}" if t > 0 else "skin type not recorded"
            manifest[slug].append({"file": name, "kind": "clinical photo", "caption": f"{lab.capitalize()}, {st}",
                                   "src": h, **FITZ_CREDIT})

    add_scin(manifest, rng)
    # openly licensed Wikimedia Commons photos picked by hand (data/commons/manifest.json), e.g. hair loss
    commons = ROOT / "data" / "commons" / "manifest.json"
    if commons.exists():
        for it in json.loads(commons.read_text()):
            if len(manifest[it["slug"]]) >= PER:
                continue
            name = save(Image.open(commons.parent / it["src"]), it["src"])
            manifest[it["slug"]].append({"file": name, "kind": "clinical photo", "caption": it["caption"],
                                         "source": "Wikimedia Commons", "license": it["license"], "credit": it["credit"],
                                         "page": it["page"]})
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1))
    total = sum(len(v) for v in manifest.values())
    size = sum(f.stat().st_size for f in OUT.glob("*.jpg"))
    print(f"{total} images for {len(manifest)} conditions, {size / 1e6:.1f} MB")
    missing = [s for s in list(HAM) + list(FITZ_LABELS) if not manifest.get(s)]
    print("no offline images:", missing or "none", file=sys.stderr)


if __name__ == "__main__":
    main()
