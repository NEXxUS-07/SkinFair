"""Offline check on the phone for everyday skin photos (24 conditions), not only lesions.

The phone already runs the app's fine-tuned DINOv2 ViT-S/14 (int8 ONNX, 24 MB) for the 7 lesion types. This script
1. re-exports that model with a second output, its 768-number description of the photo ([CLS, mean patch token],
   L2-normalised), so one run on the phone gives both: no second model, the APK hardly grows;
2. computes that description the way the phone does (squash to 256 px then 224 px, ImageNet normalisation, the
   int8 model) for the training and test photos: DermNet (15,557 / 4,002), healthy skin, faces and SCIN phone photos
   for the 24 conditions; HAM10000 (dermoscopy) and Imagenette (not skin) for the photo-type check;
3. trains two small heads on it, a photo-type check (dermoscopic / skin photo / not skin) and the 24-condition
   head, and exports them as one small ONNX model (phone_heads.onnx);
4. scores the test photos once, with the phone's 4 views (original, mirrored, flipped, both).

    python ml/train_phone_skin.py --raw /path/to/raw
Writes models/onnx/dino_dual_int8.onnx, models/onnx/phone_heads.onnx, results/phone_skin.json and copies both
models to frontend/public/models/ (the phone app) when the 24-condition head is better than chance by a margin.
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
import skin_screening as ss  # noqa: E402

OUT = config.MODELS_DIR / "onnx"
FEATS = config.DATA_DIR / "phone_feats"
PUBLIC = Path(__file__).resolve().parents[1] / "frontend" / "public" / "models"
REPORT = config.RESULTS_DIR / "phone_skin.json"
MEAN = np.array(config.IMAGENET_MEAN, np.float32).reshape(3, 1, 1)
STD = np.array(config.IMAGENET_STD, np.float32).reshape(3, 1, 1)
GATE = ["dermoscopic", "skin_photo", "not_skin"]


class Dual(torch.nn.Module):
    """normalised (B,3,224,224) -> (lesion logits (B,7), photo description (B,768), L2-normalised)."""

    def __init__(self, clf):
        super().__init__()
        self.clf = clf

    def forward(self, x):
        from train_dino_head import embed
        e = embed(self.clf.backbone, x)
        return self.clf.head(e), torch.nn.functional.normalize(e, dim=-1)


def export_dual() -> Path:
    from export_onnx import quantize
    from train_dino_head import load_dino
    fp32, int8 = OUT / "dino_dual.onnx", OUT / "dino_dual_int8.onnx"
    if not int8.exists():
        m = Dual(load_dino(config.MODELS_DIR / "dino" / "dino_classifier.pth")).eval()
        torch.onnx.export(m, (torch.randn(2, 3, 224, 224),), str(fp32), input_names=["input"], output_names=["logits", "embedding"],
                          opset_version=17, dynamic_axes={"input": {0: "batch"}, "logits": {0: "batch"}, "embedding": {0: "batch"}}, dynamo=False)
        quantize(fp32, int8)
        fp32.unlink(missing_ok=True)
        for extra in OUT.glob("dino_dual.onnx*"):
            extra.unlink()
    return int8


def phone_pixels(img: Image.Image) -> np.ndarray:
    """Like the app (utils/quickcheck.js): squash to 256 x 256, then 224 x 224, normalise. -> (3, 224, 224)."""
    im = img.convert("RGB").resize((256, 256), Image.BILINEAR).resize((224, 224), Image.BILINEAR)
    x = np.asarray(im, np.float32).transpose(2, 0, 1) / 255
    return (x - MEAN) / STD


def views(x: np.ndarray, n: int) -> list[np.ndarray]:
    v = [x, x[:, :, ::-1], x[:, ::-1, :], x[:, ::-1, ::-1]]
    return [np.ascontiguousarray(a) for a in v[:n]]


def extract(name: str, stream, n_views: int, sess, total: int | None = None, bs: int = 16):
    f = FEATS / f"{name}.npz"
    if f.exists():
        d = np.load(f)
        return d["e"], d["y"]
    E, Y, buf, lab = [], [], [], []
    t0 = time.time()

    def flush():
        x = np.stack([v for b in buf for v in b]).astype(np.float32)
        e = sess.run(["embedding"], {"input": x})[0].reshape(len(buf), n_views, -1)
        E.append(e.astype(np.float16))
        Y.extend(lab)
        buf.clear()
        lab.clear()
    for i, (img, y) in enumerate(stream):
        try:
            buf.append(views(phone_pixels(img), n_views))
        except Exception:  # noqa: BLE001 - an unreadable photo is skipped
            continue
        lab.append(y)
        if len(buf) == bs:
            flush()
        if i and i % 1000 == 0:
            el = time.time() - t0
            print(f"  {name}: {i}/{total or '?'} ({el / 60:.1f} min)", flush=True)
    if buf:
        flush()
    e, y = np.concatenate(E), np.array(Y)
    np.savez(f, e=e, y=y)
    return e, y


class Head(torch.nn.Module):
    def __init__(self, d: int, k: int, hidden: int = 512):
        super().__init__()
        self.net = torch.nn.Sequential(torch.nn.LayerNorm(d), torch.nn.Dropout(0.1), torch.nn.Linear(d, hidden),
                                       torch.nn.GELU(), torch.nn.Dropout(0.4), torch.nn.Linear(hidden, k))

    def forward(self, x):
        return self.net(x)


def train(e: np.ndarray, y: np.ndarray, k: int, epochs: int = 40, seed: int = 0) -> Head:
    torch.manual_seed(seed)
    n, v, d = e.shape
    X = torch.from_numpy(e.reshape(n * v, d).astype(np.float32))
    Y = torch.from_numpy(np.repeat(y, v)).long()
    cnt = torch.bincount(Y, minlength=k).float().clamp(min=1)
    w = (cnt.sum() / cnt) ** 0.5
    m = Head(d, k)
    opt = torch.optim.AdamW(m.parameters(), 1e-3, weight_decay=0.05)
    steps = (len(Y) + 255) // 256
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


@torch.no_grad()
def probs(m: Head, e: np.ndarray) -> np.ndarray:
    n, v, d = e.shape
    return m(torch.from_numpy(e.reshape(n * v, d).astype(np.float32))).softmax(-1).view(n, v, -1).mean(1).numpy()


class Heads(torch.nn.Module):
    """description (B,768) -> (photo-type logits (B,3), condition logits (B,24))."""

    def __init__(self, gate: Head, skin: Head):
        super().__init__()
        self.gate, self.skin = gate, skin

    def forward(self, e):
        return self.gate(e), self.skin(e)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", type=Path, required=True)
    a = ap.parse_args()
    torch.set_num_threads(4)
    FEATS.mkdir(parents=True, exist_ok=True)
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = 4
    sess = ort.InferenceSession(str(export_dual()), so, providers=["CPUExecutionProvider"])
    raw, H = a.raw, len(ss.DERMNET_CLASSES)
    dn = raw / "dermnet"
    import glob
    from add_scin_photos import DIR as SCIN_DIR, cases as scin_cases
    rng = np.random.default_rng(11)          # the same SCIN split as ml/add_scin_photos.py
    cs = scin_cases()
    scin_test = {c["case"] for c in cs if rng.random() < 0.2}
    idx = {c: i for i, c in enumerate(ss.SKIN_CLASSES)}

    def scin(test):
        for c in cs:
            if (c["case"] in scin_test) != test:
                continue
            for p in (c["images"][:1] if test else c["images"]):
                f = SCIN_DIR / Path(p).name
                if f.exists():
                    yield Image.open(f), idx[c["label"]]
    files = sorted(glob.glob(str(raw / "normal" / "*" / "Normal" / "*")))
    faces = list(ss.iter_parquet([raw / "celeba" / "train0.parquet"], None, limit=2000))
    ham = {s: pd.read_csv(config.SPLIT_DIR / f"{s}.csv") for s in ("train", "test")}
    other = list(ss.iter_parquet([raw / "imagenette" / "train.parquet"], None, limit=3000))

    # skin photos (24 conditions): training with 2 views, test with the phone's 4
    tr = [extract("dermnet_train", ss.iter_parquet(sorted(dn.glob("train-*.parquet")), "label"), 2, sess, 15557),
          extract("normal_train", ((Image.open(f), H) for f in files if "/test/" not in f), 2, sess),
          extract("faces_train", ((im, H) for im, _ in faces[:700]), 2, sess),
          extract("scin_train", scin(False), 2, sess)]
    te = [extract("dermnet_test", ss.iter_parquet([dn / "test-00000-of-00001.parquet"], "label"), 4, sess, 4002),
          extract("normal_test", ((Image.open(f), H) for f in files if "/test/" in f), 4, sess),
          extract("faces_test", ((im, H) for im, _ in faces[1500:2000]), 4, sess)]
    sc_te = extract("scin_test", scin(True), 4, sess)
    # photo type: dermoscopy and general pictures
    ham_tr = extract("ham_train", ((Image.open(p), 0) for p in ham["train"].sample(2500, random_state=0).image_path), 2, sess)
    ham_te = extract("ham_test", ((Image.open(p), 0) for p in ham["test"].image_path), 4, sess)
    oth_tr = extract("other_train", ((im, 2) for im, _ in other[:2500]), 2, sess)
    oth_te = extract("other_test", ((im, 2) for im, _ in other[2500:]), 4, sess)

    e_tr = np.concatenate([x[0] for x in tr]).astype(np.float32)
    y_tr = np.concatenate([x[1] for x in tr]).astype(int)
    e_te = np.concatenate([x[0] for x in te]).astype(np.float32)
    y_te = np.concatenate([x[1] for x in te]).astype(int)
    k = len(ss.SKIN_CLASSES)
    print("skin train", e_tr.shape, "test", e_te.shape, "SCIN test", sc_te[0].shape, flush=True)
    skin = train(e_tr, y_tr, k)
    import improve_skin_head as ih
    res = {"skin_test": ih.scores(probs(skin, e_te), y_te, ss.SKIN_CLASSES),
           "skin_scin_test": ih.scores(probs(skin, sc_te[0].astype(np.float32)), sc_te[1].astype(int), ss.SKIN_CLASSES)}
    print(f"phone 24-condition head: DermNet test balanced acc {res['skin_test']['balanced_accuracy']:.4f}, "
          f"acc {res['skin_test']['accuracy']:.4f}, top-3 {res['skin_test']['top3_accuracy']:.4f}; SCIN test balanced acc "
          f"{res['skin_scin_test']['balanced_accuracy']:.4f}", flush=True)

    # photo-type check: skin photos (a sample, so the three kinds weigh about the same) vs dermoscopy vs not skin
    r = np.random.default_rng(0)
    pick = r.choice(len(e_tr), 5000, replace=False)
    g_tr = np.concatenate([ham_tr[0], e_tr[pick], oth_tr[0]]).astype(np.float32)
    gy_tr = np.concatenate([np.zeros(len(ham_tr[0])), np.ones(5000), np.full(len(oth_tr[0]), 2)]).astype(int)
    pick_te = r.choice(len(e_te), 1500, replace=False)
    g_te = np.concatenate([ham_te[0], e_te[pick_te], sc_te[0], oth_te[0]]).astype(np.float32)
    gy_te = np.concatenate([np.zeros(len(ham_te[0])), np.ones(1500 + len(sc_te[0])), np.full(len(oth_te[0]), 2)]).astype(int)
    gate = train(g_tr, gy_tr, 3, epochs=20)
    pg = probs(gate, g_te).argmax(1)
    res["photo_type_test"] = {"accuracy": float((pg == gy_te).mean()),
                              "per_type": {GATE[c]: float((pg[gy_te == c] == c).mean()) for c in range(3)},
                              "n": {GATE[c]: int((gy_te == c).sum()) for c in range(3)}}
    print("phone photo-type check:", json.dumps(res["photo_type_test"]), flush=True)

    # export both heads as one small model; the phone app gets it with the two-output DINOv2
    heads = Heads(gate, skin).eval()
    path = OUT / "phone_heads.onnx"
    torch.onnx.export(heads, (torch.randn(4, 768),), str(path), input_names=["embedding"], output_names=["photo_type", "conditions"],
                      opset_version=17, dynamic_axes={"embedding": {0: "batch"}, "photo_type": {0: "batch"}, "conditions": {0: "batch"}}, dynamo=False)
    for extra in OUT.glob("phone_heads.onnx.*"):
        extra.unlink()
    # the lesion output must behave like the phone's current DINOv2 model (same weights, one more output)
    old = ort.InferenceSession(str(OUT / "dino_int8.onnx"), so, providers=["CPUExecutionProvider"])
    x = np.stack(views(phone_pixels(Image.open(ham["test"].image_path.iloc[0])), 4)).astype(np.float32)
    diff = float(np.abs(old.run(None, {"input": x})[0] - sess.run(["logits"], {"input": x})[0]).max())
    res["lesion_logits_max_difference_vs_current"] = diff
    ok = res["skin_test"]["balanced_accuracy"] > 0.3 and res["photo_type_test"]["accuracy"] > 0.85 and diff < 0.5
    res["adopted"] = ok
    REPORT.write_text(json.dumps({"classes": ss.SKIN_CLASSES, "photo_types": GATE, **res}, indent=2))
    if ok:
        shutil.copy2(OUT / "dino_dual_int8.onnx", PUBLIC / "dino_dual_int8.onnx")
        shutil.copy2(path, PUBLIC / "phone_heads.onnx")
    print("adopted" if ok else "not adopted", f"(lesion output difference {diff:.4f})", flush=True)


if __name__ == "__main__":
    main()
