"""Adopt the DINOv2 head retrained on ISIC 2019 only if it beats the deployed one.

Compares, on the HAM10000 VALIDATION split, the deployed EfficientNet + DINOv2 mix (models/ensemble.json weights)
with the deployed head and with the new one (NEW_DIR/head.pth and probs_{val,test}.npy written by
ml/train_dino_head.py run with DATA_DIR pointing at the ISIC 2019 splits). The new head is adopted only if
validation balanced accuracy AND macro-F1 both improve; then models/dino/{dino_classifier.pth, head.pth,
probs_*.npy} are replaced (the old files are kept as *.prev) and the melanoma threshold must be re-tuned
(ml/tune_melanoma.py --apply). The TEST split is reported once, never used to decide.

    python ml/adopt_isic2019_dino.py NEW_DIR [--apply]
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import balanced_accuracy_score, f1_score, recall_score

ROOT = Path(__file__).resolve().parents[1]
CLASSES = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]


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
    ens = json.loads((ROOT / "models" / "ensemble.json").read_text())
    mw = float(ens.get("main_weight", 1.0))
    dw = {m.get("type"): float(m["weight"]) for m in ens["members"]}["dino"]
    h = pd.read_csv(ROOT / "ml" / "notebooks" / "ham10000_holdout.csv")
    out = {}
    for s in ("val", "test"):
        y = h[h["split"] == s]["dx"].map({c: i for i, c in enumerate(CLASSES)}).to_numpy()
        main = np.load(ROOT / "models" / "balanced" / f"probs_{s}.npy")
        old = np.load(ROOT / "models" / "dino" / f"probs_{s}.npy")
        new = np.load(a.new_dir / f"probs_{s}.npy")
        out[s] = {"dino_old": score(old, y), "dino_new": score(new, y),
                  "mix_old": score((main * mw + old * dw) / (mw + dw), y), "mix_new": score((main * mw + new * dw) / (mw + dw), y)}
    v = out["val"]
    better = v["mix_new"]["bal_acc"] > v["mix_old"]["bal_acc"] and v["mix_new"]["macro_f1"] > v["mix_old"]["macro_f1"]
    out["adopt"] = bool(better)
    print(json.dumps(out, indent=2))
    (ROOT / "results" / "isic2019_dino.json").write_text(json.dumps(out, indent=2) + "\n")
    if a.apply and better:
        d = ROOT / "models" / "dino"
        for f in ("dino_classifier.pth", "head.pth", "probs_val.npy", "probs_test.npy"):
            if (d / f).exists():
                shutil.copy2(d / f, d / f"{f}.prev")
        packed = torch.load(d / "dino_classifier.pth", map_location="cpu", weights_only=False)
        head = torch.load(a.new_dir / "head.pth", map_location="cpu", weights_only=False)
        sd = packed["state_dict"]   # the head; the frozen backbone is in packed["backbone_state"]
        n = 0
        for k, t in head["state_dict"].items():
            assert k in sd and sd[k].shape == t.shape, f"head layout changed: {k}"
            sd[k] = t
            n += 1
        packed["val"], packed["epoch"] = head.get("val"), head.get("epoch")
        torch.save(packed, d / "dino_classifier.pth")
        for f in ("head.pth", "probs_val.npy", "probs_test.npy"):
            shutil.copy2(a.new_dir / f, d / f)
        print(f"adopted: {n} head tensors replaced in models/dino/dino_classifier.pth")
    elif a.apply:
        print("not adopted: the deployed head stays")


if __name__ == "__main__":
    main()
