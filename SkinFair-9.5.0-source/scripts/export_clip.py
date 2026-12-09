"""Save the CLIP ViT-B/32 *vision* tower (fp16, ~175 MB) to models/clip-vision for offline use.

The skin-screening gate only needs image embeddings, so the text tower is dropped. The desktop build and
Docker image run this once; at runtime ml/skin_screening.py loads the local copy instead of downloading.

    python scripts/export_clip.py
"""
from pathlib import Path

import torch
from transformers import CLIPVisionModelWithProjection

OUT = Path(__file__).resolve().parents[1] / "models" / "clip-vision"

if __name__ == "__main__":
    m = CLIPVisionModelWithProjection.from_pretrained("openai/clip-vit-base-patch32", torch_dtype=torch.float16)
    m.save_pretrained(OUT, safe_serialization=True)
    print("saved", OUT, sum(f.stat().st_size for f in OUT.iterdir()) / 1e6, "MB")
