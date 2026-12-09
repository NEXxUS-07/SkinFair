"""Optional Celery worker for long-running diffusion jobs.

    celery -A tasks worker --loglevel=info

POST /api/generate runs synchronously by default (fast with DDIM on CPU for
<=16 images). For bigger jobs enqueue ``generate_batch.delay(cls, n)``.
"""
from __future__ import annotations

from celery import Celery

from config import settings

celery_app = Celery("skinfair", broker=settings.CELERY_BROKER_URL, backend=settings.CELERY_BROKER_URL)
celery_app.conf.update(task_track_started=True, worker_prefetch_multiplier=1)
app = celery_app  # `celery -A tasks` looks for `app`


@celery_app.task(name="generate_batch")
def generate_batch(class_label: str, num_images: int, steps: int = 50, guidance: float = 2.0) -> list[str]:
    from database import SessionLocal
    from services.diffusion_service import generate_and_store
    from services.ml_service import MLService

    svc = MLService.instance()
    if svc.diffusion is None:
        svc.load()
    out: list[str] = []
    with SessionLocal() as db:
        for start in range(0, num_images, 16):
            rows, _ = generate_and_store(db, class_label, min(16, num_images - start), steps, guidance, None)
            out += [r.image_path for r in rows]
    return out
