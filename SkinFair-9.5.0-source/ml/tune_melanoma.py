"""Choose a melanoma decision threshold: call "melanoma" whenever its probability reaches it, even when another
class scores higher.

HAM10000 is ~67 % nevi, so the ensemble's top-class decision misses melanoma (test recall ~0.57). Missing a melanoma
costs far more than an extra referral, so the deployed decision favours sensitivity: the threshold is the highest
one that gives at least TARGET_RECALL melanoma recall on the VALIDATION split. The TEST split is used once, at the
end, to report before/after numbers. The result goes to results/melanoma_threshold.json and, with --apply, to
models/ensemble.json ("melanoma_threshold"), which the backend reads at start-up.

Uses the saved EfficientNet and DINOv2 probabilities (models/{balanced,dino}/probs_{val,test}.npy) and the labels in
ml/notebooks/ham10000_holdout.csv, so it runs without the HAM10000 images. The CLIP and PanDerm heads are not in
these saved probabilities: re-run it on the full ensemble's probabilities when the images are available.

    python ml/tune_melanoma.py [--apply] [--target 0.75]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import balanced_accuracy_score, f1_score, precision_score, recall_score

ROOT = Path(__file__).resolve().parents[1]
CLASSES = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]
MEL = CLASSES.index("mel")
GRID = np.round(np.arange(0.10, 0.501, 0.01), 2)


def decide(p: np.ndarray, threshold: float | None) -> np.ndarray:
    pred = p.argmax(1)
    if threshold is not None:
        pred = np.where(p[:, MEL] >= threshold, MEL, pred)
    return pred


def report(p: np.ndarray, y: np.ndarray, threshold: float | None) -> dict:
    pred = decide(p, threshold)
    return {"acc": round(float((pred == y).mean()), 4),
            "bal_acc": round(float(balanced_accuracy_score(y, pred)), 4),
            "macro_f1": round(float(f1_score(y, pred, average="macro")), 4),
            "mel_recall": round(float(recall_score(y == MEL, pred == MEL)), 4),
            "mel_precision": round(float(precision_score(y == MEL, pred == MEL, zero_division=0)), 4),
            "recall": {c: round(float(r), 3) for c, r in
                       zip(CLASSES, recall_score(y, pred, average=None, labels=range(len(CLASSES))))}}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", type=float, default=0.75, help="melanoma recall to reach on the validation split")
    ap.add_argument("--apply", action="store_true", help="write the threshold to models/ensemble.json")
    a = ap.parse_args()

    ens_path = ROOT / "models" / "ensemble.json"
    ens = json.loads(ens_path.read_text())
    main_w = float(ens.get("main_weight", 1.0))
    members = {m.get("type", "effnet"): float(m["weight"]) for m in ens.get("members", [])}
    dino_w = members.get("dino", 0.0)

    h = pd.read_csv(ROOT / "ml" / "notebooks" / "ham10000_holdout.csv")
    y, p = {}, {}
    for s in ("val", "test"):
        y[s] = h[h["split"] == s]["dx"].map({c: i for i, c in enumerate(CLASSES)}).to_numpy()
        main = np.load(ROOT / "models" / "balanced" / f"probs_{s}.npy")
        dino = np.load(ROOT / "models" / "dino" / f"probs_{s}.npy")
        p[s] = (main * main_w + dino * dino_w) / (main_w + dino_w)
        assert len(p[s]) == len(y[s]), f"{s}: {len(p[s])} probabilities for {len(y[s])} labels"

    ok = [t for t in GRID if report(p["val"], y["val"], t)["mel_recall"] >= a.target]
    if not ok:
        raise SystemExit(f"no threshold reaches melanoma recall {a.target} on the validation split")
    t = float(max(ok))
    out = {"method": f"highest threshold with validation melanoma recall >= {a.target}",
           "members": {"EfficientNet-B0": main_w, "DINOv2": dino_w},
           "note": "CLIP/PanDerm heads not included in the saved probabilities used here",
           "threshold": t,
           "val_before": report(p["val"], y["val"], None), "val_after": report(p["val"], y["val"], t),
           "test_before": report(p["test"], y["test"], None), "test_after": report(p["test"], y["test"], t),
           "curve_val": {f"{g:.2f}": report(p["val"], y["val"], g)["mel_recall"] for g in GRID}}
    (ROOT / "results" / "melanoma_threshold.json").write_text(json.dumps(out, indent=2) + "\n")
    print(f"threshold {t:.2f}")
    for s in ("val", "test"):
        b, c = out[f"{s}_before"], out[f"{s}_after"]
        print(f"  {s}: melanoma recall {b['mel_recall']:.3f} -> {c['mel_recall']:.3f}, precision "
              f"{b['mel_precision']:.3f} -> {c['mel_precision']:.3f}, balanced acc {b['bal_acc']:.3f} -> {c['bal_acc']:.3f}")
    if a.apply:
        ens["melanoma_threshold"] = t
        ens_path.write_text(json.dumps(ens, indent=2) + "\n")
        print(f"written to {ens_path}")


if __name__ == "__main__":
    main()
