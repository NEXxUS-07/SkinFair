"""Mix the deployed DINOv2 head with the one retrained on ISIC 2019 (ml/train_dino_head.py, DATA_DIR on the ISIC 2019
splits): p = (1 - w) * p_old + w * p_new. w is chosen on the HAM10000 VALIDATION split (grid 0..0.5) for the deployed
EfficientNet + DINOv2 mix, and adopted only if validation balanced accuracy AND macro-F1 both improve. The test split
is reported once. With --apply the new head goes into models/dino/dino_classifier.pth as "extra_heads" (one backbone
pass, see BlendHead), the blended probabilities replace models/dino/probs_*.npy (old files kept as *.prev) and the
numbers go to results/isic2019_dino.json. Re-tune the melanoma threshold afterwards (ml/tune_melanoma.py --apply).

    python ml/blend_isic2019_dino.py NEW_DIR [--apply]
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import balanced_accuracy_score, f1_score, recall_score

ROOT = Path(__file__).resolve().parents[1]
CLASSES = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]
GRID = [0.0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5]


def score(p, y):
    pred = p.argmax(1)
    return {"acc": round(float((pred == y).mean()), 4), "bal_acc": round(float(balanced_accuracy_score(y, pred)), 4),
            "macro_f1": round(float(f1_score(y, pred, average="macro")), 4),
            "mel_recall": round(float(recall_score(y == 4, pred == 4)), 4)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("new_dir", type=Path)
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    d = ROOT / "models" / "dino"
    ens = json.loads((ROOT / "models" / "ensemble.json").read_text())
    mw = float(ens.get("main_weight", 1.0))
    dw = {m.get("type"): float(m["weight"]) for m in ens["members"]}["dino"]
    h = pd.read_csv(ROOT / "ml" / "notebooks" / "ham10000_holdout.csv")
    y, main, old, new = {}, {}, {}, {}
    for s in ("val", "test"):
        y[s] = h[h["split"] == s]["dx"].map({c: i for i, c in enumerate(CLASSES)}).to_numpy()
        main[s] = np.load(ROOT / "models" / "balanced" / f"probs_{s}.npy")
        old[s] = np.load(d / f"probs_{s}.npy")
        new[s] = np.load(a.new_dir / f"probs_{s}.npy")
    mix = lambda s, w: (main[s] * mw + ((1 - w) * old[s] + w * new[s]) * dw) / (mw + dw)  # noqa: E731
    curve = {w: score(mix("val", w), y["val"]) for w in GRID}
    w = max(GRID, key=lambda g: (curve[g]["bal_acc"], curve[g]["macro_f1"]))
    base = curve[0.0]
    adopt = w > 0 and curve[w]["bal_acc"] > base["bal_acc"] and curve[w]["macro_f1"] > base["macro_f1"]
    out = {"weight_new": w, "adopt": bool(adopt), "val_curve": {str(g): v for g, v in curve.items()},
           "val_before": base, "val_after": curve[w],
           "test_before": score(mix("test", 0.0), y["test"]), "test_after": score(mix("test", w), y["test"]),
           "note": "EfficientNet-B0 + DINOv2 mix with models/ensemble.json weights; CLIP/PanDerm not included"}
    print(json.dumps({k: out[k] for k in ("weight_new", "adopt", "val_before", "val_after", "test_before", "test_after")}, indent=1))
    if not (a.apply and adopt):
        return
    (ROOT / "results" / "isic2019_dino.json").write_text(json.dumps(out, indent=2) + "\n")
    for f in ("dino_classifier.pth", "probs_val.npy", "probs_test.npy"):
        shutil.copy2(d / f, d / f"{f}.prev")
    packed = torch.load(d / "dino_classifier.pth", map_location="cpu", weights_only=False)
    head = torch.load(a.new_dir / "head.pth", map_location="cpu", weights_only=False)
    packed["extra_heads"] = [{"state_dict": head["state_dict"], "weight": w, "trained_on": "ISIC 2019 (HAM10000 holdout excluded)",
                              "val": head.get("val")}]
    torch.save(packed, d / "dino_classifier.pth")
    for s in ("val", "test"):
        np.save(d / f"probs_{s}.npy", ((1 - w) * old[s] + w * new[s]).astype(np.float32))
    print(f"adopted with weight {w}")


if __name__ == "__main__":
    main()
