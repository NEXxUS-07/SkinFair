"""PanDerm (Yan et al., Nature Medicine 2025) image encoder, used as a frozen feature extractor.

Weights: PanDerm_Base (ViT-B/16) from https://github.com/SiyuanYan1/PanDerm, licence CC BY-NC-ND 4.0
(non-commercial research use, attribution, no modified versions). The checkpoint file is used exactly as published:
it is read unchanged and only its parameter names are matched to timm's ViT layout in memory. SkinFair trains a
separate small classifier head on the features (ml/train_panderm_head.py); the head is SkinFair's own work.

The checkpoint is not bundled with the app. Put ``panderm_bb_data6_checkpoint-499.pth`` in ``models/panderm/`` (or let
``python ml/panderm.py --download`` fetch it from the authors' Google Drive link).
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

CKPT_NAME = "panderm_bb_data6_checkpoint-499.pth"
DRIVE_ID = "17J4MjsZu3gdBP6xAQi_NMDVvH65a00HB"   # PanDerm_Base, as linked from the authors' README
VARIANTS = {   # name -> (checkpoint file, Google Drive id from the authors' README, size in MB)
    "base": (CKPT_NAME, DRIVE_ID, 343),
    "large": ("panderm_ll_data6_checkpoint-499.pth", "1SwEzaOlFV_gBKf2UzeowMC8z9UH7AQbE", 1419),
}
CREDIT = ("PanDerm (Yan S. et al., 'A multimodal vision foundation model for clinical dermatology', Nature Medicine 2025), "
          "CC BY-NC-ND 4.0, non-commercial use")
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
SIZE = 224


def _convert(sd: dict) -> dict:
    """Map the BEiT-style names in the checkpoint to timm VisionTransformer names (values untouched).
    The Large checkpoint keeps the image encoder under "encoder." next to pre-training parts, which are not used."""
    import torch
    if any(k.startswith("encoder.") for k in sd):
        sd = {k[len("encoder."):]: v for k, v in sd.items() if k.startswith("encoder.")}
    out = {}
    for k, v in sd.items():
        if k.endswith(".gamma_1"):
            out[k.replace(".gamma_1", ".ls1.gamma")] = v
        elif k.endswith(".gamma_2"):
            out[k.replace(".gamma_2", ".ls2.gamma")] = v
        elif k.endswith(".attn.q_bias"):
            vb = sd[k.replace("q_bias", "v_bias")]
            out[k.replace("q_bias", "qkv.bias")] = torch.cat([v, torch.zeros_like(v), vb])
        elif k.endswith(".attn.v_bias"):
            continue
        else:
            out[k] = v
    return out


class PanDerm:
    def __init__(self, ckpt: Path, device: str = "cpu", threads: int | None = None):
        import timm
        import torch
        if threads:
            torch.set_num_threads(threads)
        sd = torch.load(ckpt, map_location="cpu", weights_only=True)
        sd = _convert(sd.get("model", sd))
        dim = sd["cls_token"].shape[-1]                       # 768 Base, 1024 Large
        depth = 1 + max(int(k.split(".")[1]) for k in sd if k.startswith("blocks."))
        self.dim = dim
        self.model = timm.models.vision_transformer.VisionTransformer(
            img_size=SIZE, patch_size=16, embed_dim=dim, depth=depth, num_heads=dim // 64, mlp_ratio=4, qkv_bias=True,
            init_values=1e-5, num_classes=0, global_pool="token")
        missing, unexpected = self.model.load_state_dict(sd, strict=False)
        if missing or unexpected:
            raise RuntimeError(f"PanDerm checkpoint does not match: missing={missing[:5]} unexpected={unexpected[:5]}")
        self.model.eval().to(device)
        self.device = device

    @staticmethod
    def prep(img) -> np.ndarray:
        """PIL image -> CHW float32: shorter side to 224, centre crop, ImageNet normalisation."""
        from PIL import Image
        img = img.convert("RGB")
        w, h = img.size
        s = SIZE / min(w, h)
        img = img.resize((max(SIZE, round(w * s)), max(SIZE, round(h * s))), Image.BICUBIC)
        w, h = img.size
        l, t = (w - SIZE) // 2, (h - SIZE) // 2
        a = np.asarray(img.crop((l, t, l + SIZE, t + SIZE)), dtype=np.float32) / 255.0
        return ((a - MEAN) / STD).transpose(2, 0, 1)

    def features(self, imgs) -> np.ndarray:
        """List of PIL images -> (n, 2*dim): [CLS token, mean of patch tokens], both after the final norm."""
        import torch
        x = torch.from_numpy(np.stack([self.prep(i) for i in imgs])).to(self.device)
        with torch.inference_mode():
            t = self.model.forward_features(x)
        return torch.cat([t[:, 0], t[:, 1:].mean(1)], 1).cpu().numpy().astype(np.float32)


def download(dest: Path) -> Path:
    import gdown
    dest.parent.mkdir(parents=True, exist_ok=True)
    gdown.download(id=DRIVE_ID, output=str(dest), quiet=False)
    return dest


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    if "--download" in sys.argv:
        print(download(root / "models" / "panderm" / CKPT_NAME))
