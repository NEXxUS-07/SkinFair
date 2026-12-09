"""Diffusion generation service — thin layer that also records images in the DB."""
from __future__ import annotations

import time

from sqlalchemy.orm import Session

from config import settings
from models.db_models import SyntheticImage
from services.ml_service import MLService


def generate_and_store(db: Session, class_label: str, num_images: int, steps: int, guidance: float,
                       seed: int | None) -> tuple[list[SyntheticImage], int]:
    t = time.perf_counter()
    svc = MLService.instance()
    urls = svc.generate(class_label, num_images, steps, guidance, seed)
    fid = None
    try:
        import json

        m = json.loads((settings.RESULTS_DIR / "metrics.json").read_text())["diffusion"]
        fid = m["per_class"].get(class_label, {}).get("fid")
    except Exception:  # noqa: BLE001
        pass
    rows = [SyntheticImage(class_label=class_label, image_path=u, fid_score=fid,
                           generation_model_version=f"ddpm-e{svc.diffusion_info.get('epoch')}") for u in urls]
    db.add_all(rows)
    db.commit()
    return rows, int((time.perf_counter() - t) * 1000)
