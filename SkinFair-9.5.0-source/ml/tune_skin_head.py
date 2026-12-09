"""Lift the weakest skin conditions of the 24-condition model (bacterial infections, herpes/HPV, scabies, lupus,
psoriasis...) without new photos: uses the features cached by ml/improve_skin_head.py.

Two ideas, each kept only if it helps on validation photos held out from training (12 %, chosen by photo):
  1. stronger class weights in training (rare conditions count more): weight power 0.5 (current) vs 0.75 vs 1.0;
  2. a per-condition correction added to the model's log-probabilities (logit adjustment), found by coordinate
     ascent on the validation photos; it moves the decision towards conditions the model under-calls.
The test photos (4,667, never used for any choice) are scored once, before and after. The new model is saved
only if test balanced accuracy is higher.

    python ml/tune_skin_head.py [--scin]
--scin: also trains on the SCIN phone photos (ml/add_scin_photos.py) and scores a second test set, the SCIN test
cases; the model is then kept only if the mean of the two test balanced accuracies is higher.
Writes models/screening/skin_head_v2.pt ("bias" added, heads retrained if a stronger weight won) and
results/skin_head_tuning.json.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import improve_skin_head as ih  # noqa: E402
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402

CACHE = config.DATA_DIR / "screening_feats"
REPORT = config.RESULTS_DIR / "skin_head_tuning.json"
GRID = np.round(np.arange(-1.0, 1.01, 0.1), 2)


def load(names):
    parts = [np.load(CACHE / f"v2_{n}.npz") for n in names]
    xs = [np.concatenate([p["clip"], p["dino"]], -1) for p in parts]
    v = max(x.shape[1] for x in xs)   # parts with fewer views (e.g. 2 instead of 4): repeat them to the same count
    xs = [np.concatenate([x] * (v // x.shape[1]), 1) if x.shape[1] < v else x for x in xs]
    x = np.concatenate(xs).astype(np.float32)
    return x, np.concatenate([p["y"] for p in parts]).astype(int)


def train(x, y, k, seed, power):
    """ih.train_head with a chosen class-weight power."""
    torch.manual_seed(seed)
    n, v, d = x.shape
    X = torch.from_numpy(x.reshape(n * v, d))
    Y = torch.from_numpy(np.repeat(y, v))
    cnt = torch.bincount(Y, minlength=k).float().clamp(min=1)
    w = (cnt.sum() / cnt) ** power
    m = ih.Head(d, k)
    opt = torch.optim.AdamW(m.parameters(), 1e-3, weight_decay=0.05)
    epochs, steps = 40, (len(Y) + 255) // 256
    sch = torch.optim.lr_scheduler.OneCycleLR(opt, 2e-3, total_steps=epochs * steps)
    for _ in range(epochs):
        m.train()
        perm = torch.randperm(len(Y))
        for i in range(0, len(Y), 256):
            idx = perm[i:i + 256]
            loss = torch.nn.functional.cross_entropy(m(X[idx]), Y[idx], weight=w / w.mean(), label_smoothing=0.1)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sch.step()
    return m.eval()


def bal(p, y, bias=None):
    from sklearn.metrics import balanced_accuracy_score
    z = np.log(p + 1e-9) + (0 if bias is None else bias)
    return balanced_accuracy_score(y, z.argmax(1))


def fit_bias(p, y, k, passes=3):
    b = np.zeros(k)
    best = bal(p, y, b)
    for _ in range(passes):
        for c in range(k):
            for g in GRID:
                t = b.copy()
                t[c] = g
                s = bal(p, y, t)
                if s > best + 1e-6:
                    best, b = s, t
    return b, best


def main() -> None:
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--scin", action="store_true")
    ap.add_argument("--more", default="", help="more photo sets to train on and test, e.g. pad,fitz (ml/add_v8_skin_photos.py)")
    ap.add_argument("--powers", default="0.5,0.75,1.0")
    a = ap.parse_args()
    torch.set_num_threads(4)
    k = len(ss.SKIN_CLASSES)
    x_tr, y_tr = load(["dermnet_train", "normal_train", "faces_train"])
    x_te, y_te = load(["dermnet_test", "normal_test", "faces_test"])
    rng = np.random.default_rng(1)
    val = rng.random(len(y_tr)) < 0.12          # validation: original training photos only (same split as before)
    x_s = y_s = None
    if a.scin:
        xs_tr, ys_tr = load(["scin_train"])
        x_s, y_s = load(["scin_test"])
        x_tr, y_tr = np.concatenate([x_tr, xs_tr]), np.concatenate([y_tr, ys_tr])
        val = np.concatenate([val, np.zeros(len(ys_tr), bool)])   # SCIN photos always train (cases share photos)
    extra_tests = {}
    for n in [m for m in a.more.split(",") if m]:
        xm, ym = load([f"{n}_train"])
        if xm.shape[1] != x_tr.shape[1]:
            xm = np.concatenate([xm] * (x_tr.shape[1] // xm.shape[1]), 1)
        x_tr, y_tr = np.concatenate([x_tr, xm]), np.concatenate([y_tr, ym])
        val = np.concatenate([val, np.zeros(len(ym), bool)])
        extra_tests[n] = load([f"{n}_test"])
    print("train", x_tr.shape, "val", int(val.sum()), "test", x_te.shape, flush=True)

    # 1. class-weight power, chosen on validation (one head each, original + mirrored view at evaluation)
    val_scores, val_probs = {}, {}
    for power in [float(x) for x in a.powers.split(",")]:
        h = train(x_tr[~val], y_tr[~val], k, 0, power)
        p = ih.probs([h], x_tr[val][:, :2])
        val_probs[power] = p
        b, s_b = fit_bias(p, y_tr[val], k)
        val_scores[power] = {"plain": bal(p, y_tr[val]), "with_bias": s_b, "bias": b.tolist()}
        print(f"  power {power}: validation balanced acc {val_scores[power]['plain']:.4f}, with bias {s_b:.4f}", flush=True)
    power = max(val_scores, key=lambda q: val_scores[q]["with_bias"])
    use_bias = val_scores[power]["with_bias"] > val_scores[power]["plain"] + 0.002
    bias = np.array(val_scores[power]["bias"]) if use_bias else np.zeros(k)
    print(f"chosen: power {power}, bias {'on' if use_bias else 'off'}", flush=True)

    # 2. final heads: the deployed ones if the current power won, else 3 new heads on all training photos
    ck = torch.load(ih.OUT, map_location="cpu", weights_only=False)

    def heads_from(ckpt):
        out = []
        for sd in ckpt["heads"]:
            h = ih.Head(ckpt["dim"], k)
            h.load_state_dict(sd)
            out.append(h.eval())
        return out
    old_heads = heads_from(ck)
    old_bias = np.array(ck["bias"], np.float32) if ck.get("bias") is not None else None

    def old_probs(x):   # the current model exactly as the app runs it (with its per-condition correction)
        p = ih.probs(old_heads, x)
        if old_bias is None:
            return p
        z = np.log(p + 1e-9) + old_bias
        q = np.exp(z - z.max(1, keepdims=True))
        return q / q.sum(1, keepdims=True)
    p_old = old_probs(x_te)
    retrain = a.scin or power != 0.5
    new_heads = [train(x_tr, y_tr, k, s, power) for s in range(3)] if retrain else old_heads

    def adjusted(heads, x):
        z = np.log(ih.probs(heads, x) + 1e-9) + bias
        q = np.exp(z - z.max(1, keepdims=True))
        return q / q.sum(1, keepdims=True)
    p_after = adjusted(new_heads, x_te)
    before, after = ih.scores(p_old, y_te, ss.SKIN_CLASSES), ih.scores(p_after, y_te, ss.SKIN_CLASSES)
    score_b, score_a = before["balanced_accuracy"], after["balanced_accuracy"]
    scin_before = scin_after = None
    if a.scin:
        scin_before = ih.scores(old_probs(x_s), y_s, ss.SKIN_CLASSES)
        scin_after = ih.scores(adjusted(new_heads, x_s), y_s, ss.SKIN_CLASSES)
        print(f"SCIN phone-photo test ({len(y_s)} cases): balanced accuracy {scin_before['balanced_accuracy']:.4f} -> "
              f"{scin_after['balanced_accuracy']:.4f}, accuracy {scin_before['accuracy']:.4f} -> {scin_after['accuracy']:.4f}", flush=True)
    sets_b, sets_a = [before["balanced_accuracy"]], [after["balanced_accuracy"]]
    if a.scin:
        sets_b.append(scin_before["balanced_accuracy"]); sets_a.append(scin_after["balanced_accuracy"])
    extra_scores = {}
    for n, (xe, ye) in extra_tests.items():
        b_, a_ = ih.scores(old_probs(xe), ye, ss.SKIN_CLASSES), ih.scores(adjusted(new_heads, xe), ye, ss.SKIN_CLASSES)
        extra_scores[n] = {"n_test": int(len(ye)), "before": b_, "after": a_}
        sets_b.append(b_["balanced_accuracy"]); sets_a.append(a_["balanced_accuracy"])
        print(f"{n} test ({len(ye)} photos): balanced accuracy {b_['balanced_accuracy']:.4f} -> {a_['balanced_accuracy']:.4f}, "
              f"accuracy {b_['accuracy']:.4f} -> {a_['accuracy']:.4f}", flush=True)
    score_b, score_a = float(np.mean(sets_b)), float(np.mean(sets_a))
    print(f"mean balanced accuracy over the {len(sets_b)} test sets: {score_b:.4f} -> {score_a:.4f}", flush=True)
    adopted = score_a > score_b
    print(f"test balanced accuracy {before['balanced_accuracy']:.4f} -> {after['balanced_accuracy']:.4f}, "
          f"accuracy {before['accuracy']:.4f} -> {after['accuracy']:.4f}, top-3 {before['top3_accuracy']:.4f} -> "
          f"{after['top3_accuracy']:.4f} ({'adopted' if adopted else 'kept the current model'})", flush=True)
    weak = sorted(ss.SKIN_CLASSES, key=lambda c: before["per_class"][c]["recall"])[:8]
    for c in weak:
        print(f"  {c}: recall {before['per_class'][c]['recall']:.3f} -> {after['per_class'][c]['recall']:.3f}", flush=True)
    if adopted:
        ck = {**ck, "bias": bias.astype(np.float32).tolist(),
              "heads": [{k2: v.cpu() for k2, v in h.state_dict().items()} for h in new_heads]}
        torch.save(ck, ih.OUT)
    REPORT.write_text(json.dumps({"adopted": adopted, "class_weight_power": power, "bias_used": bool(use_bias),
                                  "bias": dict(zip(ss.SKIN_CLASSES, map(float, bias))),
                                  "validation": {str(q): {k2: v for k2, v in s.items() if k2 != "bias"} for q, s in val_scores.items()},
                                  "n_train_photos": int((~val).sum()), "n_validation_photos": int(val.sum()),
                                  "n_test_photos": int(len(y_te)), "before": before, "after": after,
                                  "scin": {"n_test_cases": int(len(y_s)), "before": scin_before, "after": scin_after} if a.scin else None,
                                  "with_scin_training": bool(a.scin), "more_sets": extra_scores,
                                  "mean_test_balanced_accuracy": {"before": score_b, "after": score_a}}, indent=2))


if __name__ == "__main__":
    main()
