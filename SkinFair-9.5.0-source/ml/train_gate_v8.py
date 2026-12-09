"""A stronger image-type check (dermoscopic lesion / everyday skin photo / not skin), so random pictures are refused.

The first check learned "not skin" from Imagenette only (10 kinds of everyday photo); screenshots, documents and
textures still passed as skin about a fifth of the time. This one is trained on far more varied data, on the same
CLIP ViT-B/32 embedding the app computes for every photo:
  dermoscopic  HAM10000 (train split) + ISIC 2019 (HAM10000 photos removed)
  skin photo   DermNet, SCIN phone photos, PAD-UFES-20 smartphone photos, Fitzpatrick17k, healthy skin, faces
  not skin     Imagenette + everyday scenes (COCO), food, documents, website screenshots, textures, pets
A logistic-regression head (the same form as before) with balanced classes, plus an "unsure" threshold: a photo
whose best type is less likely than the threshold is refused (asked to retake). Strength and threshold are chosen
on validation photos (15 % of the training photos) so that at least 98 % of real skin and lesion photos pass.
The test photos of every source are scored once, old and new; the new check is used only if it is better.

    python ml/train_gate_v8.py --imagenette /path/to/imagenette/train.parquet
Writes models/screening/gate_v8.npz and results/gate_v8.json.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402

V8 = config.DATA_DIR / "v8"
V2 = config.DATA_DIR / "screening_feats"
OUT = config.MODELS_DIR / "screening" / "gate_v8.npz"
REPORT = config.RESULTS_DIR / "gate_v8.json"
KINDS = ss.GATE_CLASSES          # ["dermoscopic", "skin_photo", "not_skin"]
DERM, SKIN, NOT = 0, 1, 2


def v8(name):
    d = np.load(V8 / f"{name}.npz", allow_pickle=True)
    return d["emb"].astype(np.float32), d["split"], d["y"]


def v2(name):
    d = np.load(V2 / f"v2_{name}.npz")
    return d["clip"][:, 0].astype(np.float32)


def imagenette(path: Path):
    f = V8 / "imagenette.npz"
    if not f.exists():
        enc = ss.ClipEncoder()
        E = []
        items = list(ss.iter_parquet([path], None, limit=3000))
        for i in range(0, len(items), 32):
            x = np.stack([enc.prep(im.convert("RGB")) for im, _ in items[i:i + 32]])
            e = enc.encode(x)
            E.append(e / np.linalg.norm(e, axis=1, keepdims=True))
        np.savez(f, emb=np.concatenate(E).astype(np.float16))
    e = np.load(f)["emb"].astype(np.float32)
    split = np.where(np.arange(len(e)) % 10 >= 8, "test", "train")
    return e, split


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--imagenette", type=Path, required=True)
    a = ap.parse_args()
    from sklearn.linear_model import LogisticRegression

    sources = {}   # name -> (emb, split, kind)
    e, s, _ = v8("ham"); sources["HAM10000 dermoscopy"] = (e, np.where(s == "test", "test", "train"), DERM)
    e, s, _ = v8("isic19"); sources["ISIC 2019 dermoscopy"] = (e, s, DERM)
    for n in ("dermnet", "normal", "faces", "scin"):
        tr, te = v2(f"{n}_train"), v2(f"{n}_test")
        sources[{"dermnet": "DermNet clinical", "normal": "healthy skin", "faces": "faces", "scin": "SCIN phone photos"}[n]] = (
            np.concatenate([tr, te]), np.array(["train"] * len(tr) + ["test"] * len(te)), SKIN)
    e, s, _ = v8("pad"); sources["PAD-UFES-20 smartphone"] = (e, s, SKIN)
    e, s, _ = v8("fitz"); sources["Fitzpatrick17k clinical"] = (e, s, SKIN)
    e, s, y = v8("not_skin")
    for src in sorted(set(y)):
        m = y == src
        sources[f"not skin: {src}"] = (e[m], s[m], NOT)
    e, s = imagenette(a.imagenette); sources["not skin: imagenette"] = (e, s, NOT)

    rng = np.random.default_rng(8)
    Xtr, ytr, wtr, Xva, yva, test = [], [], [], [], [], {}
    for name, (e, s, k) in sources.items():
        tr = e[s == "train"]
        test[name] = (e[s == "test"], k)
        val = rng.random(len(tr)) < 0.15
        Xtr.append(tr[~val]); ytr.append(np.full((~val).sum(), k)); Xva.append(tr[val]); yva.append(np.full(val.sum(), k))
        wtr.append(np.full((~val).sum(), 1.0 / max(1, (~val).sum()) ** 0.5))   # no single source dominates its kind
    Xtr, ytr, wtr, Xva, yva = map(np.concatenate, (Xtr, ytr, wtr, Xva, yva))
    for k in range(3):   # each kind weighs the same in total
        wtr[ytr == k] *= 1.0 / wtr[ytr == k].sum()
    wtr *= len(wtr) / wtr.sum()
    print("train", Xtr.shape, "validation", Xva.shape, flush=True)

    def decide(p, thr):
        out = p.argmax(1)
        out[p.max(1) < thr] = NOT
        return out
    best = None
    for C in (0.5, 2.0, 8.0, 32.0):
        m = LogisticRegression(C=C, max_iter=3000).fit(Xtr, ytr, sample_weight=wtr)
        p = m.predict_proba(Xva)
        for thr in (0.0, 0.5, 0.6, 0.7, 0.8):
            d = decide(p, thr)
            rec = [float((d[yva == k] == k).mean()) for k in range(3)]
            ok = min(rec[DERM], rec[SKIN]) >= 0.98
            score = (ok, float(np.mean(rec)))
            if best is None or score > best[0]:
                best = (score, C, thr, m, rec)
    (_, C, thr, m, rec) = best
    print(f"chosen C={C} unsure-threshold={thr} validation recall dermoscopic/skin/not-skin={rec}", flush=True)

    old = ss.SkinScreener(ss.CKPT).gate
    Wo, bo = old["W"].numpy(), old["b"].numpy()

    def old_p(x):
        z = x @ Wo.T + bo
        z = np.exp(z - z.max(1, keepdims=True))
        return z / z.sum(1, keepdims=True)
    rows = {}
    for name, (x, k) in test.items():
        if not len(x):
            continue
        before = float((old_p(x).argmax(1) == k).mean())
        after = float((decide(m.predict_proba(x), thr) == k).mean())
        rows[name] = {"kind": KINDS[k], "n": int(len(x)), "correct_before": round(before, 4), "correct_after": round(after, 4)}
        print(f"  {name:28s} {KINDS[k]:11s} n={len(x):5d}  {before:.1%} -> {after:.1%}", flush=True)
    per_kind = {KINDS[k]: (float(np.mean([r["correct_before"] for r in rows.values() if r["kind"] == KINDS[k]])),
                           float(np.mean([r["correct_after"] for r in rows.values() if r["kind"] == KINDS[k]]))) for k in range(3)}
    b0, b1 = np.mean([v[0] for v in per_kind.values()]), np.mean([v[1] for v in per_kind.values()])
    adopted = b1 > b0 and per_kind["dermoscopic"][1] >= per_kind["dermoscopic"][0] - 0.01 and per_kind["skin_photo"][1] >= per_kind["skin_photo"][0] - 0.01
    print(f"mean over kinds (sources averaged) {b0:.4f} -> {b1:.4f}: {'adopted' if adopted else 'kept the old check'}", flush=True)
    if adopted:
        np.savez(OUT, W=m.coef_.astype(np.float32), b=m.intercept_.astype(np.float32), classes=np.array(KINDS), threshold=np.float32(thr))
    REPORT.write_text(json.dumps({"adopted": bool(adopted), "C": C, "unsure_threshold": thr, "validation_recall": dict(zip(KINDS, rec)),
                                  "per_kind_before_after": per_kind, "test": rows}, indent=2))


if __name__ == "__main__":
    main()
