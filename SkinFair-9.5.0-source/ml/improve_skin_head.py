"""Stronger skin-condition model for clinical (phone) photos: acne, ringworm, warts, eczema, ... (24 classes).

The original head (ml/skin_screening.py) is a small MLP on one CLIP ViT-B/32 embedding per photo. This script
trains a better one, on the same data and the same test split, and adopts it only if it is better:

  * features from two frozen models: CLIP ViT-B/32 (512) and DINOv2 ViT-S/14 (768, the backbone already
    bundled with the app in models/dino/dino_classifier.pth), joined into one 1,280-number description;
  * training on several views of every photo (original, mirrored, two random crops), so the model also
    recognises a condition in a close-up or an off-centre photo;
  * at analysis time the original and mirrored views are averaged (test-time augmentation);
  * an ensemble of 3 MLP heads (different seeds) instead of one.

    python ml/improve_skin_head.py --raw /path/to/raw     # folders made by `skin_screening.py --download`

Writes models/screening/skin_head_v2.pt and results/skin_head_v2.json (per-class results, before/after).
"""
from __future__ import annotations

import argparse
import glob
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402

OUT = config.MODELS_DIR / "screening" / "skin_head_v2.pt"
REPORT = config.RESULTS_DIR / "skin_head_v2.json"
IMNET_MEAN = torch.tensor(config.IMAGENET_MEAN).view(1, 3, 1, 1)
IMNET_STD = torch.tensor(config.IMAGENET_STD).view(1, 3, 1, 1)


def load_dino_backbone():
    from train_dino_head import load_dino
    return load_dino(config.MODELS_DIR / "dino" / "dino_classifier.pth").backbone.eval()


@torch.inference_mode()
def dino_embed(backbone, u8: np.ndarray) -> np.ndarray:
    """u8 (B, 224, 224, 3) -> (B, 768) = [CLS, mean patch token], L2-normalised."""
    from train_dino_head import embed
    x = torch.from_numpy(np.ascontiguousarray(u8)).permute(0, 3, 1, 2).float() / 255
    e = embed(backbone, (x - IMNET_MEAN) / IMNET_STD)
    return torch.nn.functional.normalize(e.float(), dim=-1).numpy().astype(np.float32)


def views(img: Image.Image, train: bool, rng: np.random.Generator) -> list[np.ndarray]:
    base = ss.ClipEncoder.prep(img)
    out = [base, base[:, ::-1]]
    if train:
        w, h = img.size
        for _ in range(2):
            s = rng.uniform(0.55, 0.85)
            cw, ch = int(w * s), int(h * s)
            x, y = int(rng.integers(0, w - cw + 1)), int(rng.integers(0, h - ch + 1))
            out.append(ss.ClipEncoder.prep(img.crop((x, y, x + cw, y + ch))))
    return [np.ascontiguousarray(v) for v in out]


def extract(name: str, stream, n_hint: int, train: bool, clip, dino, cache: Path, bs: int = 24,
            limit: int | None = None, every: int = 1):
    """limit: stop after this many photos; every: take every n-th photo (a quick, still balanced sample)."""
    f = cache / f"v2_{name}.npz"
    if f.exists():
        d = np.load(f)
        return d["clip"], d["dino"], d["y"]
    nv = 4 if train else 2
    C, D, Y, buf, lab = [], [], [], [], []
    part = cache / f"v2_{name}.part.npz"     # saved every 600 photos, so a restart resumes instead of starting over
    skip = 0
    if part.exists():
        d = np.load(part)
        C, D, Y = [d["clip"]], [d["dino"]], list(d["y"])
        skip = int(d["seen"])
        print(f"  {name}: resuming after {skip} photos", flush=True)
    seen = 0
    t0, start = time.time(), len(Y)
    if limit and skip >= limit:
        stream = iter(())

    def flush():
        arr = np.stack([v for vs in buf for v in vs])
        C.append(clip.encode(arr).reshape(len(buf), nv, -1))
        D.append(dino_embed(dino, arr).reshape(len(buf), nv, -1))
        Y.extend(lab)
        buf.clear()
        lab.clear()

    for img, y in stream:
        seen += 1
        if seen <= skip or (seen - 1) % every:
            continue
        if limit and seen > limit:
            break
        try:
            buf.append(views(img.convert("RGB"), train, np.random.default_rng(seen)))
            lab.append(y)
        except Exception:  # noqa: BLE001 corrupt image
            continue
        if len(buf) == bs:
            flush()
            done = len(Y)
            if done % (bs * 25) == 0:
                el = time.time() - t0
                print(f"  {name}: {done}/{n_hint}  {el / (done - start) * (n_hint - done) / 60:.1f} min left", flush=True)
                np.savez(part, clip=np.concatenate(C), dino=np.concatenate(D), y=np.array(Y), seen=seen)
    if buf:
        flush()
    c, d, y = np.concatenate(C).astype(np.float16), np.concatenate(D).astype(np.float16), np.array(Y)
    np.savez(f, clip=c, dino=d, y=y)
    part.unlink(missing_ok=True)
    print(f"  {name}: {len(y)} done in {(time.time() - t0) / 60:.1f} min", flush=True)
    return c, d, y


class Head(torch.nn.Module):
    def __init__(self, dim: int, k: int, hidden: int = 1536, drop: float = 0.5):
        super().__init__()
        self.net = torch.nn.Sequential(torch.nn.LayerNorm(dim), torch.nn.Dropout(0.15), torch.nn.Linear(dim, hidden),
                                       torch.nn.GELU(), torch.nn.Dropout(drop), torch.nn.Linear(hidden, k))

    def forward(self, x):
        return self.net(x)


def train_head(x: np.ndarray, y: np.ndarray, k: int, seed: int, epochs: int = 40) -> Head:
    """x: (N, V, D) training views; every view is a training example."""
    torch.manual_seed(seed)
    n, v, d = x.shape
    X = torch.from_numpy(x.reshape(n * v, d).astype(np.float32))
    Y = torch.from_numpy(np.repeat(y, v))
    cnt = torch.bincount(Y, minlength=k).float().clamp(min=1)
    w = (cnt.sum() / cnt) ** 0.5
    m = Head(d, k)
    opt = torch.optim.AdamW(m.parameters(), 1e-3, weight_decay=0.05)
    steps = (len(Y) + 255) // 256
    sch = torch.optim.lr_scheduler.OneCycleLR(opt, 2e-3, total_steps=epochs * steps)
    for ep in range(epochs):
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


@torch.no_grad()
def probs(heads: list[Head], x: np.ndarray) -> np.ndarray:
    """x: (N, V, D) -> mean softmax over heads and views."""
    n, v, d = x.shape
    X = torch.from_numpy(x.reshape(n * v, d).astype(np.float32))
    return np.mean([h(X).softmax(-1).view(n, v, -1).mean(1).numpy() for h in heads], 0)


def scores(p: np.ndarray, y: np.ndarray, classes: list[str]) -> dict:
    from sklearn.metrics import balanced_accuracy_score, classification_report
    pred = p.argmax(1)
    rep = classification_report(y, pred, labels=list(range(len(classes))), target_names=classes, output_dict=True, zero_division=0)
    return {"accuracy": float((pred == y).mean()), "balanced_accuracy": float(balanced_accuracy_score(y, pred)),
            "top3_accuracy": float((np.argsort(-p, 1)[:, :3] == y[:, None]).any(1).mean()),
            "per_class": {c: {k: round(float(rep[c][k]), 4) for k in ("precision", "recall", "f1-score", "support")} for c in classes}}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", type=Path, required=True)
    ap.add_argument("--cache", type=Path, default=config.DATA_DIR / "screening_feats")
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--quick", action="store_true", help="fewer photos: the DermNet training photos read so far, "
                    "every 5th test photo, fewer healthy-skin and face photos, CLIP+DINOv2 without the feature-set check")
    a = ap.parse_args()
    torch.set_num_threads(a.threads)
    a.cache.mkdir(parents=True, exist_ok=True)
    clip, dino = ss.ClipEncoder(), load_dino_backbone()
    raw = a.raw
    dn = raw / "dermnet"
    H = len(ss.DERMNET_CLASSES)
    q = a.quick
    tr = extract("dermnet_train", ss.iter_parquet(sorted(dn.glob("train-*.parquet")), "label"), 15557, True, clip, dino, a.cache,
                 limit=11400 if q else None)
    te = extract("dermnet_test", ss.iter_parquet([dn / "test-00000-of-00001.parquet"], "label"), 4002, False, clip, dino, a.cache,
                 every=5 if q else 1)
    files = sorted(glob.glob(str(raw / "normal" / "*" / "Normal" / "*")))
    ntr = extract("normal_train", ((Image.open(f), H) for f in files if "/test/" not in f), len(files), True, clip, dino, a.cache,
                  every=4 if q else 1)
    nte = extract("normal_test", ((Image.open(f), H) for f in files if "/test/" in f), len(files), False, clip, dino, a.cache,
                  every=3 if q else 1)
    faces = list(ss.iter_parquet([raw / "celeba" / "train0.parquet"], None, limit=2000))
    ftr = extract("faces_train", ((im, H) for im, _ in faces[:300 if q else 700]), 700, True, clip, dino, a.cache)
    fte = extract("faces_test", ((im, H) for im, _ in faces[1500:1650 if q else 2000]), 500, False, clip, dino, a.cache)

    def join(parts, idx):
        return np.concatenate([p[idx] for p in parts])
    y_tr = np.concatenate([tr[2], ntr[2], ftr[2]]).astype(int)
    y_te = np.concatenate([te[2], nte[2], fte[2]]).astype(int)
    C_tr, D_tr = join([tr, ntr, ftr], 0), join([tr, ntr, ftr], 1)
    C_te, D_te = join([te, nte, fte], 0), join([te, nte, fte], 1)
    k = len(ss.SKIN_CLASSES)
    print("train", C_tr.shape, D_tr.shape, "test", C_te.shape, flush=True)

    # before: the head the app uses now, on the same test photos (original view only)
    old = ss.SkinScreener(ss.CKPT)
    with torch.no_grad():
        p_old = old.skin_mlp(torch.from_numpy(C_te[:, 0].astype(np.float32))).softmax(-1).numpy()
    results = {"before (CLIP, 1 view, 1 head)": scores(p_old, y_te, ss.SKIN_CLASSES)}

    # validation split from training photos (by photo, not by view) to choose the feature set
    rng = np.random.default_rng(1)
    val = rng.random(len(y_tr)) < 0.12
    cands = {"clip": (C_tr, C_te), "clip+dino": (np.concatenate([C_tr, D_tr], -1), np.concatenate([C_te, D_te], -1))}
    val_scores = {}
    for name, (xtr, _) in cands.items():
        if q and name != "clip+dino":
            continue
        h = train_head(xtr[~val], y_tr[~val], k, seed=0)
        val_scores[name] = scores(probs([h], xtr[val][:, :2]), y_tr[val], ss.SKIN_CLASSES)["balanced_accuracy"]
        print(f"  validation {name}: balanced acc {val_scores[name]:.4f}", flush=True)
    best = max(val_scores, key=val_scores.get)
    xtr, xte = cands[best]
    heads = [train_head(xtr, y_tr, k, seed=s) for s in range(3)]
    p_new = probs(heads, xte)
    after = scores(p_new, y_te, ss.SKIN_CLASSES)
    results[f"after ({best}, 2-view TTA, 3 heads)"] = after
    b0, b1 = results["before (CLIP, 1 view, 1 head)"]["balanced_accuracy"], after["balanced_accuracy"]
    adopted = b1 > b0
    print(f"before {b0:.4f} -> after {b1:.4f} ({'adopted' if adopted else 'kept the old head'})", flush=True)
    for c in ("Acne and Rosacea", "Tinea, Ringworm, Candidiasis (Fungal)", "Warts, Molluscum and other Viral Infections", "Eczema"):
        print(f"  {c}: recall {results['before (CLIP, 1 view, 1 head)']['per_class'][c]['recall']:.3f} -> {after['per_class'][c]['recall']:.3f}")
    if adopted:
        torch.save({"features": best, "dim": int(xtr.shape[-1]), "classes": ss.SKIN_CLASSES, "tta": 2,
                    "heads": [{k2: v.cpu() for k2, v in h.state_dict().items()} for h in heads]}, OUT)
    REPORT.write_text(json.dumps({"adopted": adopted, "features": best, "validation_balanced_accuracy": val_scores,
                                  "n_train_photos": int(len(y_tr)), "n_test_photos": int(len(y_te)),
                                  "results": results}, indent=2))


if __name__ == "__main__":
    main()
