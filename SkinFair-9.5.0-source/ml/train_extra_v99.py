"""9.9: a better hair & scalp model and a wound-severity model that also sees the wound's tissue colours.

Scalp
* More scalp photos: acne keloidalis (a scarring folliculitis of the scalp and nape, 49 DermNet photos) joins
  "Folliculitis and scarring scalp conditions", plus the few photos of the 6 groups in the Hugging Face
  "medai-vision hair_scalp_conditions" set that are not already DermNet photos (augmented copies are left out).
* Helper photos, training part only: the same diseases on other body sites (plaque/guttate psoriasis, ringworm of
  the body/face/beard, seborrhoeic dermatitis of the face/ears/chest). They teach the look of the disease; the
  validation and test photos stay scalp photos only. Used only if they raise the validation score.

Wound severity
* Inputs: the photo features as before, plus 7 numbers measured inside the wound outline (wound_seg.onnx): share of
  red, yellow and black tissue, wound area share of the photo, mean saturation and brightness, and redness of the
  skin around it. The weight of these numbers (0 = not used) is picked on the validation photos.

The split is the 9.8 one (near-identical photos kept together, about 70/15/15 per class); the test part is scored once.

  python ml/train_extra_v99.py --dermnet /data/dermnet --scalp2 /data/scalp2 --wound /data/wound
Writes models/screening/{scalp,wound}_head.pt and results/{scalp,wound}_head.json (the old reports are kept as
results/*_head_v98.json).
"""
from __future__ import annotations

import argparse
import io
import json
import re
import shutil
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import torch
from PIL import Image

import ml_config as config
import improve_skin_head as ih
import skin_screening as ss
import train_extra_conditions as tec

SCALP = list(tec.SCALP)
EXTRA_MAIN = {5: r"^acne-keloidalis$"}            # extra scalp photos for a class (index into SCALP)
AUX = {2: r"^(psoriasis|psoriasis-chronic-plaque|psoriasis-guttate)$",
       3: r"^(08sebderm(ear|earq|chest|presternal|prestern|ok|q|brow|eyelashes)|07sebderem)$",
       4: r"^(tinea-body|tinea-face|tinea-beard|tinea-primary-lesion|13tineacorporis)$"}


def _stem(path: str) -> str:
    return re.sub(r"-?\d+\.jpg$|\.jpg$", "", path.lower().split("/")[-1])


def scalp_sets(dermnet: Path, scalp2: Path | None):
    main_rx = [(i, re.compile(p)) for i, p in enumerate(tec.SCALP.values())] + \
              [(i, re.compile(p)) for i, p in EXTRA_MAIN.items()]
    extra_rx = [re.compile(p) for p in EXTRA_MAIN.values()]
    scalp_sets.n_extra = 0
    aux_rx = [(i, re.compile(p)) for i, p in AUX.items()]
    main, aux, names = [], [], set()
    for f in sorted(dermnet.glob("*.parquet")):
        for row in pq.read_table(f, columns=["image"]).column("image").to_pylist():
            st = _stem(row["path"])
            names.add(row["path"].lower().split("/")[-1])
            hit = next((i for i, r in main_rx if r.match(st)), None)
            if hit is not None:
                main.append((Image.open(io.BytesIO(row["bytes"])).convert("RGB"), hit))
                scalp_sets.n_extra += any(r.match(st) for r in extra_rx)
                continue
            hit = next((i for i, r in aux_rx if r.match(st)), None)
            if hit is not None:
                aux.append((Image.open(io.BytesIO(row["bytes"])).convert("RGB"), hit))
    added = 0
    if scalp2 and scalp2.exists():
        for f in sorted(scalp2.glob("*.parquet")):
            t = pq.read_table(f, columns=["image", "original_name"]).to_pylist()
            for r in t:
                n = r["original_name"].lower().split("/")[-1]
                if n.startswith("aug_") or n in names:
                    continue
                hit = next((i for i, rx in main_rx if rx.match(_stem(n))), None)
                if hit is not None:
                    names.add(n)
                    main.append((Image.open(io.BytesIO(r["image"]["bytes"])).convert("RGB"), hit))
                    added += 1
    return main, aux, added


def feats_for(name, photos, train, clip, dino, cache):
    c, d, y = ih.extract(name, iter(photos), len(photos), train, clip, dino, cache)
    return np.concatenate([c, d], -1).astype(np.float32), y.astype(int)


def pick_epochs(xtr, ytr, xva, yva, k, classes, tag):
    best_ep, best = 40, -1.0
    for ep in (20, 40, 80):
        s = ih.scores(ih.probs([ih.train_head(xtr, ytr, k, 0, epochs=ep)], xva), yva, classes)["balanced_accuracy"]
        print(f"  {tag} val epochs {ep}: {s:.4f}", flush=True)
        if s > best:
            best_ep, best = ep, s
    return best_ep, best


def sd(h):
    return {kk: v.cpu() for kk, v in h.state_dict().items()}


def scalp(a, clip, dino) -> dict:
    main, aux, added = scalp_sets(a.dermnet, a.scalp2)
    y = np.array([c for _, c in main])
    print("scalp photos", len(main), np.bincount(y), "helper photos", len(aux), "new from scalp2", added, flush=True)
    groups = tec.groups_of_copies(main, dino)
    part = tec.split(y, groups)
    f = {}
    for p, train in ((0, True), (1, False), (2, False)):
        sel = [main[i] for i in np.where(part == p)[0]]
        f[p] = feats_for(f"s99_{p}", sel, train, clip, dino, a.cache)
    xa, ya = feats_for("s99_aux", aux, True, clip, dino, a.cache)
    (xtr, ytr), (xva, yva), (xte, yte) = f[0], f[1], f[2]
    k = len(SCALP)
    ep0, v0 = pick_epochs(xtr, ytr, xva, yva, k, SCALP, "scalp")
    ep1, v1 = pick_epochs(np.concatenate([xtr, xa]), np.concatenate([ytr, ya]), xva, yva, k, SCALP, "scalp+helpers")
    use_aux = v1 > v0
    ep = ep1 if use_aux else ep0
    xall = np.concatenate([xtr, xva[:, :2].repeat(2, 1)] + ([xa] if use_aux else []))
    yall = np.concatenate([ytr, yva] + ([ya] if use_aux else []))
    heads = [ih.train_head(xall, yall, k, s, epochs=ep) for s in range(5)]
    res = ih.scores(ih.probs(heads, xte), yte, SCALP)
    print(f"scalp: test balanced accuracy {res['balanced_accuracy']:.4f}, accuracy {res['accuracy']:.4f}, "
          f"top-3 {res['top3_accuracy']:.4f} (n={len(yte)}); helpers used: {use_aux}", flush=True)
    ck = {"features": "clip+dino", "dim": int(xtr.shape[-1]), "classes": SCALP, "tta": 2, "heads": [sd(h) for h in heads]}
    rep = {"version": "9.9", "split": "by groups of near-identical photos (DINOv2 cosine > 0.92), so no copy is in two parts",
           "distinct_groups": int(len(np.unique(groups))), "classes": SCALP,
           "n_photos": {"train": int((part == 0).sum()), "validation": int((part == 1).sum()), "test": int((part == 2).sum()),
                        "helper_photos_other_body_sites": int(len(aux)) if use_aux else 0},
           "added_in_9_9": {"acne_keloidalis_photos": int(scalp_sets.n_extra), "scalp2_new_photos": added},
           "validation": {"scalp_only": round(v0, 4), "with_helper_photos": round(v1, 4), "helpers_used": bool(use_aux)},
           "epochs": ep, "heads": len(heads), "test": res}
    return save("scalp", ck, rep)


def tissue_vec(img: Image.Image, models_dir: Path) -> np.ndarray:
    """7 numbers from inside and around the wound outline (0 when no wound is found)."""
    import cv2
    import lesion_outline as lo
    prob = lo.predict_mask(img, models_dir, "wound", threads=4)
    mask = lo.clean_mask(prob, keep="largest")
    if mask.sum() < 20:
        return np.zeros(7, np.float32)
    small = img.convert("RGB").resize(mask.shape[::-1])
    t = lo.wound_tissue(small, mask)
    hsv = cv2.cvtColor(np.asarray(small), cv2.COLOR_RGB2HSV).astype(np.float32)
    m = mask.astype(bool)
    ring = cv2.dilate(mask.astype(np.uint8), np.ones((15, 15), np.uint8)).astype(bool) & ~m
    rh = hsv[ring]
    red_ring = float((((rh[:, 0] <= 10) | (rh[:, 0] >= 160)) & (rh[:, 1] > 70)).mean()) if len(rh) else 0.0
    return np.array([t.get("red", 0), t.get("yellow", 0), t.get("black", 0), float(m.mean()),
                     float(hsv[m][:, 1].mean() / 255), float(hsv[m][:, 2].mean() / 255), red_ring], np.float32)


def wound(a, clip, dino) -> dict:
    photos, sev = tec.wound_photos(a.wound)
    y = np.array([c for _, c in photos])
    groups = tec.groups_of_copies(photos, dino)
    part = tec.split(y, groups)
    f = {p: feats_for(f"gwound_{p}", [photos[i] for i in np.where(part == p)[0]], p == 0, clip, dino, a.cache)
         for p in (0, 1, 2)}
    tf = a.cache / "wound_tissue_v99.npy"
    if tf.exists():
        T = np.load(tf)
    else:
        T = np.stack([tissue_vec(im, config.MODELS_DIR) for im, _ in photos])
        np.save(tf, T)
    print("tissue numbers", T.shape, "mean", T.mean(0).round(3), flush=True)
    (xtr, ytr), (xva, yva), (xte, yte) = f[0], f[1], f[2]
    s_tr, s_va, s_te = sev[part == 0], sev[part == 1], sev[part == 2]
    T_tr, T_va, T_te = T[part == 0], T[part == 1], T[part == 2]
    mu, sdv = T_tr.mean(0), T_tr.std(0) + 1e-6

    def with_t(x, t, w):
        z = ((t - mu) / sdv * w).astype(np.float32)
        return np.concatenate([x, np.repeat(z[:, None, :], x.shape[1], 1)], -1)
    k = len(tec.WOUND)
    classes = list(tec.WOUND.values())
    ep, vt = pick_epochs(xtr, ytr, xva, yva, k, classes, "wound type")
    # severity: tissue weight and epochs on validation
    best = (-1.0, 0.0, 40)
    for w in (0.0, 0.5, 1.0, 2.0):
        for e in (20, 40, 80):
            s = ih.scores(ih.probs([ih.train_head(with_t(xtr, T_tr, w), s_tr, 3, 0, epochs=e)], with_t(xva, T_va, w)),
                          s_va, tec.SEVERITY)["balanced_accuracy"]
            print(f"  severity val tissue weight {w} epochs {e}: {s:.4f}", flush=True)
            if s > best[0]:
                best = (s, w, e)
    v_sev, w, e_sev = best
    v_base = max(ih.scores(ih.probs([ih.train_head(xtr, s_tr, 3, 0, epochs=e)], xva), s_va, tec.SEVERITY)["balanced_accuracy"]
                 for e in (20, 40, 80))
    xall = np.concatenate([xtr, xva[:, :2].repeat(2, 1)])
    yall, sall = np.concatenate([ytr, yva]), np.concatenate([s_tr, s_va])
    Tall = np.concatenate([T_tr, T_va])
    heads = [ih.train_head(xall, yall, k, s, epochs=ep) for s in range(5)]
    res = ih.scores(ih.probs(heads, xte), yte, classes)
    sh = [ih.train_head(with_t(xall, Tall, w), sall, 3, s, epochs=e_sev) for s in range(5)]
    sres = ih.scores(ih.probs(sh, with_t(xte, T_te, w)), s_te, tec.SEVERITY)
    print(f"wound: test balanced accuracy {res['balanced_accuracy']:.4f}, accuracy {res['accuracy']:.4f}; "
          f"severity {sres['balanced_accuracy']:.4f} (tissue weight {w})", flush=True)
    ck = {"features": "clip+dino", "dim": int(xtr.shape[-1]), "classes": classes, "tta": 2, "heads": [sd(h) for h in heads],
          "severity": {"classes": tec.SEVERITY, "heads": [sd(h) for h in sh],
                       "tissue": {"weight": float(w), "mean": mu.tolist(), "std": sdv.tolist(),
                                  "names": ["red", "yellow", "black", "area_share", "saturation", "brightness", "red_around"]}}}
    rep = {"version": "9.9", "split": "by groups of near-identical photos (DINOv2 cosine > 0.92), so no copy is in two parts",
           "distinct_groups": int(len(np.unique(groups))), "classes": classes,
           "n_photos": {"train": int((part == 0).sum()), "validation": int((part == 1).sum()), "test": int((part == 2).sum())},
           "epochs": ep, "validation_balanced_accuracy": vt, "heads": len(heads), "test": res,
           "severity_validation": {"photo_only": round(v_base, 4), "with_tissue": round(v_sev, 4), "tissue_weight": w},
           "severity_test": sres}
    return save("wound", ck, rep)


def save(name, ck, rep):
    out = config.MODELS_DIR / "screening" / f"{name}_head.pt"
    old = config.RESULTS_DIR / f"{name}_head.json"
    keep = config.RESULTS_DIR / f"{name}_head_v98.json"
    if old.exists() and not keep.exists():
        shutil.copy(old, keep)
    bak = out.with_name(f"{name}_head_v98.pt")
    if out.exists() and not bak.exists():
        shutil.copy(out, bak)
    torch.save(ck, out)
    old.write_text(json.dumps(rep, indent=1))
    return rep


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dermnet", type=Path, required=True)
    ap.add_argument("--scalp2", type=Path)
    ap.add_argument("--wound", type=Path, required=True)
    ap.add_argument("--cache", type=Path, default=config.DATA_DIR / "extra_feats")
    ap.add_argument("--only", choices=["scalp", "wound"])
    a = ap.parse_args()
    a.cache.mkdir(parents=True, exist_ok=True)
    clip, dino = ss.ClipEncoder(), ih.load_dino_backbone()
    torch.set_num_threads(4)
    if a.only in (None, "scalp"):
        scalp(a, clip, dino)
    if a.only in (None, "wound"):
        wound(a, clip, dino)


if __name__ == "__main__":
    main()
