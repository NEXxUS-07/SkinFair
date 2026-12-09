"""Similar cases: the labelled reference pictures (backend/similar, see ml/build_similar_cases.py) closest to a photo.

Closeness is the cosine similarity of the CLIP ViT-B/32 embeddings the app already computes for every photo, so
the search is one small matrix product. Everyday skin photos are compared with everyday skin photos, dermoscopy
with dermoscopy. Decision support: the pictures show what similar-looking, dermatologist-labelled cases were.
"""
from __future__ import annotations

import json
import logging
import threading
from pathlib import Path

import numpy as np

log = logging.getLogger("skinfair.similar")
DIR = Path(__file__).resolve().parents[1] / "similar"
_lock = threading.Lock()
_index: dict | None = None
LESION = {"akiec": "Actinic keratosis", "bcc": "Basal cell carcinoma", "bkl": "Benign keratosis",
          "df": "Dermatofibroma", "mel": "Melanoma", "nv": "Melanocytic nevus (mole)", "vasc": "Vascular lesion"}


def _load() -> dict | None:
    global _index
    with _lock:
        if _index is None:
            try:
                emb = np.load(DIR / "index.npz")["emb"].astype(np.float32)
                items = json.loads((DIR / "index.json").read_text())
                _index = {"emb": emb, "items": items, "kind": np.array([i["kind"] for i in items])}
            except FileNotFoundError:
                _index = {}
            except Exception:  # noqa: BLE001
                log.exception("similar-case index could not be read")
                _index = {}
        return _index or None


def find(embedding, kind: str, k: int = 3) -> list[dict]:
    """The k closest reference pictures of this kind ("clinical" or "dermoscopy")."""
    idx = _load()
    if idx is None or embedding is None:
        return []
    e = np.asarray(embedding, dtype=np.float32).reshape(-1)
    e = e / (np.linalg.norm(e) + 1e-8)
    mask = idx["kind"] == kind
    if not mask.any():
        return []
    sims = idx["emb"] @ e
    sims[~mask] = -2
    out = []
    for i in np.argsort(-sims)[:k]:
        it = idx["items"][int(i)]
        label = LESION.get(it["label"], it["label"])
        out.append({"url": f"/similar/{it['file']}", "label": label, "code": it["label"], "caption": it["caption"],
                    "credit": it["credit"], "similarity": round(float(sims[i]), 3)})
    return out
