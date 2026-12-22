"""Skin screening: image-type gate + general skin-disease classifier.

The HAM10000 lesion classifier only knows 7 *dermoscopic* lesion types. Users
also upload ordinary phone photos of rashes, faces, or images that are not skin
at all. This module routes every upload first:

    gate (3 classes)
      dermoscopic   → HAM10000 EfficientNet lesion classifier (main model)
      skin_photo    → general skin-condition classifier (24 classes below)
      not_skin      → rejected with a helpful message

    skin-condition classifier (24 classes)
      23 DermNet categories (acne/rosacea, eczema, psoriasis, fungal, warts, ...)
      + "Healthy skin" (normal skin close-ups and faces without visible disease)

Both heads sit on frozen CLIP ViT-B/32 image embeddings (openai/clip-vit-base-patch32):
the gate is a logistic regression, the skin-condition head a small MLP. This trains
in minutes on a CPU and generalises far better than a CNN trained from scratch
on the same data.

Data (Hugging Face, no login):
    exper1ment/dermnet                       19,559 clinical photos, 23 classes
    Neperl/skin-disease-acne-rosacea-normal  normal-skin photos
    nielsr/CelebA-faces                      faces (healthy skin / gate)
    johnowhitaker/imagenette2-320            general images (gate: not skin)
    HAM10000 (already prepared)              dermoscopic images (gate)

    python ml/skin_screening.py --download          # fetch the datasets above (~3.3 GB) then train
    python ml/skin_screening.py --raw /path/to/raw2  # already downloaded
"""
from __future__ import annotations

import argparse
import glob
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

CLIP_NAME = "openai/clip-vit-base-patch32"
CLIP_MEAN = (0.48145466, 0.4578275, 0.40821073)
CLIP_STD = (0.26862954, 0.26130258, 0.27577711)
OUT_DIR = config.MODELS_DIR / "screening"
CKPT = OUT_DIR / "skin_screening.pt"

GATE_CLASSES = ["dermoscopic", "skin_photo", "not_skin"]
DERMNET_CLASSES = [
    "Acne and Rosacea", "Actinic Keratosis, BCC and other Malignant Lesions", "Atopic Dermatitis", "Bullous Disease",
    "Cellulitis, Impetigo and other Bacterial Infections", "Eczema", "Exanthems and Drug Eruptions",
    "Hair Loss (Alopecia) and other Hair Diseases", "Herpes, HPV and other STDs",
    "Light Diseases and Disorders of Pigmentation", "Lupus and other Connective Tissue Diseases",
    "Melanoma, Nevi and Moles", "Nail Fungus and other Nail Disease", "Poison Ivy and other Contact Dermatitis",
    "Psoriasis, Lichen Planus and related", "Scabies, Lyme Disease and other Infestations/Bites",
    "Seborrheic Keratoses and other Benign Tumors", "Systemic Disease", "Tinea, Ringworm, Candidiasis (Fungal)",
    "Urticaria (Hives)", "Vascular Tumors", "Vasculitis", "Warts, Molluscum and other Viral Infections",
]
SKIN_CLASSES = DERMNET_CLASSES + ["Healthy skin"]


# --------------------------------------------------------------------------- CLIP features
class ClipEncoder:
    def __init__(self, device: str = "cpu"):
        from transformers import CLIPVisionModelWithProjection

        # a local copy (scripts/export_clip.py, bundled with the desktop app) avoids a ~600 MB download
        local = config.MODELS_DIR / "clip-vision"
        src = str(local) if (local / "config.json").exists() else CLIP_NAME
        self.model = CLIPVisionModelWithProjection.from_pretrained(src).float().to(device).eval()
        self.device = device
        self.ort = None  # optional onnx_runtime.OrtModel set by the backend (faster CPU inference)
        self.mean = torch.tensor(CLIP_MEAN).view(1, 3, 1, 1)
        self.std = torch.tensor(CLIP_STD).view(1, 3, 1, 1)

    @staticmethod
    def prep(img: Image.Image) -> np.ndarray:
        """Resize shorter side to 224 (bicubic) and centre-crop — CLIP's preprocessing."""
        img = img.convert("RGB")
        w, h = img.size
        s = 224 / min(w, h)
        img = img.resize((max(224, round(w * s)), max(224, round(h * s))), Image.BICUBIC)
        w, h = img.size
        l, t = (w - 224) // 2, (h - 224) // 2
        return np.asarray(img.crop((l, t, l + 224, t + 224)), dtype=np.uint8)

    @torch.no_grad()
    def encode(self, batch: np.ndarray) -> np.ndarray:
        x = torch.from_numpy(batch).permute(0, 3, 1, 2).float().div(255)
        x = (x - self.mean) / self.std
        if self.ort is not None:
            e = torch.from_numpy(self.ort(x.numpy()))
        else:
            e = self.model(pixel_values=x.to(self.device)).image_embeds
        return torch.nn.functional.normalize(e.float(), dim=-1).cpu().numpy().astype(np.float32)


def _open(b: bytes) -> Image.Image:
    im = Image.open(io.BytesIO(b))
    im.draft("RGB", (448, 448))  # fast JPEG decode at reduced size
    return im


def iter_parquet(paths, label_col: str | None, limit: int | None = None, seed: int = 0):
    """Yield (PIL image, label) from HF image parquet files, optionally subsampled."""
    import pyarrow.parquet as pq

    rows = []
    for p in paths:
        t = pq.read_table(p, columns=["image"] + ([label_col] if label_col else []))
        imgs = t.column("image").to_pylist()
        labs = t.column(label_col).to_pylist() if label_col else [None] * len(imgs)
        rows += list(zip(imgs, labs))
        if limit and len(rows) >= limit * 3:
            break
    if limit and len(rows) > limit:
        idx = np.random.default_rng(seed).choice(len(rows), limit, replace=False)
        rows = [rows[i] for i in sorted(idx)]
    for img, lab in rows:
        yield _open(img["bytes"]), lab


def encode_stream(enc: ClipEncoder, stream, n_hint: int, name: str, bs: int = 64):
    feats, labels, buf, lbuf = [], [], [], []
    t0 = time.time()
    for img, lab in stream:
        try:
            buf.append(enc.prep(img))
            lbuf.append(lab)
        except Exception:  # noqa: BLE001  corrupt image
            continue
        if len(buf) == bs:
            feats.append(enc.encode(np.stack(buf)))
            labels += lbuf
            buf, lbuf = [], []
            done = sum(len(f) for f in feats)
            if done % (bs * 20) == 0:
                print(f"  {name}: {done}/{n_hint} ({done / (time.time() - t0):.1f} img/s)", flush=True)
    if buf:
        feats.append(enc.encode(np.stack(buf)))
        labels += lbuf
    print(f"  {name}: {sum(len(f) for f in feats)} done in {time.time() - t0:.0f}s", flush=True)
    return np.concatenate(feats), np.array(labels)


def extract_all(raw: Path, cache: Path) -> dict:
    cache.mkdir(parents=True, exist_ok=True)
    enc = None
    out = {}

    def cached(name, fn):
        nonlocal enc
        f = cache / f"{name}.npz"
        if f.exists():
            d = np.load(f, allow_pickle=True)
            out[name] = (d["x"], d["y"])
            return
        if enc is None:
            enc = ClipEncoder()
        x, y = fn(enc)
        np.savez(f, x=x, y=y)
        out[name] = (x, y)

    dn = raw / "dermnet"
    cached("dermnet_train", lambda e: encode_stream(e, iter_parquet(sorted(dn.glob("train-*.parquet")), "label"), 15557, "dermnet train"))
    cached("dermnet_test", lambda e: encode_stream(e, iter_parquet([dn / "test-00000-of-00001.parquet"], "label"), 4002, "dermnet test"))

    def normal(e):
        files = sorted(glob.glob(str(raw / "normal" / "*" / "Normal" / "*")))
        return encode_stream(e, ((Image.open(f), int("/test/" in f)) for f in files), len(files), "normal skin")
    cached("normal", normal)
    cached("faces", lambda e: encode_stream(e, iter_parquet([raw / "celeba" / "train0.parquet"], None, limit=2000), 2000, "faces"))
    cached("other", lambda e: encode_stream(e, iter_parquet([raw / "imagenette" / "train.parquet"], None, limit=3000), 3000, "general images"))

    def ham(e):
        parts = []
        for s, n in (("train", 1500), ("test", 500)):
            d = pd.read_csv(config.SPLIT_DIR / f"{s}.csv")
            parts.append(d.sample(min(len(d), n), random_state=0).assign(split=s))
        df = pd.concat(parts)
        return encode_stream(e, ((Image.open(p), int(s == "test")) for p, s in zip(df.image_path, df.split)), len(df), "dermoscopic (HAM10000)")
    cached("ham", ham)
    return out


HF = "https://huggingface.co/datasets/{}/resolve/main/{}"
DOWNLOADS = {
    "dermnet": ("exper1ment/dermnet", ["data/test-00000-of-00001.parquet"] + [f"data/train-0000{i}-of-00003.parquet" for i in range(3)]),
    "celeba": ("nielsr/CelebA-faces", ["data/train-00000-of-00003.parquet"]),
    "imagenette": ("johnowhitaker/imagenette2-320", ["data/train-00000-of-00001.parquet"]),
}


def download(raw: Path) -> None:
    import shutil
    import urllib.request

    from huggingface_hub import snapshot_download

    for sub_dir, (repo, files) in DOWNLOADS.items():
        (raw / sub_dir).mkdir(parents=True, exist_ok=True)
        for f in files:
            out = raw / sub_dir / ("train0.parquet" if sub_dir == "celeba" else "train.parquet" if sub_dir == "imagenette" else Path(f).name)
            if not out.exists():
                print("downloading", repo, f, flush=True)
                with urllib.request.urlopen(HF.format(repo, f)) as r, open(out, "wb") as w:
                    shutil.copyfileobj(r, w)
    snapshot_download("Neperl/skin-disease-acne-rosacea-normal", repo_type="dataset", allow_patterns=["*/Normal/*"],
                      local_dir=str(raw / "normal"))


# --------------------------------------------------------------------------- training
def fit_linear(xtr, ytr, xte, yte, classes, C_grid=(0.5, 1, 2, 4, 8)):
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import accuracy_score, balanced_accuracy_score, classification_report, top_k_accuracy_score
    from sklearn.model_selection import train_test_split

    xa, xv, ya, yv = train_test_split(xtr, ytr, test_size=0.15, stratify=ytr, random_state=0)
    best = None
    for C in C_grid:
        clf = LogisticRegression(C=C, max_iter=3000, class_weight="balanced").fit(xa, ya)
        s = balanced_accuracy_score(yv, clf.predict(xv))
        print(f"    C={C}: val balanced acc {s:.4f}", flush=True)
        if best is None or s > best[0]:
            best = (s, C)
    clf = LogisticRegression(C=best[1], max_iter=4000, class_weight="balanced").fit(xtr, ytr)
    prob = clf.predict_proba(xte)
    pred = clf.classes_[prob.argmax(1)]
    labels = list(range(len(classes)))
    rep = classification_report(yte, pred, labels=labels, target_names=classes, output_dict=True, zero_division=0)
    metrics = {
        "C": best[1], "n_train": int(len(ytr)), "n_test": int(len(yte)),
        "accuracy": float(accuracy_score(yte, pred)), "balanced_accuracy": float(balanced_accuracy_score(yte, pred)),
        "top3_accuracy": float(top_k_accuracy_score(yte, prob, k=3, labels=clf.classes_)) if len(classes) > 3 else None,
        "per_class": {c: {k: float(rep[c][k]) for k in ("precision", "recall", "f1-score", "support")} for c in classes},
    }
    # full-length weight matrix in class order (some classes could be missing in theory)
    W = np.zeros((len(classes), xtr.shape[1]), np.float32)
    b = np.full(len(classes), -1e4, np.float32)
    W[clf.classes_] = clf.coef_
    b[clf.classes_] = clf.intercept_
    return W, b, metrics


class MLPHead(torch.nn.Module):
    """Small MLP on (scaled) CLIP embeddings — clearly better than a linear head for 24 skin conditions."""

    def __init__(self, n_classes: int, dim: int = 512, hidden: int = 2048, drop: float = 0.6):
        super().__init__()
        self.net = torch.nn.Sequential(torch.nn.Dropout(0.2), torch.nn.Linear(dim, hidden), torch.nn.GELU(),
                                       torch.nn.Dropout(drop), torch.nn.Linear(hidden, n_classes))

    def forward(self, e: torch.Tensor) -> torch.Tensor:
        return self.net(e * 10)


def fit_mlp(xtr, ytr, xte, yte, classes, epochs: int = 80, seed: int = 0):
    from sklearn.metrics import balanced_accuracy_score, classification_report

    torch.manual_seed(seed)
    xtr, xte = torch.tensor(xtr), torch.tensor(xte)
    ytr_t = torch.tensor(ytr)
    cnt = torch.bincount(ytr_t, minlength=len(classes)).float().clamp(min=1)
    w = (cnt.sum() / cnt) ** 0.5
    m = MLPHead(len(classes))
    opt = torch.optim.AdamW(m.parameters(), 1e-3, weight_decay=0.05)
    steps = (len(ytr_t) + 255) // 256
    sch = torch.optim.lr_scheduler.OneCycleLR(opt, 2e-3, total_steps=epochs * steps)
    for ep in range(epochs):
        m.train()
        perm = torch.randperm(len(ytr_t))
        for i in range(0, len(ytr_t), 256):
            idx = perm[i:i + 256]
            loss = torch.nn.functional.cross_entropy(m(xtr[idx]), ytr_t[idx], weight=w / w.mean(), label_smoothing=0.1)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sch.step()
        if (ep + 1) % 20 == 0:
            print(f"    mlp epoch {ep + 1}/{epochs} loss {loss.item():.3f}", flush=True)
    m.eval()
    with torch.no_grad():
        prob = m(xte).softmax(-1).numpy()
    pred = prob.argmax(1)
    rep = classification_report(yte, pred, labels=list(range(len(classes))), target_names=classes, output_dict=True,
                                zero_division=0)
    metrics = {
        "head": "MLP 512-2048-24", "n_train": int(len(ytr)), "n_test": int(len(yte)),
        "accuracy": float((pred == yte).mean()), "balanced_accuracy": float(balanced_accuracy_score(yte, pred)),
        "top3_accuracy": float((np.argsort(-prob, 1)[:, :3] == yte[:, None]).any(1).mean()),
        "per_class": {c: {k: float(rep[c][k]) for k in ("precision", "recall", "f1-score", "support")} for c in classes},
    }
    return {k: v.cpu() for k, v in m.state_dict().items()}, metrics


def train(raw: Path, skin_only: bool = False) -> dict:
    torch.set_num_threads(int(__import__("os").environ.get("SCREEN_THREADS", "2")))
    d = extract_all(raw, Path(__import__("os").environ.get("SCREEN_CACHE", config.DATA_DIR / "screening_feats")))
    rng = np.random.default_rng(0)
    H = len(DERMNET_CLASSES)

    # ---- skin-condition head: DermNet 23 classes + healthy skin (normal photos + faces)
    xn, yn = d["normal"]
    xf, _ = d["faces"]
    f_tr, f_te = xf[:1500], xf[1500:]
    xtr = np.concatenate([d["dermnet_train"][0], xn[yn == 0], f_tr[:700]])
    ytr = np.concatenate([d["dermnet_train"][1].astype(int), np.full((yn == 0).sum() + 700, H)])
    xte = np.concatenate([d["dermnet_test"][0], xn[yn == 1], f_te])
    yte = np.concatenate([d["dermnet_test"][1].astype(int), np.full((yn == 1).sum() + len(f_te), H)])
    print("skin-condition head:", xtr.shape, xte.shape, flush=True)
    sd_s, m_s = fit_mlp(xtr, ytr, xte, yte, SKIN_CLASSES)
    print(f"  test acc {m_s['accuracy']:.4f} | balanced {m_s['balanced_accuracy']:.4f} | top-3 {m_s['top3_accuracy']:.4f}", flush=True)

    if skin_only and CKPT.exists():
        ck = torch.load(CKPT, weights_only=False)
        ck["skin"] = {"mlp": sd_s, "classes": SKIN_CLASSES}
        torch.save(ck, CKPT)
        mp = config.RESULTS_DIR / "screening_metrics.json"
        metrics = json.loads(mp.read_text())
        metrics["skin_conditions"] = m_s
        mp.write_text(json.dumps(metrics, indent=2))
        print(f"updated skin head in {CKPT}")
        return metrics

    # ---- gate head: dermoscopic vs skin photo vs not skin
    xh, yh = d["ham"]
    xo, _ = d["other"]
    dn_tr = d["dermnet_train"][0][rng.choice(len(d["dermnet_train"][0]), 2500, replace=False)]
    dn_te = d["dermnet_test"][0][rng.choice(len(d["dermnet_test"][0]), 600, replace=False)]
    o_tr, o_te = xo[:2400], xo[2400:]
    gx_tr = np.concatenate([xh[yh == 0], dn_tr, xn[yn == 0], f_tr, o_tr])
    gy_tr = np.concatenate([np.zeros((yh == 0).sum()), np.ones(len(dn_tr) + (yn == 0).sum() + len(f_tr)), np.full(len(o_tr), 2)]).astype(int)
    gx_te = np.concatenate([xh[yh == 1], dn_te, xn[yn == 1], f_te, o_te])
    gy_te = np.concatenate([np.zeros((yh == 1).sum()), np.ones(len(dn_te) + (yn == 1).sum() + len(f_te)), np.full(len(o_te), 2)]).astype(int)
    print("gate head:", gx_tr.shape, gx_te.shape, flush=True)
    W_g, b_g, m_g = fit_linear(gx_tr, gy_tr, gx_te, gy_te, GATE_CLASSES, C_grid=(0.5, 2, 8))
    print(f"  test acc {m_g['accuracy']:.4f} | balanced {m_g['balanced_accuracy']:.4f}", flush=True)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    torch.save({"clip": CLIP_NAME, "gate": {"W": W_g, "b": b_g, "classes": GATE_CLASSES},
                "skin": {"mlp": sd_s, "classes": SKIN_CLASSES}}, CKPT)
    metrics = {"backbone": CLIP_NAME, "gate": m_g, "skin_conditions": m_s}
    (config.RESULTS_DIR / "screening_metrics.json").write_text(json.dumps(metrics, indent=2))
    print(f"saved {CKPT}")
    return metrics


# --------------------------------------------------------------------------- inference
# --------------------------------------------------------------------------- where on the photo
def _lab(rgb: np.ndarray) -> np.ndarray:
    """sRGB uint8 (H, W, 3) -> CIE Lab (D65)."""
    c = rgb.astype(np.float32) / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    xyz = c @ np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]], np.float32).T
    xyz /= np.array([0.95047, 1.0, 1.08883], np.float32)
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def skin_mask(rgb: np.ndarray) -> np.ndarray:
    """Skin pixels (YCrCb rule that holds for skin types I-VI, widened for red and dark lesions)."""
    r, g, b = (rgb[..., i].astype(np.float32) for i in range(3))
    y = 0.299 * r + 0.587 * g + 0.114 * b
    cr = (r - y) * 0.713 + 128
    cb = (b - y) * 0.564 + 128
    m = (cr >= 132) & (cr <= 180) & (cb >= 70) & (cb <= 130) & (y > 25)
    from scipy import ndimage
    m = ndimage.binary_closing(m, iterations=2)
    m = ndimage.binary_fill_holes(m)          # lesions inside skin count as skin
    return ndimage.binary_opening(m, iterations=1)


# which differences matter for which condition: (red, dark, pale/scale, colour, rough surface)
PROFILES = {
    "red": (1.0, 0.5, 0.3, 0.3, 0.5),        # acne, rosacea, eczema, ringworm, psoriasis, hives, infections
    "growth": (0.4, 1.0, 0.6, 0.5, 1.2),     # warts, seborrhoeic keratoses, moles, tumours
    "pigment": (0.2, 1.2, 0.8, 0.6, 0.3),    # pigment changes, melanoma, vitiligo (pale)
}
CLASS_PROFILE = {"Warts, Molluscum and other Viral Infections": "growth", "Seborrheic Keratoses and other Benign Tumors": "growth",
                 "Actinic Keratosis, BCC and other Malignant Lesions": "growth", "Melanoma, Nevi and Moles": "pigment",
                 "Light Diseases and Disorders of Pigmentation": "pigment", "Nail Fungus and other Nail Disease": "growth"}


# conditions made of separate spots (pimples, warts, bites) are pointed at spot by spot; the others (ringworm,
# eczema, psoriasis, hives...) are patches, so the pointer follows the whole abnormal area
SPOTTY = {"Acne and Rosacea": 0.7, "Warts, Molluscum and other Viral Infections": 0.7, "Herpes, HPV and other STDs": 0.55,
          "Scabies, Lyme Disease and other Infestations/Bites": 0.6, "Seborrheic Keratoses and other Benign Tumors": 0.5,
          "Melanoma, Nevi and Moles": 0.5, "Actinic Keratosis, BCC and other Malignant Lesions": 0.45, "Vascular Tumors": 0.5}


def anomaly_map(rgb: np.ndarray, profile: str = "red") -> tuple[np.ndarray, np.ndarray]:
    """How different each skin pixel looks from the person's normal skin: redder, darker, paler/scaly, a different
    colour, or rougher. Thin dark hairs are removed first (grey closing) so they are not mistaken for lesions.
    Returns (map 0-1, skin mask)."""
    from scipy import ndimage
    mask = skin_mask(rgb)
    if mask.mean() < 0.05:                    # skin not found (very close-up or unusual light): use everything
        mask = np.ones(mask.shape, bool)
    lab = _lab(rgb)
    ref = np.median(lab[mask], 0)
    sd = lab[mask].std(0) + 1e-3
    L = ndimage.grey_closing(lab[..., 0], size=3)               # hair removal (thin dark lines)
    a, bb = lab[..., 1], lab[..., 2]
    wr, wd, wp, wc, wt = PROFILES.get(profile, PROFILES["red"])
    red = np.clip((a - ref[1]) / sd[1], 0, None)                 # inflamed, red (acne, rash, ringworm border)
    dark = np.clip((ref[0] - L) / sd[0], 0, None)                # darker (moles, pigment, crusts)
    pale = np.clip((L - ref[0]) / sd[0], 0, None)                # whitish scale or raised warty surface
    chroma = np.abs(bb - ref[2]) / sd[2]
    gray = L / 100
    texture = np.abs(gray - ndimage.uniform_filter(gray, 5)) * 40  # rough surface (warts, scale)
    m = wr * red + wd * dark + wp * pale + wc * chroma + wt * np.clip(texture, 0, 3)
    m = ndimage.gaussian_filter(m * mask, 1.5)
    edge = ndimage.binary_erosion(mask, iterations=3)             # ignore the outline of the body
    m = m * np.where(edge, 1.0, 0.3)
    h, w = m.shape                                                # photo border: usually not the subject
    ty = np.clip(np.minimum(np.arange(h), np.arange(h)[::-1]) / (0.06 * h), 0, 1)
    tx = np.clip(np.minimum(np.arange(w), np.arange(w)[::-1]) / (0.06 * w), 0, 1)
    m = m * (0.4 + 0.6 * np.outer(ty, tx))
    hi = np.percentile(m[mask], 99.5) if mask.any() else m.max()
    return np.clip(m / (hi + 1e-6), 0, 1), mask


def blob_map(anom: np.ndarray, sigmas=(1.2, 2.4, 4.8)) -> tuple[np.ndarray, list]:
    """Determinant-of-Hessian blob detector: high for round spots (a pimple, a wart, a patch), low for lines
    (skin creases, finger gaps, hair). Returns (map 0-1, [(response, x, y, radius px)])."""
    from scipy import ndimage
    best = np.zeros_like(anom)
    cands = []
    for sig in sigmas:
        g = lambda o: ndimage.gaussian_filter(anom, sig, order=o)  # noqa: E731
        doh = (g((2, 0)) * g((0, 2)) - g((1, 1)) ** 2) * sig ** 4
        doh = np.where(g((2, 0)) + g((0, 2)) < 0, np.clip(doh, 0, None), 0)   # bright blobs only
        best = np.maximum(best, doh)
        peaks = (doh == ndimage.maximum_filter(doh, size=int(sig * 4) | 1)) & (doh > 0)
        cands += [(float(doh[y, x]), x, y, sig * 1.6) for y, x in zip(*np.nonzero(peaks))]
    top = float(best.max())
    return (np.sqrt(best / top) if top > 0 else best), cands


def main_skin(mask: np.ndarray) -> np.ndarray:
    """The person's skin: the largest skin-coloured region and those at least a fifth of its size (both hands, the
    face and neck...). Small skin-coloured patches elsewhere (a wall, a table, wood) are left out."""
    from scipy import ndimage
    lab, n = ndimage.label(mask)
    if n <= 1:
        return mask
    sizes = ndimage.sum(mask, lab, range(1, n + 1))
    keep = np.nonzero(sizes >= 0.2 * sizes.max())[0] + 1
    return np.isin(lab, keep)


def find_spots(cands: list, weight: np.ndarray, mask: np.ndarray, max_spots: int = 8) -> list[dict]:
    """Individual spots, ranked by blob strength x how strongly the model points there. Only on the person's skin
    and where the model sees the condition at least a little (weight >= 0.25), so shadows and objects are skipped.
    [{point: [x, y], r, strength}] as fractions of the photo, strongest first."""
    h, w = weight.shape
    scored = sorted(((float(v ** 0.5 * (0.3 + 0.7 * weight[y, x])), int(x), int(y), float(r)) for v, x, y, r in cands
                     if mask[y, x] and weight[y, x] >= 0.25), key=lambda t: -t[0])
    out = []
    top = scored[0][0] if scored else 0
    for v, x, y, r in scored:
        if v < 0.45 * top or len(out) >= max_spots:
            break
        if any(((x + 0.5) / w - o["point"][0]) ** 2 * w * w + ((y + 0.5) / h - o["point"][1]) ** 2 * h * h
               < (max(r, o["r"] * max(h, w)) * 1.5) ** 2 for o in out):
            continue
        out.append({"point": [round((x + 0.5) / w, 4), round((y + 0.5) / h, 4)], "r": round(r / max(h, w), 4),
                    "strength": round(float(v / top), 3)})
    return out


def keep_real_spots(spots: list, comb: np.ndarray, anom: np.ndarray, mw: np.ndarray, box: list, spotty: bool,
                    informative: bool, max_spots: int = 5) -> list:
    """Only spots that clearly look abnormal (colour/texture >= 0.75 of the strongest), stand out on the combined
    map (>= 0.55), are where the model sees the condition (when its map says anything) and, for patch conditions
    (ringworm, eczema, psoriasis...), lie near the affected area. Hair, clothes, cloth and shadows are dropped."""
    sh, sw = comb.shape
    bw_, bh_ = box[2] - box[0], box[3] - box[1]
    near = [box[0] - 0.3 * bw_, box[1] - 0.3 * bh_, box[2] + 0.3 * bw_, box[3] + 0.3 * bh_]
    out = []
    for sp in spots:
        x, y = sp["point"]
        yy, xx = min(sh - 1, int(y * sh)), min(sw - 1, int(x * sw))
        if anom[yy, xx] < 0.75 or comb[yy, xx] < 0.55 or (informative and mw[yy, xx] < 0.4):
            continue
        if not spotty and not (near[0] <= x <= near[2] and near[1] <= y <= near[3]):
            continue
        out.append(sp)
    return out[:max_spots]


class SkinScreener:
    """Loaded once by the backend: route(img) -> gate decision (+ skin-condition prediction)."""

    def __init__(self, ckpt: Path = CKPT, device: str = "cpu"):
        ck = torch.load(ckpt, map_location="cpu", weights_only=False)
        self.ckpt_dir = Path(ckpt).parent
        self.enc = ClipEncoder(device)
        self.gate = {k: (torch.as_tensor(v) if k != "classes" else v) for k, v in ck["gate"].items()}
        self.gate_threshold = 0.0
        g8 = Path(ckpt).parent / "gate_v8.npz"   # the stronger check (ml/train_gate_v8.py), when trained and adopted
        if g8.exists():
            d = np.load(g8)
            self.gate = {"W": torch.as_tensor(d["W"]), "b": torch.as_tensor(d["b"]), "classes": [str(c) for c in d["classes"]]}
            self.gate_threshold = float(d["threshold"])
        self.skin = {"classes": ck["skin"]["classes"]}
        if "mlp" in ck["skin"]:
            self.skin_mlp = MLPHead(len(self.skin["classes"]))
            self.skin_mlp.load_state_dict(ck["skin"]["mlp"])
            self.skin_mlp.eval()
        else:  # linear head (older checkpoints)
            self.skin_mlp = None
            self.skin.update(W=torch.as_tensor(ck["skin"]["W"]), b=torch.as_tensor(ck["skin"]["b"]))
        # stronger head (ml/improve_skin_head.py): CLIP (+ DINOv2) features, 2-view TTA, 3 heads; used when adopted
        self.v2 = None
        v2 = Path(ckpt).with_name("skin_head_v2.pt")
        if v2.exists():
            try:
                self._load_v2(v2, device)
            except Exception:  # noqa: BLE001 - fall back to the original head
                import logging
                logging.getLogger("skinfair.screening").exception("could not load %s", v2)
                self.v2 = None
        # optional malignancy head trained on Fitzpatrick17k, checked per skin type (ml/skin_tone_fairness.py)
        mh = Path(ckpt).with_name("malignancy_head.npz")
        self.malignancy = dict(np.load(mh)) if mh.exists() else None

    def _load_v2(self, path: Path, device: str) -> None:
        import improve_skin_head as ih
        ck = torch.load(path, map_location="cpu", weights_only=False)
        heads = []
        for sd in ck["heads"]:
            h = ih.Head(ck["dim"], len(ck["classes"]))
            h.load_state_dict(sd)
            heads.append(h.eval())
        dino = ih.load_dino_backbone() if "dino" in ck["features"] else None
        self.v2 = {"heads": heads, "dino": dino, "classes": ck["classes"], "features": ck["features"],
                   "blend": torch.tensor(ck["blend"]) if ck.get("blend") is not None else None,
                   # per-condition correction found on validation photos (ml/tune_skin_head.py), or none
                   "bias": torch.tensor(ck["bias"], dtype=torch.float32) if ck.get("bias") is not None else None}

    def _adjust(self, p: torch.Tensor) -> torch.Tensor:
        b = self.v2.get("bias")
        if b is None:
            return p
        return (torch.log(p.clamp_min(1e-9)) + b).softmax(-1)

    @torch.no_grad()
    def _v2_probs(self, img: Image.Image, e0: torch.Tensor, members: bool = False):
        """Original + mirrored view, CLIP (+ DINOv2) features, mean over the heads. members=True also returns each
        head's and view's own probabilities (for the "how sure" range)."""
        import improve_skin_head as ih
        base = self.enc.prep(img)
        flip = np.ascontiguousarray(base[:, ::-1])
        c = torch.cat([e0, torch.as_tensor(self.enc.encode(flip[None]))])
        if self.v2["dino"] is not None:
            d = torch.as_tensor(ih.dino_embed(self.v2["dino"], np.stack([base, flip])))
            c = torch.cat([c, d], -1)
        each = torch.cat([h(c).softmax(-1) for h in self.v2["heads"]])          # (heads * views, k)
        mean = self._adjust(each.mean(0))
        return (mean, self._adjust(each)) if members else mean

    def extra_available(self, name: str) -> bool:
        return (Path(self.ckpt_dir) / f"{name}_head.pt").is_file()

    def _load_extra(self, name: str) -> dict:
        import improve_skin_head as ih
        cache = self.__dict__.setdefault("_extra", {})
        if name not in cache:
            ck = torch.load(Path(self.ckpt_dir) / f"{name}_head.pt", map_location="cpu", weights_only=False)

            def heads(sds, k):
                out = []
                for sd in sds:
                    h = ih.Head(ck["dim"], k)
                    h.load_state_dict(sd)
                    out.append(h.eval())
                return out
            e = {"classes": ck["classes"], "heads": heads(ck["heads"], len(ck["classes"]))}
            if ck.get("severity"):
                sv = ck["severity"]
                dim = ck["dim"] + (len(sv["tissue"]["mean"]) if sv.get("tissue") else 0)
                hs = []
                for sd in sv["heads"]:
                    h = ih.Head(dim, len(sv["classes"]))
                    h.load_state_dict(sd)
                    hs.append(h.eval())
                e["severity"] = {"classes": sv["classes"], "heads": hs, "tissue": sv.get("tissue")}
            if self.v2 is None or self.v2.get("dino") is None:
                self.__dict__["_extra_dino"] = self.__dict__.get("_extra_dino") or ih.load_dino_backbone()
            cache[name] = e
        return cache[name]

    @torch.no_grad()
    def extra(self, img: Image.Image, name: str, top: int = 5, tissue: np.ndarray | None = None) -> dict:
        """9.8 extra checks on the same CLIP + DINOv2 features: name = scalp (hair and scalp conditions) or wound
        (wound type + severity). Mean of the heads x 2 views, with the heads' spread as a range. 9.9: the wound
        severity heads also take 7 tissue numbers from the wound outline (lesion_outline.wound_features)."""
        import improve_skin_head as ih
        e = self._load_extra(name)
        base = self.enc.prep(img)
        flip = np.ascontiguousarray(base[:, ::-1])
        c = torch.as_tensor(self.enc.encode(np.stack([base, flip])))
        dino = (self.v2 or {}).get("dino") or self.__dict__.get("_extra_dino")
        c = torch.cat([c, torch.as_tensor(ih.dino_embed(dino, np.stack([base, flip])))], -1)

        def run(hs, classes, x=None):
            x = c if x is None else x
            each = torch.cat([h(x).softmax(-1) for h in hs])
            m = each.mean(0)
            order = torch.argsort(m, descending=True)[:top]
            return [{"name": classes[i], "probability": round(float(m[i]), 4), "range": self._range(m, each, int(i))}
                    for i in order]
        out = {"conditions": run(e["heads"], e["classes"])}
        if "severity" in e:
            sv = e["severity"]
            x = None
            if sv.get("tissue"):
                import lesion_outline as lo
                if tissue is None:
                    tissue = lo.wound_features(img, Path(self.ckpt_dir).parent) if lo.available(Path(self.ckpt_dir).parent, "wound") \
                        else np.zeros(len(sv["tissue"]["mean"]), np.float32)
                t = sv["tissue"]
                z = (np.asarray(tissue, np.float32) - np.asarray(t["mean"], np.float32)) / np.asarray(t["std"], np.float32) * t["weight"]
                x = torch.cat([c, torch.as_tensor(z, dtype=c.dtype).expand(len(c), -1)], -1)
                out["tissue_numbers"] = {k: round(float(v), 3) for k, v in zip(t["names"], tissue)}
            out["severity"] = run(sv["heads"], sv["classes"], x)
        return out

    @staticmethod
    def _range(s: torch.Tensor, members, i: int, min_width: float = 0.05) -> list[float] | None:
        """[low, high] for condition i: the combined probability +/- the spread between the heads and views (std),
        at least 5 points wide. None when there is only one opinion."""
        if members is None or len(members) < 2:
            return None
        c = float(s[i])
        half = max(float(members[:, i].std()), min_width / 2)
        lo, hi = max(0.0, c - half), min(1.0, c + half)
        if hi - lo < min_width - 1e-9:  # cut at 0 % or 100 %: keep the width, shift the window inwards
            lo, hi = (0.0, min_width) if c - half < 0.0 else (1.0 - min_width, 1.0)
        return [round(lo, 2), round(hi, 2)]

    @torch.no_grad()
    def embed(self, img: Image.Image) -> torch.Tensor:
        return torch.as_tensor(self.enc.encode(self.enc.prep(img)[None]))

    @staticmethod
    def _head(e, h):
        return (e @ h["W"].T + h["b"]).softmax(-1)[0]

    def _skin_probs(self, e: torch.Tensor) -> torch.Tensor:
        with torch.no_grad():
            return self.skin_mlp(e).softmax(-1) if self.skin_mlp is not None else (e @ self.skin["W"].T + self.skin["b"]).softmax(-1)

    @staticmethod
    def windows(w: int, h: int, scales=(0.6, 0.4)) -> list[tuple[int, int, int, int]]:
        """Overlapping square windows (two sizes, quarter overlap) covering the whole photo."""
        out = []
        for sc in scales:
            win = max(32, int(min(w, h) * sc))
            stride = max(1, win * 3 // 4)   # quarter overlap: about 20 windows, half the time of half-window steps
            xs = sorted({*range(0, max(1, w - win + 1), stride), max(0, w - win)})
            ys = sorted({*range(0, max(1, h - win + 1), stride), max(0, h - win)})
            out += [(x, y, x + win, y + win) for y in ys for x in xs]
        return out

    def locate(self, img: Image.Image, cls: int, grid: int = 24) -> dict:
        """Where in the photo the predicted condition shows most. Two signals are combined:
        1. colour and texture: how different each skin pixel is from the person's normal skin (redder, darker,
           scaly), measured only on skin, so background, clothes and hair are ignored;
        2. the skin-condition model itself, run on overlapping windows: which part of the photo looks most like
           the predicted condition.
        Returns fractions of width/height: {point, box, spots, heat (grid 0-1), focal}."""
        from scipy import ndimage
        img = img.convert("RGB")
        w, h = img.size
        s = 192 / max(w, h)
        small = np.asarray(img.resize((max(8, round(w * s)), max(8, round(h * s))), Image.BILINEAR))
        sh, sw = small.shape[:2]
        anom, mask = anomaly_map(small, CLASS_PROFILE.get(SKIN_CLASSES[cls] if cls < len(SKIN_CLASSES) else "", "red"))
        body = main_skin(mask)
        wins = self.windows(w, h)
        emb = np.concatenate([self.enc.encode(np.stack([self.enc.prep(img.crop(b)) for b in wins[i:i + 32]]))
                              for i in range(0, len(wins), 32)])
        pr = self._skin_probs(torch.as_tensor(emb)).numpy()
        score = pr[:, cls]
        acc = np.zeros((sh, sw), np.float32)
        cnt = np.zeros((sh, sw), np.float32)
        for (x1, y1, x2, y2), sc in zip(wins, score):
            c1, c2, r1, r2 = int(x1 * s), max(int(x1 * s) + 1, round(x2 * s)), int(y1 * s), max(int(y1 * s) + 1, round(y2 * s))
            wt = 1.0 / max((x2 - x1) * (y2 - y1) / (w * h), 0.05) ** 0.5   # small windows point more precisely
            acc[r1:r2, c1:c2] += sc * wt
            cnt[r1:r2, c1:c2] += wt
        model = acc / np.maximum(cnt, 1e-6)
        lo, hi = float(model.min()), float(model.max())
        model = (model - lo) / (hi - lo) if hi - lo > 0.02 else np.ones_like(model)
        mw = ndimage.gaussian_filter(model, 4)
        blobs, cands = blob_map(anom)
        # spots and round patches count more than long thin lines (creases, folds between fingers)
        name = SKIN_CLASSES[cls] if cls < len(SKIN_CLASSES) else ""
        bw = SPOTTY.get(name, 0.2)
        comb = ((1 - bw) * ndimage.gaussian_filter(anom, 3 if bw >= 0.45 else 5) + bw * ndimage.gaussian_filter(blobs, 1.5)) * (0.35 + 0.65 * mw)
        comb = ndimage.gaussian_filter(comb, 1.5)
        if body.mean() > 0.05:     # the pointer stays on the person's skin (not a skin-coloured wall or table)
            comb = comb * ndimage.binary_dilation(body, iterations=2)
        comb = comb / (comb.max() + 1e-6)
        spots = find_spots(cands, mw, body if body.mean() > 0.05 else mask)
        r, c = np.unravel_index(int(np.argmax(comb)), comb.shape)
        region, n = ndimage.label(comb >= 0.5)
        ys, xs = np.nonzero(region == region[r, c]) if n else (np.array([r]), np.array([c]))
        box = [float(xs.min() / sw), float(ys.min() / sh), float((xs.max() + 1) / sw), float((ys.max() + 1) / sh)]
        spots = keep_real_spots(spots, comb, anom, mw, box, spotty=bw >= 0.45, informative=hi - lo > 0.02)
        gh, gw = max(4, round(grid * sh / max(sh, sw))), max(4, round(grid * sw / max(sh, sw)))
        heat = np.asarray(Image.fromarray((comb * 255).astype(np.uint8)).resize((gw, gh), Image.BILINEAR), np.float32) / 255
        involved = (comb >= 0.4) & mask
        return {"point": [round((c + 0.5) / sw, 4), round((r + 0.5) / sh, 4)], "box": [round(v, 4) for v in box],
                "spots": spots, "heat": np.round(heat, 3).tolist(),
                "focal": round(float(1 - involved.sum() / max(mask.sum(), 1)), 3),
                "skin_fraction": round(float(mask.mean()), 3), "windows": len(wins),
                "method": "colour/texture difference from the person's own skin x skin-condition model on photo windows",
                "_window_probs": pr}

    def route(self, img: Image.Image, locate: bool = True, deep: bool = False) -> dict:
        """deep: also give the skin-condition list (acne, ringworm, eczema...) for a dermoscopic close-up (deep analysis)."""
        e = self.embed(img)
        g = self._head(e, self.gate)
        gate = {c: float(p) for c, p in zip(self.gate["classes"], g)}
        kind = max(gate, key=gate.get)
        if gate[kind] < self.gate_threshold:   # not clearly any kind of skin photo: refuse rather than guess
            kind = "not_skin"
        out = {"image_type": kind, "image_type_scores": gate, "_embedding": e.numpy()[0]}
        if kind == "skin_photo" or (deep and kind == "dermoscopic"):
            with torch.no_grad():
                if self.v2 is not None:
                    s, members = self._v2_probs(img, e, members=True)
                    if self.v2["blend"] is not None and self.skin_mlp is not None:
                        # per condition: the new model only where it saw enough training photos, else the current one
                        w = self.v2["blend"]
                        s = self.skin_mlp(e).softmax(-1)[0] * (1 - w) + s * w
                        s = s / s.sum()
                else:
                    s = self.skin_mlp(e).softmax(-1)[0] if self.skin_mlp is not None else self._head(e, self.skin)
                    members = None
            order = torch.argsort(s, descending=True)[:5]
            out["skin_conditions"] = [{"name": self.skin["classes"][i], "probability": float(s[i]),
                                       "range": self._range(s, members, int(i))} for i in order]
            top = int(order[0])
            if kind != "skin_photo":
                return out
            if locate and self.skin["classes"][top] != "Healthy skin" and self.skin_mlp is not None:
                try:
                    loc = self.locate(img, top)
                    loc.pop("_window_probs", None)
                    loc["condition"] = self.skin["classes"][top]
                    out["location"] = loc
                except Exception:  # noqa: BLE001 - the pointer is extra; never fail the analysis for it
                    import logging
                    logging.getLogger("skinfair.screening").exception("locate failed")
            if self.malignancy is not None:
                z = float(e.numpy()[0] @ self.malignancy["W"][0] + self.malignancy["b"][0])
                p = 1 / (1 + np.exp(-z))
                out["malignancy_risk"] = {"probability": float(p), "flag": bool(p >= float(self.malignancy["threshold"])),
                                          "model": "malignancy check on CLIP embeddings, evaluated per Fitzpatrick skin type I-VI"}
        return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", type=Path, default=config.DATA_DIR / "raw2")
    ap.add_argument("--download", action="store_true")
    ap.add_argument("--skin-only", action="store_true", help="retrain only the skin-condition head")
    a = ap.parse_args()
    if a.download:
        download(a.raw)
    train(a.raw, skin_only=a.skin_only)
