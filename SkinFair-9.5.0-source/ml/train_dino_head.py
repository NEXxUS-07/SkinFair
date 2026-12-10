"""Second, architecturally different classifier for the ensemble: frozen DINOv2 ViT-S/14 + MLP head.

Fine-tuning the EfficientNet for longer overfits; averaging it with near-copies of itself adds little.
A self-supervised vision transformer makes *different* mistakes, which is what an ensemble needs.

1. Extract DINOv2 features (CLS + mean patch token) for 4 views per image
   (train: random augmentations, val/test: the same 4 flips used for TTA). Cached to data/cache/.
2. Train an MLP head on the train features (one random view per image per epoch, weighted CE).
3. Select the epoch on validation macro-F1, save models/dino/head.pth and val/test probabilities.

    python ml/train_dino_head.py            # ~30 min on a 4-core CPU (feature extraction dominates)
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F
from sklearn.metrics import balanced_accuracy_score, f1_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

BACKBONE = "vit_small_patch14_dinov2.lvd142m"
SIZE = 224
VIEWS = 4
OUT = config.MODELS_DIR / "dino"
MEAN = torch.tensor(config.IMAGENET_MEAN).view(1, 3, 1, 1)
STD = torch.tensor(config.IMAGENET_STD).view(1, 3, 1, 1)


def load_backbone():
    import timm
    return timm.create_model(BACKBONE, pretrained=True, num_classes=0, img_size=SIZE).eval()


def embed(backbone, x: torch.Tensor) -> torch.Tensor:
    """x: normalised (B,3,SIZE,SIZE) → (B, 2·D) = [CLS, mean of patch tokens]."""
    tok = backbone.forward_features(x)
    return torch.cat([tok[:, 0], tok[:, backbone.num_prefix_tokens:].mean(1)], -1)


def to_tensor(u8: np.ndarray) -> torch.Tensor:
    x = torch.from_numpy(np.ascontiguousarray(u8)).permute(0, 3, 1, 2).float() / 255
    return F.interpolate(x, size=SIZE, mode="bilinear", antialias=True, align_corners=False)


def tta_views(x: torch.Tensor) -> list[torch.Tensor]:
    return [x, x.flip(-1), x.flip(-2), x.flip(-1).flip(-2)]


def aug_view(x: torch.Tensor, g: torch.Generator) -> torch.Tensor:
    """Random resized crop (scale 0.6–1), flips, rot90 and mild brightness/contrast jitter."""
    out = []
    n = x.shape[-1]
    for im in x:
        s = float(torch.empty(1).uniform_(0.6, 1.0, generator=g)) ** 0.5
        c = max(int(n * s), 32)
        i, j = (int(torch.randint(0, n - c + 1, (1,), generator=g)) for _ in range(2))
        im = F.interpolate(im[None, :, i:i + c, j:j + c], size=n, mode="bilinear", align_corners=False)[0]
        if torch.rand(1, generator=g) < 0.5:
            im = im.flip(-1)
        if torch.rand(1, generator=g) < 0.5:
            im = im.flip(-2)
        im = torch.rot90(im, int(torch.randint(0, 4, (1,), generator=g)), (-2, -1))
        b, k = torch.empty(2).uniform_(0.85, 1.15, generator=g)
        im = ((im - im.mean()) * k + im.mean()) * b
        out.append(im.clamp(0, 1))
    return torch.stack(out)


@torch.inference_mode()
def extract(backbone, split: str, train: bool) -> np.ndarray:
    path = config.CACHE_DIR / f"dino_{split}.npy"
    if path.exists():
        return np.load(path)
    cache = np.load(config.CACHE_DIR / f"{split}_{config.CACHE_SIZE}.npy", mmap_mode="r")
    g = torch.Generator().manual_seed(0)
    feats = []
    t0 = time.time()
    for s in range(0, len(cache), 32):
        x = to_tensor(cache[s:s + 32])
        views = [aug_view(x, g) for _ in range(VIEWS)] if train else tta_views(x)
        f = embed(backbone, (torch.cat(views) - MEAN) / STD)
        feats.append(f.view(VIEWS, len(x), -1).transpose(0, 1).half().numpy())
        if s % 640 == 0:
            done = s + len(x)
            print(f"  {split}: {done}/{len(cache)}  {(time.time() - t0) / done * (len(cache) - done) / 60:.1f} min left", flush=True)
    feats = np.concatenate(feats)
    np.save(path, feats)
    return feats


class Head(nn.Module):
    def __init__(self, d: int, k: int, hidden: int = 1024, p: float = 0.4):
        super().__init__()
        self.net = nn.Sequential(nn.LayerNorm(d), nn.Dropout(0.1), nn.Linear(d, hidden), nn.GELU(),
                                 nn.Dropout(p), nn.Linear(hidden, k))

    def forward(self, x):
        return self.net(x)


class BlendHead(nn.Module):
    """Several heads on the same DINOv2 features, mixed by probability: log(sum_i w_i softmax(head_i(x))).
    The softmax of the output is exactly that mixture, so the app, TTA and the ONNX export are unchanged."""

    def __init__(self, heads: list, weights: list):
        super().__init__()
        self.heads = nn.ModuleList(heads)
        self.register_buffer("w", torch.tensor(weights, dtype=torch.float32))

    def forward(self, x):
        p = sum(w * h(x).softmax(-1) for w, h in zip(self.w, self.heads))
        return torch.log(p.clamp_min(1e-8))


class DinoClassifier(nn.Module):
    """Backbone + head as one module: normalised (B,3,224,224) → logits, so predict_tta works unchanged."""

    def __init__(self, ckpt: dict, pretrained: bool = True):
        super().__init__()
        import timm
        packed = "backbone_state" in ckpt  # deployed checkpoints carry the backbone weights (works offline)
        self.backbone = timm.create_model(ckpt["backbone"], pretrained=pretrained and not packed, num_classes=0,
                                          img_size=ckpt["img_size"])
        if packed:
            self.backbone.load_state_dict({k: v.float() for k, v in ckpt["backbone_state"].items()})
        self.head = Head(ckpt["in_dim"], len(ckpt["classes"]))
        self.head.load_state_dict(ckpt["state_dict"])
        if ckpt.get("extra_heads"):   # 9.7: the HAM10000 head mixed with a head trained on ISIC 2019
            heads, ws = [self.head], [1.0 - sum(float(e["weight"]) for e in ckpt["extra_heads"])]
            for e in ckpt["extra_heads"]:
                h = Head(ckpt["in_dim"], len(ckpt["classes"]))
                h.load_state_dict(e["state_dict"])
                heads.append(h)
                ws.append(float(e["weight"]))
            self.head = BlendHead(heads, ws)
        self.eval()

    def forward(self, x):
        return self.head(embed(self.backbone, x))


def load_dino(path, device: str = "cpu") -> DinoClassifier:
    return DinoClassifier(torch.load(path, map_location="cpu", weights_only=False)).to(device)


def head_probs(head: Head, feats: np.ndarray) -> np.ndarray:
    """Average softmax over the 4 TTA views. feats: (N, 4, D)."""
    head.eval()
    with torch.no_grad():
        x = torch.from_numpy(feats).float()
        return head(x.flatten(0, 1)).softmax(-1).view(len(x), VIEWS, -1).mean(1).numpy()


def score(prob, y):
    pred = prob.argmax(1)
    return {"acc": float((pred == y).mean()), "bal_acc": float(balanced_accuracy_score(y, pred)),
            "macro_f1": float(f1_score(y, pred, average="macro"))}


def main() -> None:
    torch.set_num_threads(4)
    torch.manual_seed(0)
    OUT.mkdir(parents=True, exist_ok=True)
    backbone = load_backbone()
    data = {}
    for split in ("val", "test", "train"):
        df = pd.read_csv(config.SPLIT_DIR / f"{split}.csv")
        data[split] = (extract(backbone, split, split == "train"), df["label"].to_numpy())
        print(f"{split} features {data[split][0].shape}", flush=True)

    (xtr, ytr), (xv, yv) = data["train"], data["val"]
    k = len(config.CLASSES)
    counts = np.bincount(ytr, minlength=k)
    w = torch.tensor((counts.max() / counts) ** 0.5, dtype=torch.float32)
    head = Head(xtr.shape[-1], k)
    epochs, bs = 60, 128
    opt = torch.optim.AdamW(head.parameters(), lr=1e-3, weight_decay=0.05)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 1e-3, total_steps=epochs * -(-len(ytr) // bs))
    xtr_t, ytr_t = torch.from_numpy(xtr).float(), torch.from_numpy(ytr)
    best, hist = None, []
    for ep in range(1, epochs + 1):
        head.train()
        perm = torch.randperm(len(ytr))
        view = torch.randint(0, VIEWS, (len(ytr),))
        for s in range(0, len(ytr), bs):
            idx = perm[s:s + bs]
            loss = F.cross_entropy(head(xtr_t[idx, view[idx]]), ytr_t[idx], weight=w, label_smoothing=0.1)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
        sc = score(head_probs(head, xv), yv)
        hist.append({"epoch": ep, **sc})
        if best is None or sc["macro_f1"] > best[0]["macro_f1"]:
            best = (sc, ep, {kk: v.clone() for kk, v in head.state_dict().items()})
        if ep % 5 == 0:
            print(f"epoch {ep}: val {sc}", flush=True)
    sc, ep, state = best
    head.load_state_dict(state)
    print(f"best epoch {ep}: val {sc}", flush=True)
    torch.save({"backbone": BACKBONE, "img_size": SIZE, "state_dict": state, "in_dim": xtr.shape[-1],
                "classes": config.CLASSES, "val": sc, "epoch": ep}, OUT / "head.pth")
    (OUT / "training_history.json").write_text(json.dumps(hist, indent=2))
    for split in ("val", "test"):
        np.save(OUT / f"probs_{split}.npy", head_probs(head, data[split][0]))
    print("test:", score(np.load(OUT / "probs_test.npy"), data["test"][1]), flush=True)


if __name__ == "__main__":
    main()
