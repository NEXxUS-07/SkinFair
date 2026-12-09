"""Skin-tone fairness: how well do the models work across skin types?

    python ml/skin_tone_fairness.py

A. Clinical photos (Fitzpatrick17k: ~5k public images with dermatologist-labelled Fitzpatrick type I-VI;
   images from ZYXue/Fitzpatrick_17k on Hugging Face, joined to the original labels by the file's MD5 hash).
   Per skin type:  - image-type gate: share routed as "skin photo" (a darker-skin photo wrongly rejected as
                     "not skin" would be a fairness failure)
                   - malignancy triage of the skin-condition model: AUROC and sensitivity/specificity at one
                     global threshold for malignant vs. benign/non-neoplastic
   Mitigation:     a malignancy head on the same CLIP embeddings trained (5-fold, out-of-fold scores) with plain
                   class weights vs. skin-type x class balanced weights; the worst-skin-type AUROC is compared.
B. Dermoscopic images (HAM10000 test split): skin tone estimated with the Individual Typology Angle (ITA) of the
   healthy skin around the lesion (Del Bino groups); the deployed ensemble's accuracy, balanced accuracy and
   melanoma recall per group, plus the training-set tone distribution.

Writes results/skin_tone_fairness.json (shown on the Fairness page) and, if it lowers the skin-type gap,
models/screening/malignancy_head.npz used by the clinical-photo path.
"""
from __future__ import annotations

import hashlib
import io
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import balanced_accuracy_score, f1_score, roc_auc_score, roc_curve
from sklearn.model_selection import StratifiedKFold

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

FITZ = config.DATA_DIR / "fitz"
MALIGNANT_GROUPS = ["Actinic Keratosis, BCC and other Malignant Lesions", "Melanoma, Nevi and Moles"]
ITA_GROUPS = [("very light", 55, 999), ("light", 41, 55), ("intermediate", 28, 41), ("tan", 10, 28), ("brown", -30, 10),
              ("dark", -999, -30)]


# ------------------------------------------------------------------ A. Fitzpatrick17k
def load_fitzpatrick() -> tuple[list[Image.Image], pd.DataFrame]:
    meta = pd.read_parquet(FITZ / "meta.parquet").set_index("md5hash")
    seen, imgs, rows = set(), [], []
    for part in ("train.parquet", "val.parquet"):
        if not (FITZ / part).exists():
            continue
        for x in pd.read_parquet(FITZ / part, columns=["image"]).image:
            b = x["bytes"]
            h = hashlib.md5(b).hexdigest()
            if h in seen or h not in meta.index:
                continue
            seen.add(h)
            m = meta.loc[h]
            if int(m.fitzpatrick_scale) < 1:
                continue  # unlabelled skin type
            imgs.append(Image.open(io.BytesIO(b)).convert("RGB"))
            rows.append({"md5": h, "fst": int(m.fitzpatrick_scale), "three": m.three_partition_label,
                         "nine": m.nine_partition_label, "label": m.label})
    return imgs, pd.DataFrame(rows)


def per_group_auc(y, score, groups, thr):
    out = {}
    for g in sorted(set(groups)):
        m = groups == g
        yy, ss = y[m], score[m]
        pred = ss >= thr
        out[str(g)] = {"n": int(m.sum()), "malignant": int(yy.sum()),
                       "auroc": float(roc_auc_score(yy, ss)) if 0 < yy.sum() < len(yy) else None,
                       "sensitivity": float(pred[yy == 1].mean()) if yy.sum() else None,
                       "specificity": float((~pred[yy == 0]).mean()) if (yy == 0).sum() else None}
    aucs = [v["auroc"] for v in out.values() if v["auroc"] is not None]
    sens = [v["sensitivity"] for v in out.values() if v["sensitivity"] is not None]
    return out, {"auroc_gap": float(max(aucs) - min(aucs)), "worst_auroc": float(min(aucs)),
                 "sensitivity_gap": float(max(sens) - min(sens))}


def youden(y, s):
    fpr, tpr, thr = roc_curve(y, s)
    return float(thr[np.argmax(tpr - fpr)])


def fitzpatrick_part(screener) -> dict:
    imgs, df = load_fitzpatrick()
    print("fitzpatrick images", len(imgs), df.fst.value_counts().sort_index().to_dict(), flush=True)
    enc = screener.enc
    emb = np.concatenate([enc.encode(np.stack([enc.prep(i) for i in imgs[s:s + 64]])) for s in range(0, len(imgs), 64)])
    e = torch.from_numpy(emb)
    gate = (e @ screener.gate["W"].T + screener.gate["b"]).softmax(-1).numpy()
    gate_cls = np.array(screener.gate["classes"])[gate.argmax(1)]
    with torch.no_grad():
        skin = screener.skin_mlp(e).softmax(-1).numpy()
    classes = screener.skin["classes"]
    mal_score = skin[:, [classes.index(c) for c in MALIGNANT_GROUPS]].sum(1)
    y = (df["three"] == "malignant").to_numpy().astype(int)
    fst = df["fst"].to_numpy()

    gate_rep = {str(g): {"n": int((fst == g).sum()), **{k: float((gate_cls[fst == g] == k).mean()) for k in
                                                           ("skin_photo", "dermoscopic", "not_skin")}}
                for g in sorted(set(fst))}
    thr = youden(y, mal_score)
    deployed, deployed_gap = per_group_auc(y, mal_score, fst, thr)
    print("deployed skin-condition model", deployed_gap, flush=True)

    # mitigation: CLIP-embedding malignancy heads, 5-fold out-of-fold, plain vs skin-type balanced weights
    strata = fst * 2 + y
    oof = {"class_balanced": np.zeros(len(y)), "skin_type_balanced": np.zeros(len(y))}
    for tr, te in StratifiedKFold(5, shuffle=True, random_state=0).split(emb, strata):
        for name in oof:
            if name == "class_balanced":
                w = np.where(y[tr] == 1, 0.5 / y[tr].mean(), 0.5 / (1 - y[tr].mean()))
            else:  # equal total weight for every (skin type, class) cell
                cells = pd.Series(strata[tr]).map(pd.Series(strata[tr]).value_counts()).to_numpy()
                w = 1.0 / cells
                w = w / w.mean()
            clf = LogisticRegression(C=0.5, max_iter=3000)
            clf.fit(emb[tr], y[tr], sample_weight=w)
            oof[name][te] = clf.predict_proba(emb[te])[:, 1]
    heads = {}
    for name, s in oof.items():
        per, gap = per_group_auc(y, s, fst, youden(y, s))
        heads[name] = {"overall_auroc": float(roc_auc_score(y, s)), **gap, "per_skin_type": per}
        print(name, heads[name]["overall_auroc"], gap, flush=True)

    best = max(heads, key=lambda k: (heads[k]["worst_auroc"], -heads[k]["auroc_gap"]))
    deploy = heads[best]["worst_auroc"] > deployed_gap["worst_auroc"]
    if deploy:  # refit on all data and save for the clinical-photo path
        if best == "class_balanced":
            w = np.where(y == 1, 0.5 / y.mean(), 0.5 / (1 - y.mean()))
        else:
            cells = pd.Series(strata).map(pd.Series(strata).value_counts()).to_numpy()
            w = (1.0 / cells) / (1.0 / cells).mean()
        clf = LogisticRegression(C=0.5, max_iter=3000).fit(emb, y, sample_weight=w)
        np.savez_compressed(config.MODELS_DIR / "screening" / "malignancy_head.npz", W=clf.coef_.astype(np.float32),
                            b=clf.intercept_.astype(np.float32), threshold=np.float32(youden(y, oof[best])), variant=best)
    return {"dataset": {"name": "Fitzpatrick17k (subset with images)", "images": int(len(y)),
                        "per_skin_type": {str(k): int(v) for k, v in df.fst.value_counts().sort_index().items()},
                        "malignant": int(y.sum())},
            "gate_routing": gate_rep,
            "deployed_skin_condition_model": {"overall_auroc": float(roc_auc_score(y, mal_score)), "threshold": thr,
                                              **deployed_gap, "per_skin_type": deployed},
            "mitigation": heads, "deployed_malignancy_head": best if deploy else None}


# ------------------------------------------------------------------ B. HAM10000 by ITA
def _lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float64) / 255.0
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    xyz = c @ np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]]).T
    xyz /= np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def ita(img: np.ndarray) -> float:
    """Median ITA (degrees) of healthy-skin pixels: outside a central lesion disc, not dark, not vignetted."""
    h, w = img.shape[:2]
    lab = _lab(img)
    yy, xx = np.mgrid[:h, :w]
    r = np.hypot(yy - h / 2, xx - w / 2) / (min(h, w) / 2)
    L = lab[..., 0]
    mask = (r > 0.55) & (r < 0.95) & (L > 25)
    if mask.sum() > 50:
        mask &= L >= np.percentile(L[mask], 40)  # drop lesion spill-over / hair (darker pixels)
    if mask.sum() < 50:
        mask = L > np.percentile(L, 60)
    Lm, bm = L[mask], lab[..., 2][mask]
    return float(np.median(np.degrees(np.arctan2(Lm - 50, np.where(np.abs(bm) < 1e-3, 1e-3, bm)))))


def ita_group(v: float) -> str:
    return next(n for n, lo, hi in ITA_GROUPS if lo < v <= hi)


def ham_part() -> dict:
    from evaluate_classifier import predict

    ens = json.loads((config.MODELS_DIR / "ensemble.json").read_text())
    out = {}
    for split in ("train", "test"):
        df = pd.read_csv(config.SPLIT_DIR / f"{split}.csv")
        cache = np.load(config.CACHE_DIR / f"{split}_{config.CACHE_SIZE}.npy", mmap_mode="r")
        groups = np.array([ita_group(ita(np.asarray(cache[i]))) for i in range(len(df))])
        out[split] = {"groups": groups, "df": df, "cache": cache}
        print(split, "ITA groups", pd.Series(groups).value_counts().to_dict(), flush=True)
    t = out["test"]
    cnn = predict(ens["main"], t["df"], np.asarray(t["cache"]))
    dino = np.load(config.MODELS_DIR / "dino" / "probs_test.npy")
    w, mw = float(ens.get("main_weight", 1)), sum(m["weight"] for m in ens.get("members", []))
    p = (w * cnn + mw * dino) / (w + mw)
    y, pred = t["df"]["label"].to_numpy(), p.argmax(1)
    mel = config.CLASSES.index("mel")
    per = {}
    for name, _, _ in ITA_GROUPS:
        m = t["groups"] == name
        if m.sum() == 0:
            per[name] = {"n": 0}
            continue
        per[name] = {"n": int(m.sum()), "accuracy": float((pred[m] == y[m]).mean()),
                     "balanced_accuracy": float(balanced_accuracy_score(y[m], pred[m])) if len(set(y[m])) > 1 else None,
                     "macro_f1": float(f1_score(y[m], pred[m], average="macro")) if len(set(y[m])) > 1 else None,
                     "melanoma_n": int((y[m] == mel).sum()),
                     "melanoma_recall": float((pred[m][y[m] == mel] == mel).mean()) if (y[m] == mel).any() else None}
    accs = [v["accuracy"] for v in per.values() if v.get("n", 0) >= 30]
    return {"method": "Individual Typology Angle of healthy skin around the lesion (Del Bino groups)",
            "train_distribution": pd.Series(out["train"]["groups"]).value_counts().reindex([g for g, _, _ in ITA_GROUPS], fill_value=0).astype(int).to_dict(),
            "test_per_group": per, "accuracy_gap_groups_n30": float(max(accs) - min(accs)) if len(accs) > 1 else None}


def main() -> None:
    torch.set_num_threads(4)
    from skin_screening import CKPT, SkinScreener

    screener = SkinScreener(config.MODELS_DIR / "screening" / CKPT.name)
    try:  # faster CLIP if the ONNX export exists
        import onnx_runtime
        o = onnx_runtime.load(config.MODELS_DIR, 4)
        if o and o.get("clip"):
            screener.enc.ort = o["clip"]
    except Exception:  # noqa: BLE001
        pass
    report = {"clinical_photos": fitzpatrick_part(screener) if (FITZ / "meta.parquet").exists() else None,
              "dermoscopic_ham10000": ham_part()}
    (config.RESULTS_DIR / "skin_tone_fairness.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2)[:4000])


if __name__ == "__main__":
    main()
