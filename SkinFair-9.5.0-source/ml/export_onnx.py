"""Export the deployed models to ONNX (+ int8) and keep a variant only if its test accuracy holds.

    python ml/export_onnx.py

For each network (EfficientNet-B0, DINOv2 ViT-S/14 head, CLIP ViT-B/32 vision tower) this writes an fp32 ONNX
graph and a dynamically int8-quantised one, then evaluates the full deployed pipeline (4-view TTA, 50/50
ensemble, temperature) on the held-out test split with PyTorch, ONNX fp32 and ONNX int8. A quantised model is
selected only when balanced accuracy and macro-F1 stay within 0.5 points of PyTorch. The choice and the measured
numbers go to models/onnx/onnx_config.json, which the backend reads (it falls back to PyTorch without it).
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from sklearn.metrics import balanced_accuracy_score, f1_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

OUT = config.MODELS_DIR / "onnx"
TOL = 0.005  # max allowed drop in balanced accuracy / macro-F1 (the backend reads onnx_config.json written below)


def export(model: torch.nn.Module, path: Path, size: int = 224, out_name: str = "logits") -> None:
    model.eval()
    x = torch.randn(2, 3, size, size)
    torch.onnx.export(model, (x,), str(path), input_names=["input"], output_names=[out_name], opset_version=17,
                      dynamic_axes={"input": {0: "batch"}, out_name: {0: "batch"}}, dynamo=False)


def quantize(src: Path, dst: Path) -> None:
    from onnxruntime.quantization import QuantType, quantize_dynamic
    quantize_dynamic(str(src), str(dst), weight_type=QuantType.QInt8, op_types_to_quantize=["MatMul", "Gemm"])


def session(path: Path):
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = config._env("ORT_THREADS", 4) if hasattr(config, "_env") else 4
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(str(path), so, providers=["CPUExecutionProvider"])


def tta_views(x: np.ndarray) -> np.ndarray:
    return np.concatenate([x, x[..., ::-1], x[..., ::-1, :], x[..., ::-1, ::-1]]).copy()


def softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(-1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(-1, keepdims=True)


def run_tta(fn, x: np.ndarray) -> np.ndarray:
    n = len(x)
    return softmax(fn(tta_views(x))).reshape(4, n, -1).mean(0)


class CnnClipWrapper(torch.nn.Module):
    def __init__(self, clip):
        super().__init__()
        self.clip = clip

    def forward(self, pixel_values):
        return self.clip(pixel_values=pixel_values).image_embeds


def score(p, y):
    pred = p.argmax(1)
    return {"acc": float((pred == y).mean()), "bal_acc": float(balanced_accuracy_score(y, pred)),
            "macro_f1": float(f1_score(y, pred, average="macro"))}


def main() -> None:
    torch.set_num_threads(4)
    OUT.mkdir(parents=True, exist_ok=True)
    from classifier import load_classifier
    from dataset import HAMDataset
    from skin_screening import ClipEncoder
    from train_dino_head import load_dino

    ens = json.loads((config.MODELS_DIR / "ensemble.json").read_text())
    temp = float(ens.get("temperature", 1.0))
    effnet, _ = load_classifier(config.MODELS_DIR / "best_model.pth", "cpu")
    members = [(m, float(m_["weight"])) for m_ in ens.get("members", []) for m in [load_dino(config.MODELS_DIR / m_["ckpt"])]]
    w_main = float(ens.get("main_weight", 1.0))

    paths = {"effnet": OUT / "effnet.onnx", "dino": OUT / "dino.onnx", "clip": OUT / "clip_vision.onnx"}
    export(effnet, paths["effnet"])
    if members:
        export(members[0][0], paths["dino"])
    clip = ClipEncoder("cpu").model.float().eval()
    export(CnnClipWrapper(clip), paths["clip"], out_name="image_embeds")
    for k, p in list(paths.items()):
        if p.exists():
            quantize(p, p.with_name(p.stem + "_int8.onnx"))
    print("exported", sorted(f.name for f in OUT.glob("*.onnx")), flush=True)

    df = pd.read_csv(config.SPLIT_DIR / "test.csv")
    cache = np.load(config.CACHE_DIR / f"test_{config.CACHE_SIZE}.npy")
    X = np.stack([HAMDataset(df, cache=cache, size=224)[i][0].numpy() for i in range(len(df))]).astype(np.float32)
    y = df["label"].to_numpy()

    def pipeline(f_main, f_member):
        out = []
        for s in range(0, len(X), 32):
            xb = X[s:s + 32]
            p = run_tta(f_main, xb) * w_main
            if f_member is not None:
                p = p + run_tta(f_member, xb) * members[0][1]
            p = p / (w_main + (members[0][1] if f_member is not None else 0))
            out.append(softmax(np.log(np.clip(p, 1e-8, 1)) / temp))
        return np.concatenate(out)

    def torch_fn(m):
        def f(x):
            with torch.no_grad():
                return m(torch.from_numpy(x)).float().numpy()
        return f

    def ort_fn(path):
        s = session(path)
        return lambda x: s.run(None, {"input": x})[0]

    variants = {
        "pytorch": (torch_fn(effnet), torch_fn(members[0][0]) if members else None),
        "onnx_fp32": (ort_fn(paths["effnet"]), ort_fn(paths["dino"]) if members else None),
        "onnx_int8_vit": (ort_fn(paths["effnet"]), ort_fn(OUT / "dino_int8.onnx") if members else None),
        "onnx_int8_all": (ort_fn(OUT / "effnet_int8.onnx"), ort_fn(OUT / "dino_int8.onnx") if members else None),
    }
    report = {}
    x1 = X[:1]
    for name, (fm, fd) in variants.items():
        sc = score(pipeline(fm, fd), y)
        for _ in range(3):  # warm-up
            run_tta(fm, x1)
            fd and run_tta(fd, x1)
        t = time.perf_counter()
        for _ in range(10):
            run_tta(fm, x1)
            fd and run_tta(fd, x1)
        sc["ms_per_image_tta"] = round((time.perf_counter() - t) / 10 * 1000, 1)
        report[name] = sc
        print(name, sc, flush=True)

    # CLIP embedding agreement (screening gate / skin heads run on these embeddings)
    enc = ClipEncoder("cpu")
    imgs = (np.load(config.CACHE_DIR / f"test_{config.CACHE_SIZE}.npy")[:64])
    from PIL import Image
    batch = np.stack([enc.prep(Image.fromarray(a)) for a in imgs])
    ref = enc.encode(batch)
    xb = ((torch.from_numpy(batch).permute(0, 3, 1, 2).float() / 255 - enc.mean) / enc.std).numpy()
    clip_rep = {}
    for k in ("clip_vision.onnx", "clip_vision_int8.onnx"):
        s = session(OUT / k)
        e = s.run(None, {"input": xb})[0]
        e = e / np.linalg.norm(e, axis=1, keepdims=True)
        t = time.perf_counter()
        for _ in range(10):
            s.run(None, {"input": xb[:1]})
        clip_rep[k] = {"min_cosine_vs_pytorch": float((e * ref).sum(1).min()),
                       "ms_per_image": round((time.perf_counter() - t) / 10 * 1000, 1)}
    t = time.perf_counter()
    for _ in range(10):
        enc.encode(batch[:1])
    clip_rep["pytorch_ms_per_image"] = round((time.perf_counter() - t) / 10 * 1000, 1)
    print("clip", clip_rep, flush=True)

    base = report["pytorch"]
    ok = lambda r: r["bal_acc"] >= base["bal_acc"] - TOL and r["macro_f1"] >= base["macro_f1"] - TOL  # noqa: E731
    order = ["onnx_int8_all", "onnx_int8_vit", "onnx_fp32"]
    chosen = next((v for v in order if ok(report[v])), "onnx_fp32")
    files = {"onnx_int8_all": ("effnet_int8.onnx", "dino_int8.onnx"), "onnx_int8_vit": ("effnet.onnx", "dino_int8.onnx"),
             "onnx_fp32": ("effnet.onnx", "dino.onnx")}[chosen]
    clip_file = "clip_vision_int8.onnx" if clip_rep["clip_vision_int8.onnx"]["min_cosine_vs_pytorch"] > 0.98 else "clip_vision.onnx"
    cfg = {"classifier": files[0], "member": files[1] if members else None, "clip": clip_file, "variant": chosen,
           "tolerance": TOL, "test": report, "clip_check": clip_rep}
    (OUT / "onnx_config.json").write_text(json.dumps(cfg, indent=2))
    print("chosen:", chosen, "clip:", clip_file)


if __name__ == "__main__":
    main()
