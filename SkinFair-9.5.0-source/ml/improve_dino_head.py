"""Retrain the DINOv2 member's classifier head with a more robust recipe and keep it only if it helps.

Same architecture as ml/train_dino_head.py (so ONNX export and the app are unchanged), trained on the cached
features (data/cache/dino_*.npy, 4 augmented views per training image). Variants:
  base     the original recipe (best single epoch on validation)
  swa      stochastic weight averaging over the last third of training (no epoch picking on validation)
  swa_w75  SWA + stronger rare-class weighting (inverse frequency ** 0.75)
  swa_mix  SWA + feature mixup (alpha 0.2)
The variant is chosen by the validation score of the deployed ENSEMBLE (EfficientNet + this head, same weights
and temperature as models/ensemble.json); the test split is only reported. The new head is written into
models/dino/dino_classifier.pth only if the ensemble's validation balanced accuracy and macro-F1 both improve.

    python ml/improve_dino_head.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn.functional as F
from sklearn.metrics import balanced_accuracy_score, f1_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from train_dino_head import Head, head_probs  # noqa: E402

VIEWS = 4


def score(p, y):
    pred = p.argmax(1)
    return {"acc": round(float((pred == y).mean()), 4), "bal_acc": round(float(balanced_accuracy_score(y, pred)), 4),
            "macro_f1": round(float(f1_score(y, pred, average="macro")), 4)}


def temper(p, t):
    q = np.power(np.clip(p, 1e-12, 1), 1.0 / t)
    return q / q.sum(1, keepdims=True)


def train(xtr, ytr, xv, yv, *, epochs=90, wpow=0.5, mixup=0.0, swa=True, seed=0):
    torch.manual_seed(seed)
    k = len(config.CLASSES)
    counts = np.bincount(ytr, minlength=k)
    w = torch.tensor((counts.max() / counts) ** wpow, dtype=torch.float32)
    head = Head(xtr.shape[-1], k)
    bs = 128
    opt = torch.optim.AdamW(head.parameters(), lr=1e-3, weight_decay=0.05)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 1e-3, total_steps=epochs * -(-len(ytr) // bs))
    x_t, y_t = torch.from_numpy(xtr).float(), torch.from_numpy(ytr)
    avg, n_avg, best = None, 0, None
    for ep in range(1, epochs + 1):
        head.train()
        perm = torch.randperm(len(ytr))
        view = torch.randint(0, VIEWS, (len(ytr),))
        for s in range(0, len(ytr), bs):
            idx = perm[s:s + bs]
            xb, yb = x_t[idx, view[idx]], y_t[idx]
            if mixup:
                lam = float(np.random.beta(mixup, mixup))
                j = torch.randperm(len(idx))
                out = head(lam * xb + (1 - lam) * xb[j])
                loss = lam * F.cross_entropy(out, yb, weight=w, label_smoothing=0.1) + \
                    (1 - lam) * F.cross_entropy(out, yb[j], weight=w, label_smoothing=0.1)
            else:
                loss = F.cross_entropy(head(xb), yb, weight=w, label_smoothing=0.1)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
        if swa and ep > epochs * 2 // 3:
            sd = head.state_dict()
            avg = {kk: v.clone().float() for kk, v in sd.items()} if avg is None else \
                {kk: avg[kk] + (sd[kk].float() - avg[kk]) / (n_avg + 1) for kk in avg}
            n_avg += 1
        elif not swa:
            sc = score(head_probs(head, xv), yv)
            if best is None or sc["macro_f1"] > best[0]:
                best = (sc["macro_f1"], {kk: v.clone() for kk, v in head.state_dict().items()})
    head.load_state_dict(avg if swa else best[1])
    return head


def main() -> None:
    torch.set_num_threads(4)
    np.random.seed(0)
    y = {s: pd.read_csv(config.SPLIT_DIR / f"{s}.csv")["label"].to_numpy() for s in ("train", "val", "test")}
    x = {s: np.load(config.CACHE_DIR / f"dino_{s}.npy").astype(np.float32) for s in ("train", "val", "test")}
    main_p = {s: np.load(config.MODELS_DIR / "balanced" / f"probs_{s}.npy") for s in ("val", "test")}
    ens = json.loads((config.MODELS_DIR / "ensemble.json").read_text())
    wm, wd, T = ens["main_weight"], ens["members"][0]["weight"], ens["temperature"]

    def ensemble(s, dino):
        return temper((wm * main_p[s] + wd * dino) / (wm + wd), T)

    current = {s: np.load(config.MODELS_DIR / "dino" / f"probs_{s}.npy") for s in ("val", "test")}
    results = {"current": {"head_val": score(current["val"], y["val"]), "ens_val": score(ensemble("val", current["val"]), y["val"]),
                           "ens_test": score(ensemble("test", current["test"]), y["test"])}}
    print("current", results["current"], flush=True)
    variants = {"base": dict(epochs=60, swa=False), "swa": dict(), "swa_w75": dict(wpow=0.75), "swa_mix": dict(mixup=0.2)}
    heads = {}
    for name, kw in variants.items():
        h = train(x["train"], y["train"], x["val"], y["val"], **kw)
        pv, pt = head_probs(h, x["val"]), head_probs(h, x["test"])
        heads[name] = (h, pv, pt)
        results[name] = {"head_val": score(pv, y["val"]), "ens_val": score(ensemble("val", pv), y["val"]),
                         "ens_test": score(ensemble("test", pt), y["test"])}
        print(name, results[name], flush=True)

    cur = results["current"]["ens_val"]
    cand = [n for n in variants if results[n]["ens_val"]["bal_acc"] > cur["bal_acc"] and results[n]["ens_val"]["macro_f1"] > cur["macro_f1"]]
    chosen = max(cand, key=lambda n: results[n]["ens_val"]["bal_acc"] + results[n]["ens_val"]["macro_f1"]) if cand else None
    results["chosen"] = chosen
    (config.RESULTS_DIR / "dino_head_improvement.json").write_text(json.dumps(results, indent=2))
    print("chosen:", chosen, flush=True)
    if chosen:
        ck_path = config.MODELS_DIR / "dino" / "dino_classifier.pth"
        ck = torch.load(ck_path, map_location="cpu", weights_only=False)
        torch.save(ck, ck_path.with_suffix(".pth.bak"))
        h, pv, pt = heads[chosen]
        ck["state_dict"] = {kk: v.clone() for kk, v in h.state_dict().items()}
        ck["recipe"] = f"improve_dino_head.py:{chosen}"
        ck["val"] = results[chosen]["head_val"]
        torch.save(ck, ck_path)
        np.save(config.MODELS_DIR / "dino" / "probs_val.npy", pv)
        np.save(config.MODELS_DIR / "dino" / "probs_test.npy", pt)
        print("deployed into", ck_path)


if __name__ == "__main__":
    main()
