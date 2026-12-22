"""Heat map for the EfficientNet classifier (pytorch-grad-cam).

9.8: the method is chosen by checking each candidate against 1,500 dermatologist-drawn lesion outlines
(ml/eval_heatmaps.py -> results/heatmap_eval.json); the winner is written to models/heatmap.json and used here.
Methods: gradcam (until 9.7), gradcam++, hirescam, layercam (last layer); gradcam_stage / layercam_stage (one stage
earlier, 14 x 14, finer); fusion (LayerCAM 14 x 14 x Grad-CAM++ last layer, geometric mean).
"""
from __future__ import annotations

import numpy as np
import torch
import json
from pathlib import Path

from pytorch_grad_cam import GradCAM, GradCAMPlusPlus, HiResCAM, LayerCAM
from pytorch_grad_cam.utils.image import show_cam_on_image
from pytorch_grad_cam.utils.model_targets import ClassifierOutputTarget


def target_layer(model: torch.nn.Module) -> torch.nn.Module:
    """Last convolutional layer of a timm EfficientNet (``conv_head``)."""
    if hasattr(model, "conv_head"):
        return model.conv_head
    convs = [m for m in model.modules() if isinstance(m, torch.nn.Conv2d)]
    return convs[-1]


# eval_heatmaps.py names -> method keys
EVAL_NAMES = {
    "Grad-CAM (last layer, until 9.7)": "gradcam", "Grad-CAM++ (last layer)": "gradcam++",
    "HiResCAM (last layer)": "hirescam", "LayerCAM (last layer)": "layercam",
    "Grad-CAM (14x14 stage)": "gradcam_stage", "LayerCAM (14x14 stage)": "layercam_stage",
    "Fusion: LayerCAM 14x14 x Grad-CAM++ last": "fusion",
}
LABELS = {"gradcam": "Grad-CAM", "gradcam++": "Grad-CAM++", "hirescam": "HiResCAM", "layercam": "LayerCAM",
          "gradcam_stage": "Grad-CAM (fine)", "layercam_stage": "LayerCAM (fine)", "fusion": "LayerCAM x Grad-CAM++"}


def chosen_method(models_dir: Path | None = None) -> str:
    try:
        f = Path(models_dir or Path(__file__).resolve().parent.parent / "models") / "heatmap.json"
        m = json.loads(f.read_text()).get("method", "gradcam")
        return m if m in LABELS else "gradcam"
    except (OSError, ValueError):
        return "gradcam"


def build_cams(model: torch.nn.Module, method: str) -> list:
    last = target_layer(model)
    stage = model.blocks[-2] if hasattr(model, "blocks") else last
    return {
        "gradcam": lambda: [GradCAM(model, [last])], "gradcam++": lambda: [GradCAMPlusPlus(model, [last])],
        "hirescam": lambda: [HiResCAM(model, [last])], "layercam": lambda: [LayerCAM(model, [last])],
        "gradcam_stage": lambda: [GradCAM(model, [stage])], "layercam_stage": lambda: [LayerCAM(model, [stage])],
        "fusion": lambda: [LayerCAM(model, [stage]), GradCAMPlusPlus(model, [last])],
    }[method]()


class GradCAMExplainer:
    def __init__(self, model: torch.nn.Module, method: str | None = None, models_dir: Path | None = None):
        self.model = model.eval()
        self.method = method or chosen_method(models_dir)
        self.label = LABELS[self.method]
        self.cams = build_cams(model, self.method)

    def heatmaps(self, x: torch.Tensor, classes: list[int] | None = None) -> np.ndarray:
        """Batch heat maps. ``x`` (N,3,H,W) normalised; returns (N,H,W) in [0,1]."""
        targets = [ClassifierOutputTarget(c) for c in classes] if classes is not None else None
        with torch.enable_grad():
            maps = [c(input_tensor=x, targets=targets) for c in self.cams]
        if len(maps) == 1:
            return maps[0]
        m = np.sqrt(np.clip(maps[0], 0, None) * np.clip(maps[1], 0, None))
        return m / (m.reshape(len(m), -1).max(1)[:, None, None] + 1e-8)

    @staticmethod
    def overlay(rgb: np.ndarray, cam: np.ndarray, alpha: float = 0.45) -> np.ndarray:
        """``rgb`` uint8 (H,W,3) → uint8 overlay with a jet heatmap."""
        return show_cam_on_image(rgb.astype(np.float32) / 255.0, cam, use_rgb=True, image_weight=1 - alpha)
