"""The ensemble's CLIP lesion head, retrained with ISIC 2019 (about 15,000 more dermoscopy photos, the HAM10000 photos
removed by picture fingerprint in ml/prepare_v8_data.py) on top of the HAM10000 training split.

Everything is chosen on the HAM10000 validation split: the regularisation strength, the ISIC weight and the head's
share in the ensemble. The full app pipeline (EfficientNet + DINOv2, then the CLIP head, then PanDerm) is compared
with the current head and with the new one on the 1,503 HAM10000 test photos once. The new head replaces the
current one only if validation balanced accuracy improves by at least MIN_GAIN without lowering melanoma recall.

    python ml/train_clip_head_v8.py
Writes models/clip_head.npz and models/ensemble.json (if adopted) and results/clip_head_v8.json.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "ml"), str(ROOT / "backend")]
import ml_config as config  # noqa: E402

MIN_GAIN = 0.003
V8 = config.DATA_DIR / "v8"


def bal_acc(p, y):
    pred = p.argmax(1)
    return float(np.mean([(pred[y == c] == c).mean() for c in np.unique(y)]))


def mel_recall(p, y):
    m = config.CLASSES.index("mel")
    return float((p[y == m].argmax(1) == m).mean())


def main() -> None:
    from PIL import Image
    from sklearn.linear_model import LogisticRegression

    from services.ml_service import MLService
    C_IDX = {c: i for i, c in enumerate(config.CLASSES)}
    ham = np.load(V8 / "ham.npz", allow_pickle=True)
    isic = np.load(V8 / "isic19.npz", allow_pickle=True)
    emb = {s: ham["emb"][ham["split"] == s].astype(np.float32) for s in ("train", "val", "test")}
    y = {s: np.array([C_IDX[v] for v in ham["y"][ham["split"] == s]]) for s in ("train", "val", "test")}
    keys = {s: ham["key"][ham["split"] == s] for s in ("val", "test")}
    xi = isic["emb"][isic["split"] == "train"].astype(np.float32)
    yi = np.array([C_IDX[v] for v in isic["y"][isic["split"] == "train"]])
    print("HAM train", emb["train"].shape, "ISIC train", xi.shape, flush=True)

    best = None
    for w_isic in (0.0, 0.5, 1.0):
        X = np.concatenate([emb["train"], xi]) if w_isic else emb["train"]
        Y = np.concatenate([y["train"], yi]) if w_isic else y["train"]
        sw = np.concatenate([np.ones(len(y["train"])), np.full(len(yi), w_isic)]) if w_isic else None
        for C in (0.3, 1.0, 3.0):
            clf = LogisticRegression(C=C, max_iter=4000, class_weight="balanced").fit(X, Y, sample_weight=sw)
            s = bal_acc(clf.predict_proba(emb["val"]), y["val"])
            print(f"ISIC weight {w_isic} C={C}: head alone, validation balanced accuracy {s:.4f}", flush=True)
            if best is None or s > best[0]:
                best = (s, C, w_isic, clf)
    head_val, C, w_isic, clf = best

    # the app's own pipeline on the same photos
    ms = MLService.instance()
    ms.load()
    ens = json.loads((config.MODELS_DIR / "ensemble.json").read_text())
    old = np.load(config.MODELS_DIR / "clip_head.npz")
    w_clip = float(ens.get("clip_head", {}).get("weight", 0.25))
    w_pd = float(ens.get("panderm", {}).get("weight", 0)) if ms.panderm else 0.0
    paths = dict(zip(pd.read_csv(config.SPLIT_DIR / "all.csv").image_id, pd.read_csv(config.SPLIT_DIR / "all.csv").image_path))
    base, pand = {}, {}
    for s in ("val", "test"):
        cache = V8 / f"ensemble_parts_{s}.npz"
        if cache.exists():
            z = np.load(cache)
            base[s], pand[s] = z["base"], z["panderm"]
            continue
        B, P = [], []
        part = V8 / f"ensemble_parts_{s}.part.npz"   # saved every 100 photos, so a restart resumes
        if part.exists():
            z = np.load(part)
            B, P = list(z["base"]), list(z["panderm"])
            print(f"  {s}: resuming after {len(B)} photos", flush=True)
        for i, k in enumerate(keys[s]):
            if i < len(B):
                continue
            if i and i % 100 == 0:
                np.savez(part, base=np.stack(B), panderm=np.stack(P))
            img = Image.open(paths[k]).convert("RGB")
            B.append(ms._probs(img))
            P.append(ms._panderm_probs(img) if w_pd else np.zeros(len(config.CLASSES)))
            if i % 250 == 0:
                print(f"  {s}: {i}/{len(keys[s])}", flush=True)
        base[s], pand[s] = np.stack(B), np.stack(P)
        np.savez(cache, base=base[s], panderm=pand[s])
        part.unlink(missing_ok=True)

    def softmax_head(W, b, x):
        z = x @ W.T + b
        z = np.exp(z - z.max(1, keepdims=True))
        return z / z.sum(1, keepdims=True)

    def full(s, head, w):
        p = base[s] * (1 - w) + head * w
        return p * (1 - w_pd) + pand[s] * w_pd if w_pd else p
    old_h = {s: softmax_head(old["W"], old["b"], emb[s]) for s in ("val", "test")}
    new_h = {s: clf.predict_proba(emb[s]) for s in ("val", "test")}
    grid = [round(w, 2) for w in np.arange(0.1, 0.51, 0.05)]
    val_new = {w: bal_acc(full("val", new_h["val"], w), y["val"]) for w in grid}
    w_new = max(grid, key=lambda k: (round(val_new[k], 4), -abs(k - w_clip)))
    cur_val = bal_acc(full("val", old_h["val"], w_clip), y["val"])
    gain = val_new[w_new] - cur_val
    mel_ok = mel_recall(full("val", new_h["val"], w_new), y["val"]) >= mel_recall(full("val", old_h["val"], w_clip), y["val"]) - 1e-9
    adopt = gain >= MIN_GAIN and mel_ok
    t_old, t_new = full("test", old_h["test"], w_clip), full("test", new_h["test"], w_new)
    acc = lambda p, t: float((p.argmax(1) == t).mean())  # noqa: E731
    report = {"C": C, "isic_weight": w_isic, "head_weight": w_new, "min_gain": MIN_GAIN,
              "validation": {"current": round(cur_val, 4), "new": round(val_new[w_new], 4), "head_alone_new": round(head_val, 4)},
              "test (reported once)": {
                  "current": {"acc": round(acc(t_old, y["test"]), 4), "bal_acc": round(bal_acc(t_old, y["test"]), 4), "melanoma_recall": round(mel_recall(t_old, y["test"]), 4)},
                  "new": {"acc": round(acc(t_new, y["test"]), 4), "bal_acc": round(bal_acc(t_new, y["test"]), 4), "melanoma_recall": round(mel_recall(t_new, y["test"]), 4)}},
              "isic_training_photos": int(len(yi)),
              "decision": "adopted" if adopt else f"kept the current head (validation gain {gain * 100:+.2f} points, melanoma recall kept: {mel_ok})"}
    print(json.dumps(report, indent=1), flush=True)
    (config.RESULTS_DIR / "clip_head_v8.json").write_text(json.dumps(report, indent=1))
    if adopt:
        np.savez(config.MODELS_DIR / "clip_head.npz", W=clf.coef_.astype(np.float32), b=clf.intercept_.astype(np.float32),
                 classes=np.array(config.CLASSES))
        ens["clip_head"] = {"file": "clip_head.npz", "weight": w_new, "val_bal_acc": round(val_new[w_new], 4), "isic2019": True}
        (config.MODELS_DIR / "ensemble.json").write_text(json.dumps(ens, indent=2))


if __name__ == "__main__":
    main()
