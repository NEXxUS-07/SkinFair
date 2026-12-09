"""Prompt 2B — Grad-CAM for the EfficientNet classifier (pytorch-grad-cam)."""
from __future__ import annotations

import numpy as np
import torch
from pytorch_grad_cam import GradCAM
from pytorch_grad_cam.utils.image import show_cam_on_image
from pytorch_grad_cam.utils.model_targets import ClassifierOutputTarget


def target_layer(model: torch.nn.Module) -> torch.nn.Module:
    """Last convolutional layer of a timm EfficientNet (``conv_head``)."""
    if hasattr(model, "conv_head"):
        return model.conv_head
    convs = [m for m in model.modules() if isinstance(m, torch.nn.Conv2d)]
    return convs[-1]


class GradCAMExplainer:
    def __init__(self, model: torch.nn.Module):
        self.model = model.eval()
        self.cam = GradCAM(model=model, target_layers=[target_layer(model)])

    def heatmaps(self, x: torch.Tensor, classes: list[int] | None = None) -> np.ndarray:
        """Batch Grad-CAM. ``x`` (N,3,H,W) normalised; returns (N,H,W) in [0,1]."""
        targets = [ClassifierOutputTarget(c) for c in classes] if classes is not None else None
        with torch.enable_grad():
            return self.cam(input_tensor=x, targets=targets)

    @staticmethod
    def overlay(rgb: np.ndarray, cam: np.ndarray, alpha: float = 0.45) -> np.ndarray:
        """``rgb`` uint8 (H,W,3) → uint8 overlay with a jet heatmap."""
        return show_cam_on_image(rgb.astype(np.float32) / 255.0, cam, use_rgb=True, image_weight=1 - alpha)
