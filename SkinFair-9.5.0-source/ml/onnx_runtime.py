"""ONNX Runtime inference for the deployed networks (selected and verified by export_onnx.py).

Used by the backend when models/onnx/onnx_config.json exists and onnxruntime is installed; otherwise the PyTorch
models are used. Grad-CAM, SHAP and the diffusion generator always use PyTorch.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np


def _softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(-1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(-1, keepdims=True)


class OrtModel:
    def __init__(self, path: Path, threads: int):
        import onnxruntime as ort
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        so.inter_op_num_threads = 1
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.sess = ort.InferenceSession(str(path), so, providers=["CPUExecutionProvider"])
        self.name = Path(path).name

    def __call__(self, x: np.ndarray) -> np.ndarray:
        return self.sess.run(None, {"input": np.ascontiguousarray(x, dtype=np.float32)})[0]

    def probs(self, x: np.ndarray, tta: bool) -> np.ndarray:
        """Softmax probabilities for a (1,3,H,W) batch, averaged over 4 flips when tta."""
        if not tta:
            return _softmax(self(x))[0]
        views = np.concatenate([x, x[..., ::-1], x[..., ::-1, :], x[..., ::-1, ::-1]])
        return _softmax(self(views)).mean(0)


def load(models_dir: Path, threads: int = 4) -> dict | None:
    if os.getenv("USE_ONNX", "1") == "0":
        return None
    cfg_p = Path(models_dir) / "onnx" / "onnx_config.json"
    if not cfg_p.exists():
        return None
    try:
        import onnxruntime  # noqa: F401
    except ImportError:
        return None
    cfg = json.loads(cfg_p.read_text())
    d = cfg_p.parent
    out = {"config": cfg, "main": OrtModel(d / cfg["classifier"], threads)}
    out["member"] = OrtModel(d / cfg["member"], threads) if cfg.get("member") else None
    out["clip"] = OrtModel(d / cfg["clip"], threads) if cfg.get("clip") and (d / cfg["clip"]).exists() else None
    # extra models added later (e.g. the ISIC 2019 model from ml/notebooks/train_isic_colab.ipynb, added by
    # ml/integrate_isic_model.py): [{"file": "isic.onnx", "img_size": 384, "weight": 0.4}]
    out["extra"] = [(OrtModel(d / e["file"], threads), int(e.get("img_size", 224)), float(e.get("weight", 0)),
                     bool(e.get("crop")))                      # 9.10: centre square crop first (models trained so)
                    for e in cfg.get("extra", []) if (d / e["file"]).exists() and float(e.get("weight", 0)) > 0]
    return out
