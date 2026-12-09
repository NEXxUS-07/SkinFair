"""Combine the new skin-condition head (ml/improve_skin_head.py features: CLIP + DINOv2, multi-view) with the
current one, condition by condition. The new head is used only for conditions it saw enough training photos of.

The blend weight is chosen on a validation split held out from the training photos (12 %, by photo), then the heads
are retrained on all training photos and scored once on the untouched test photos. Saves
models/screening/skin_head_v2.pt (with the per-condition weights) only if it beats the current head on the test.

    python ml/blend_skin_head.py        # after improve_skin_head.py has cached the features
"""
import json
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import improve_skin_head as ih  # noqa: E402
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402

torch.set_num_threads(4)
c = config.DATA_DIR / "screening_feats"


def load(names):
    parts = [np.load(c / f"v2_{n}.npz") for n in names]
    y = np.concatenate([p["y"] for p in parts]).astype(int)
    x = np.concatenate([np.concatenate([p["clip"], p["dino"]], -1) for p in parts])
    return x, y, np.concatenate([p["clip"] for p in parts])


Xtr, ytr, Ctr = load(("dermnet_train", "normal_train", "faces_train"))
Xte, yte, Cte = load(("dermnet_test", "normal_test", "faces_test"))
k = len(ss.SKIN_CLASSES)
cnt = np.bincount(ytr, minlength=k)
ok = cnt >= 0.6 * np.median(cnt[cnt > 0])          # conditions the new head saw enough photos of
print("train photos", len(ytr), "test photos", len(yte), "conditions blended", int(ok.sum()), flush=True)
old = ss.SkinScreener(ss.CKPT)


def old_probs(C):
    with torch.no_grad():
        return old.skin_mlp(torch.from_numpy(C[:, 0].astype(np.float32))).softmax(-1).numpy()


def blend(p_old, p_new, w):
    wc = np.where(ok, w, 0.0)
    p = p_old * (1 - wc) + p_new * wc
    return p / p.sum(1, keepdims=True)


GRID = (0, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1.0)
# 1. choose the weight on validation photos held out from training
rng = np.random.default_rng(1)
val = rng.random(len(ytr)) < 0.12
hv = [ih.train_head(Xtr[~val], ytr[~val], k, seed=s) for s in range(2)]
pv_new, pv_old = ih.probs(hv, Xtr[val][:, :2]), old_probs(Ctr[val])
val_scores = {w: ih.scores(blend(pv_old, pv_new, w), ytr[val], ss.SKIN_CLASSES)["balanced_accuracy"] for w in GRID}
best = max(val_scores, key=val_scores.get)
print("validation", {w: round(v, 4) for w, v in val_scores.items()}, "-> weight", best, flush=True)
# 2. final heads on all training photos, scored once on the test photos
heads = [ih.train_head(Xtr, ytr, k, seed=s) for s in range(3)]
p_new, p_old = ih.probs(heads, Xte), old_probs(Cte)
before = ih.scores(p_old, yte, ss.SKIN_CLASSES)
after = ih.scores(blend(p_old, p_new, best), yte, ss.SKIN_CLASSES)
print(f"test balanced accuracy {before['balanced_accuracy']:.4f} -> {after['balanced_accuracy']:.4f}, "
      f"accuracy {before['accuracy']:.4f} -> {after['accuracy']:.4f}, top-3 {before['top3_accuracy']:.4f} -> {after['top3_accuracy']:.4f}", flush=True)
for name in ("Acne and Rosacea", "Tinea, Ringworm, Candidiasis (Fungal)", "Warts, Molluscum and other Viral Infections", "Eczema"):
    print(f"  {name}: recall {before['per_class'][name]['recall']:.3f} -> {after['per_class'][name]['recall']:.3f}", flush=True)
adopted = best > 0 and after["balanced_accuracy"] > before["balanced_accuracy"]
if adopted:
    torch.save({"features": "clip+dino", "dim": int(Xtr.shape[-1]), "classes": ss.SKIN_CLASSES, "tta": 2,
                "blend": np.where(ok, best, 0.0).astype(np.float32).tolist(),
                "heads": [{a: b.cpu() for a, b in h.state_dict().items()} for h in heads]}, ih.OUT)
json.dump({"adopted": bool(adopted), "mode": "blend with the current head per condition", "blend_weight": best,
           "weight_chosen_on": "validation photos held out from training (12 %)", "validation_balanced_accuracy": val_scores,
           "conditions_blended": [n for n, o in zip(ss.SKIN_CLASSES, ok) if o], "n_train_photos": int(len(ytr)),
           "n_test_photos": int(len(yte)), "before": before, "after": after}, open(ih.REPORT, "w"), indent=2)
print("adopted" if adopted else "kept the current model", flush=True)
