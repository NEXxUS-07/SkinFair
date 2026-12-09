"""Prompt 1B — class-conditional DDPM for skin-lesion synthesis.

U-Net (HuggingFace ``diffusers.UNet2DModel``) conditioned on the lesion class
through a learned label embedding that is added to the timestep embedding.
Index ``len(CLASSES)`` is a "null" label used for classifier-free guidance:
labels are dropped with probability ``p_uncond`` during training and at
sampling time ``eps = eps_uncond + w * (eps_cond - eps_uncond)``.

Training uses the standard 1000-step linear beta schedule; sampling uses DDIM
(50 steps by default) which gives near-identical samples ~20x faster.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import torch
from diffusers import DDIMScheduler, DDPMScheduler, UNet2DModel
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

NUM_CLASSES = len(config.CLASSES)
NULL_CLASS = NUM_CLASSES


def build_unet(img_size: int = config.DIFF_IMG_SIZE, base: int = 64) -> UNet2DModel:
    if img_size <= 64:
        channels = (base, base * 2, base * 2, base * 4)
        down = ("DownBlock2D", "DownBlock2D", "AttnDownBlock2D", "DownBlock2D")
        up = ("UpBlock2D", "AttnUpBlock2D", "UpBlock2D", "UpBlock2D")
    else:  # 224px (GPU) — deeper network
        channels = (base, base, base * 2, base * 2, base * 4, base * 4)
        down = ("DownBlock2D",) * 4 + ("AttnDownBlock2D", "DownBlock2D")
        up = ("UpBlock2D", "AttnUpBlock2D") + ("UpBlock2D",) * 4
    return UNet2DModel(
        sample_size=img_size,
        in_channels=3,
        out_channels=3,
        layers_per_block=2,
        block_out_channels=channels,
        down_block_types=down,
        up_block_types=up,
        num_class_embeds=NUM_CLASSES + 1,  # +1 = null label for CFG
    )


def train_scheduler() -> DDPMScheduler:
    return DDPMScheduler(num_train_timesteps=config.DIFF_TIMESTEPS, beta_schedule="linear")


class ConditionalDDPM(torch.nn.Module):
    def __init__(self, img_size: int = config.DIFF_IMG_SIZE, base: int = 64, p_uncond: float = 0.1):
        super().__init__()
        self.unet = build_unet(img_size, base)
        self.img_size = img_size
        self.p_uncond = p_uncond
        self.noise_sched = train_scheduler()

    def loss(self, x0: torch.Tensor, y: torch.Tensor) -> torch.Tensor:
        b = x0.shape[0]
        noise = torch.randn_like(x0)
        t = torch.randint(0, self.noise_sched.config.num_train_timesteps, (b,), device=x0.device)
        xt = self.noise_sched.add_noise(x0, noise, t)
        y = torch.where(torch.rand(b, device=x0.device) < self.p_uncond, torch.full_like(y, NULL_CLASS), y)
        pred = self.unet(xt, t, class_labels=y).sample
        return torch.nn.functional.mse_loss(pred, noise)

    @torch.no_grad()
    def sample(self, labels: torch.Tensor, steps: int = config.DIFF_SAMPLE_STEPS,
               guidance: float = 2.0, generator: torch.Generator | None = None) -> torch.Tensor:
        """Returns images in [0, 1], shape (N, 3, H, W)."""
        dev = next(self.parameters()).device
        sched = DDIMScheduler.from_config(self.noise_sched.config)
        sched.set_timesteps(steps)
        n = labels.shape[0]
        x = torch.randn((n, 3, self.img_size, self.img_size), generator=generator, device="cpu").to(dev)
        labels = labels.to(dev)
        null = torch.full_like(labels, NULL_CLASS)
        for t in sched.timesteps:
            tt = torch.full((n,), int(t), device=dev, dtype=torch.long)
            eps = self.unet(torch.cat([x, x]), torch.cat([tt, tt]), class_labels=torch.cat([labels, null])).sample
            e_c, e_u = eps.chunk(2)
            eps = e_u + guidance * (e_c - e_u)
            x = sched.step(eps, t, x, eta=0.0).prev_sample
        return (x.clamp(-1, 1) + 1) / 2


def save_checkpoint(model: ConditionalDDPM, path: Path, **extra) -> None:
    torch.save({"state_dict": model.unet.state_dict(), "img_size": model.img_size,
                "unet_config": dict(model.unet.config), "classes": config.CLASSES, **extra}, path)


def load_checkpoint(path: Path, device: str = "cpu") -> ConditionalDDPM:
    ck = torch.load(path, map_location=device, weights_only=False)
    m = ConditionalDDPM(img_size=ck["img_size"])
    m.unet = UNet2DModel.from_config(ck["unet_config"])
    m.unet.load_state_dict(ck["state_dict"])
    return m.to(device).eval()


def to_pil(batch: torch.Tensor) -> list[Image.Image]:
    arr = (batch.permute(0, 2, 3, 1).cpu().numpy() * 255).round().astype(np.uint8)
    return [Image.fromarray(a) for a in arr]
