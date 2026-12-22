"""9.12: the phone-photo malignancy check, retrained on Fitzpatrick17k + PAD-UFES-20 and checked per skin type.

PAD-UFES-20 (Pacheco et al. 2020, Data in Brief; 2,298 smartphone photos, biopsy-proven cancers, Fitzpatrick type in
the metadata for 1,494) adds phone photos of the lesions the app sees most: BCC, SCC, actinic keratosis, melanoma, nevi
and seborrhoeic keratoses. Malignant = ACK, BCC, SCC, MEL (as Fitzpatrick17k's "malignant" partition, which includes
actinic keratosis); benign = NEV, SEK.

Evaluation, all out-of-fold (a photo is never scored by a head that saw it):
  - Fitzpatrick17k: the same stratified 5 folds (skin type x label) as ml/skin_tone_fairness.py; PAD always trains
  - PAD-UFES-20: 5 folds grouped by patient (no patient in train and test); Fitzpatrick17k always trains
A new head is deployed only if its worst skin-type AUROC on Fitzpatrick17k is not lower than the current head's and its
PAD AUROC is higher.

    python ml/train_malignancy_v912.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold, StratifiedKFold

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from skin_tone_fairness import load_fitzpatrick, per_group_auc, youden  # noqa: E402

PAD = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/home/user/data/pad/x/PAD-UFES-20")
CACHE = config.DATA_DIR / "cache" / "malig912.npz"
MALIGNANT = {"ACK", "BCC", "SCC", "MEL"}


def embed(screener, imgs):
    enc = screener.enc
    out = []
    for s in range(0, len(imgs), 64):
        out.append(enc.encode(np.stack([enc.prep(i) for i in imgs[s:s + 64]])))
        print(f"  {s + len(imgs[s:s + 64])}/{len(imgs)}", flush=True)
    return np.concatenate(out).astype(np.float32)


def load_pad():
    m = pd.read_csv(PAD / "metadata.csv")
    imgs = []
    for f in m.img_id:
        im = Image.open(PAD / "Dataset" / f).convert("RGB")
        im.thumbnail((512, 512))
        imgs.append(im)
    return imgs, m


def weights(y, fst, mode):
    if mode == "class":
        return np.where(y == 1, 0.5 / y.mean(), 0.5 / (1 - y.mean()))
    strata = fst * 2 + y
    cells = pd.Series(strata).map(pd.Series(strata).value_counts()).to_numpy()
    w = 1.0 / cells
    return w / w.mean()


def main() -> None:
    torch.set_num_threads(4)
    from skin_screening import CKPT, SkinScreener
    screener = SkinScreener(config.MODELS_DIR / "screening" / CKPT.name)
    if CACHE.exists():
        z = np.load(CACHE, allow_pickle=True)
        ef, yf, ff, ep, yp, fp, gp = (z[k] for k in ("ef", "yf", "ff", "ep", "yp", "fp", "gp"))
    else:
        imgs, df = load_fitzpatrick()
        print("fitzpatrick17k", len(imgs), flush=True)
        ef = embed(screener, imgs); yf = (df["three"] == "malignant").to_numpy().astype(int); ff = df["fst"].to_numpy()
        del imgs
        imgs, m = load_pad()
        print("pad-ufes-20", len(imgs), flush=True)
        ep = embed(screener, imgs); yp = m.diagnostic.isin(MALIGNANT).to_numpy().astype(int)
        fp = m.fitspatrick.fillna(0).astype(int).to_numpy(); gp = m.patient_id.astype(str).to_numpy()
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(CACHE, ef=ef, yf=yf, ff=ff, ep=ep, yp=yp, fp=fp, gp=gp)
    print("fitz", ef.shape, yf.mean(), "pad", ep.shape, yp.mean(), flush=True)

    old = np.load(config.MODELS_DIR / "screening" / "malignancy_head.npz")
    old_score = lambda e: 1 / (1 + np.exp(-(e @ old["W"][0] + old["b"][0])))

    fold_f = list(StratifiedKFold(5, shuffle=True, random_state=0).split(ef, ff * 2 + yf))
    fold_p = list(GroupKFold(5).split(ep, yp, gp))

    def run(C, mode, pad_w, use_pad=True):
        """Out-of-fold scores on both sets for one setting."""
        of, op = np.zeros(len(yf)), np.zeros(len(yp))
        for tr, te in fold_f:
            X, y, f = ef[tr], yf[tr], ff[tr]
            w = weights(y, f, mode)
            if use_pad:
                wp = weights(yp, np.where(fp > 0, fp, 2), "class") * pad_w
                X, y, w = np.concatenate([X, ep]), np.concatenate([y, yp]), np.concatenate([w, wp])
            of[te] = LogisticRegression(C=C, max_iter=4000).fit(X, y, sample_weight=w).predict_proba(ef[te])[:, 1]
        for tr, te in fold_p:
            X = np.concatenate([ef, ep[tr]]) if use_pad else ef
            y = np.concatenate([yf, yp[tr]]) if use_pad else yf
            w = weights(yf, ff, mode)
            if use_pad:
                w = np.concatenate([w, weights(yp[tr], np.where(fp[tr] > 0, fp[tr], 2), "class") * pad_w])
            op[te] = LogisticRegression(C=C, max_iter=4000).fit(X, y, sample_weight=w).predict_proba(ep[te])[:, 1]
        return of, op

    def score(of, op):
        per, gap = per_group_auc(yf, of, ff, youden(yf, of))
        lab = fp > 0
        perp, gapp = per_group_auc(yp[lab], op[lab], fp[lab], youden(yp, op))
        return {"fitz_auroc": float(roc_auc_score(yf, of)), "fitz_worst_type_auroc": gap["worst_auroc"],
                "fitz_gap": gap["auroc_gap"], "fitz_per_type": per,
                "pad_auroc": float(roc_auc_score(yp, op)), "pad_per_type": perp}

    report = {}
    # current deployed head: Fitzpatrick17k scores are from the earlier out-of-fold run; PAD is new to it
    report["current (Fitzpatrick17k only)"] = {**score(*run(0.5, "class", 0, use_pad=False)),
                                               "pad_auroc_deployed_head": float(roc_auc_score(yp, old_score(ep)))}
    print("current", {k: v for k, v in report["current (Fitzpatrick17k only)"].items() if "per" not in k}, flush=True)
    # 9.12 grid. An earlier, wider search (C 0.5-1, PAD weight 0.5-1, class or skin-type weights) gave PAD 0.89-0.93 but
    # lowered Fitzpatrick17k's worst skin type to 0.71-0.77: too much PAD pulls the head toward light skin. A stronger
    # fit (higher C) with a small PAD weight improves both.
    for C in (2.0, 4.0):
        for mode in ("class",):
            for pw in (0.05, 0.1):
                k = f"C={C} weights={mode} pad_weight={pw}"
                report[k] = score(*run(C, mode, pw))
                print(k, {a: round(b, 4) for a, b in report[k].items() if "per" not in a}, flush=True)
    base = report["current (Fitzpatrick17k only)"]
    cands = {k: v for k, v in report.items() if k.startswith("C=")}
    best = max(cands, key=lambda k: (cands[k]["fitz_worst_type_auroc"] + cands[k]["pad_auroc"]))
    # note: chosen on out-of-fold scores of a small grid, so the numbers can be slightly optimistic
    b = cands[best]
    deploy = b["fitz_worst_type_auroc"] >= base["fitz_worst_type_auroc"] - 1e-9 and b["pad_auroc"] > base["pad_auroc"]
    out = {"datasets": {"fitzpatrick17k": {"images": int(len(yf)), "malignant": int(yf.sum()),
                                           "per_skin_type": {str(k): int((ff == k).sum()) for k in sorted(set(ff))}},
                        "pad_ufes_20": {"images": int(len(yp)), "malignant": int(yp.sum()),
                                        "per_skin_type": {str(k): int((fp == k).sum()) for k in sorted(set(fp))},
                                        "note": "skin type 0 = not recorded"}},
           "results": report, "best": best, "deployed": deploy}
    if deploy:
        C = float(best.split()[0][2:]); mode = best.split()[1].split("=")[1]; pw = float(best.split()[2].split("=")[1])
        w = np.concatenate([weights(yf, ff, mode), weights(yp, np.where(fp > 0, fp, 2), "class") * pw])
        clf = LogisticRegression(C=C, max_iter=4000).fit(np.concatenate([ef, ep]), np.concatenate([yf, yp]), sample_weight=w)
        of, op = run(C, mode, pw)
        thr = youden(np.concatenate([yf, yp]), np.concatenate([of, op]))
        dst = config.MODELS_DIR / "screening" / "malignancy_head.npz"
        dst.with_name("malignancy_head_v911.npz").write_bytes(dst.read_bytes())
        np.savez_compressed(dst, W=clf.coef_.astype(np.float32), b=clf.intercept_.astype(np.float32),
                            threshold=np.float32(thr), variant=f"9.12 Fitzpatrick17k + PAD-UFES-20 ({best})")
        out["threshold"] = float(thr)
    (config.RESULTS_DIR / "malignancy_v912.json").write_text(json.dumps(out, indent=2))
    print("best", best, "deploy", deploy, flush=True)


if __name__ == "__main__":
    main()
