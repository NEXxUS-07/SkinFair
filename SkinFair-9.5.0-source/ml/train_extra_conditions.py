"""9.8: hair & scalp and wound & burn checks.

Both use the skin screener's frozen CLIP ViT-B/32 + DINOv2 features (4 training views, 2 test views per photo) and
an ensemble of 3 small heads (improve_skin_head.Head), like the skin-condition model.

* scalp: DermNet photos picked by their original file names (alopecia areata, pattern/traction/pulling hair loss,
  scalp psoriasis, seborrhoeic dermatitis/dandruff, tinea capitis, folliculitis and scarring scalp conditions).
* wound: "Clinical Wound Image & Description Dataset" (Hugging Face rupeshsah/wound, Apache-2.0): 10 wound types
  (burn, cut, abrasion, laceration, bruise, pressure, diabetic, venous, surgical, normal skin) and 3 severity grades.

Photos are split about 70/15/15 by class (seeded), keeping near-identical photos together; the validation part picks the number of training epochs, the test part
is reported. Saved as models/screening/{scalp,wound}_head.pt; results/{scalp,wound}_head.json.

  python ml/train_extra_conditions.py --dermnet /data/dermnet --wound /data/wound
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import re
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import torch
from PIL import Image

import ml_config as config
import improve_skin_head as ih
import skin_screening as ss

SCALP = {
    "Alopecia areata (patchy hair loss)": r"^alopecia-areata$",
    "Pattern, traction or pulling hair loss": r"^(androgenic-alopecia-(men|women)|traction-alopecia|hot-comb-alopecia|trichotillomania)$",
    "Scalp psoriasis": r"^psoriasis-scalp$",
    "Seborrhoeic dermatitis (dandruff)": r"^(seborrheic-dermatitis|08sebdermscalpq?)$",
    "Tinea capitis (scalp ringworm)": r"^(tinea-scalp|kerion|13tineascalp|13tineascalpmcanis|13tineacapitis98-gp)$",
    "Folliculitis and scarring scalp conditions": r"^(folliculitis|staphylococcal-folliculitis|pseudomonas-folliculitis|pityrosporum-folliculitis|"
                                                  r"folliculitis-decalvans|tufted-folliculitis|dissecting-cellulitis|lichen-planopilaris|gram-negative-folliculitis|folliculitis-gram-negative)$",
}
WOUND = {"Burn": "Burn", "Cut": "Cut", "Abrasion": "Abrasion (graze)", "Laceration": "Laceration (torn wound)",
         "Bruises": "Bruise", "Pressure": "Pressure ulcer (bed sore)", "Diabetic": "Diabetic foot ulcer",
         "Venous": "Venous leg ulcer", "Surgical": "Surgical wound", "Normal": "Normal skin (no wound)"}
SEVERITY = ["Mild", "Moderate", "Severe"]


def scalp_photos(dermnet: Path) -> list[tuple[Image.Image, int]]:
    rx = [(i, re.compile(p)) for i, p in enumerate(SCALP.values())]
    out = []
    for f in sorted(dermnet.glob("*.parquet")):
        for row in pq.read_table(f, columns=["image"]).column("image").to_pylist():
            stem = re.sub(r"-?\d+\.jpg$|\.jpg$", "", row["path"].lower())
            hit = next((i for i, r in rx if r.match(stem)), None)
            if hit is not None:
                out.append((Image.open(io.BytesIO(row["bytes"])).convert("RGB"), hit))
    return out


def wound_photos(root: Path) -> tuple[list, np.ndarray]:
    keys = list(WOUND)
    rows = list(csv.DictReader(open(root / "metadata.csv")))
    data = [(Image.open(root / "images" / r["img_path"]).convert("RGB"), keys.index(r["type"])) for r in rows]
    sev = np.array([SEVERITY.index(r["severity"]) for r in rows])
    return data, sev


def groups_of_copies(photos: list, dino, thr: float = 0.92) -> np.ndarray:
    """Near-identical photos (the same wound or scalp photographed again, or an augmented copy in the dataset) get one
    group id, so they all land in the same part of the split. Without this, 138 of 241 wound test photos had a
    near-copy among the training photos and the test score was inflated (0.976)."""
    emb = []
    for i in range(0, len(photos), 32):
        arr = np.stack([ss.ClipEncoder.prep(im.convert("RGB")) for im, _ in photos[i:i + 32]])
        with torch.no_grad():
            emb.append(ih.dino_embed(dino, arr))
    e = np.concatenate(emb)
    e = e / np.linalg.norm(e, axis=1, keepdims=True)
    parent = list(range(len(e)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    sim = e @ e.T
    for a, b in zip(*np.where(np.triu(sim, 1) > thr)):
        parent[find(a)] = find(b)
    return np.array([find(i) for i in range(len(e))])


def split(y: np.ndarray, groups: np.ndarray | None = None, seed: int = 7) -> np.ndarray:
    """0 train, 1 validation, 2 test; about 70/15/15 within each class, whole groups of near-copies at a time."""
    rng = np.random.default_rng(seed)
    if groups is None:
        groups = np.arange(len(y))
    part = np.zeros(len(y), int)
    gids = np.unique(groups)
    gcls = {g: np.bincount(y[groups == g]).argmax() for g in gids}
    for c in np.unique(y):
        gs = rng.permutation([g for g in gids if gcls[g] == c])
        total, acc = sum((groups == g).sum() for g in gs), 0
        for g in gs:
            frac = acc / max(total, 1)
            part[groups == g] = 0 if frac < .70 else 1 if frac < .85 else 2
            acc += (groups == g).sum()
    return part


def run(name: str, photos: list, classes: list[str], clip, dino, cache: Path, extra: dict | None = None) -> dict:
    y = np.array([c for _, c in photos])
    groups = groups_of_copies(photos, dino)
    part = split(y, groups)
    print(f"  {name}: {len(np.unique(groups))} distinct photos/groups out of {len(y)}; split", np.bincount(part), flush=True)
    feats = {}
    for p, train in ((0, True), (1, False), (2, False)):
        sel = [photos[i] for i in np.where(part == p)[0]]
        c, d, yy = ih.extract(f"g{name}_{p}", iter(sel), len(sel), train, clip, dino, cache)
        feats[p] = (np.concatenate([c, d], -1).astype(np.float32), yy.astype(int))
    xtr, ytr = feats[0]
    xva, yva = feats[1]
    xte, yte = feats[2]
    k = len(classes)
    # epochs chosen on validation
    best_ep, best = 40, -1
    for ep in (20, 40, 80):
        s = ih.scores(ih.probs([ih.train_head(xtr, ytr, k, 0, epochs=ep)], xva), yva, classes)["balanced_accuracy"]
        print(f"  {name} val epochs {ep}: {s:.4f}", flush=True)
        if s > best:
            best_ep, best = ep, s
    # final: train + validation photos, 3 heads
    xall = np.concatenate([xtr, xva[:, :2].repeat(2, 1)])
    yall = np.concatenate([ytr, yva])
    heads = [ih.train_head(xall, yall, k, s, epochs=best_ep) for s in range(3)]
    res = ih.scores(ih.probs(heads, xte), yte, classes)
    print(f"{name}: test balanced accuracy {res['balanced_accuracy']:.4f}, accuracy {res['accuracy']:.4f}, "
          f"top-3 {res['top3_accuracy']:.4f} (n={len(yte)})", flush=True)
    ck = {"features": "clip+dino", "dim": int(xtr.shape[-1]), "classes": classes, "tta": 2,
          "heads": [{kk: v.cpu() for kk, v in h.state_dict().items()} for h in heads]}
    report = {"split": "by groups of near-identical photos (DINOv2 cosine > 0.92), so no copy is in two parts",
              "distinct_groups": int(len(np.unique(groups))), "classes": classes, "n_photos": {"train": int((part == 0).sum()), "validation": int((part == 1).sum()),
                                                "test": int((part == 2).sum())},
              "epochs": best_ep, "validation_balanced_accuracy": best, "test": res}
    if extra:   # wound severity: a second set of heads on the same features
        sev = extra["severity"]
        s_tr, s_va, s_te = sev[part == 0], sev[part == 1], sev[part == 2]
        sh = [ih.train_head(xall, np.concatenate([s_tr, s_va]), 3, s, epochs=best_ep) for s in range(3)]
        sres = ih.scores(ih.probs(sh, xte), s_te, SEVERITY)
        print(f"{name} severity: test balanced accuracy {sres['balanced_accuracy']:.4f}", flush=True)
        ck["severity"] = {"classes": SEVERITY, "heads": [{kk: v.cpu() for kk, v in h.state_dict().items()} for h in sh]}
        report["severity_test"] = sres
    out = config.MODELS_DIR / "screening" / f"{name}_head.pt"
    torch.save(ck, out)
    (config.RESULTS_DIR / f"{name}_head.json").write_text(json.dumps(report, indent=1))
    return report


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dermnet", type=Path, required=True)
    ap.add_argument("--wound", type=Path, required=True)
    ap.add_argument("--cache", type=Path, default=config.DATA_DIR / "extra_feats")
    ap.add_argument("--only", choices=["scalp", "wound"])
    a = ap.parse_args()
    a.cache.mkdir(parents=True, exist_ok=True)
    clip, dino = ss.ClipEncoder(), ih.load_dino_backbone()
    if a.only in (None, "scalp"):
        ph = scalp_photos(a.dermnet)
        print("scalp photos", len(ph), np.bincount([c for _, c in ph]), flush=True)
        run("scalp", ph, list(SCALP), clip, dino, a.cache)
    if a.only in (None, "wound"):
        ph, sev = wound_photos(a.wound)
        print("wound photos", len(ph), np.bincount([c for _, c in ph]), flush=True)
        run("wound", ph, list(WOUND.values()), clip, dino, a.cache, extra={"severity": sev})


if __name__ == "__main__":
    main()
