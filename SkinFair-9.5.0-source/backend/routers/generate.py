"""POST /api/generate — class-conditional DDPM synthesis."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import desc
from sqlalchemy.orm import Session

from config import settings
from database import get_db
from limiter import limiter
from models.db_models import SyntheticImage, User
from schemas.prediction import GeneratedImage, GenerateRequest, GenerateResponse
from services.auth_service import feature_required, get_current_user
from services.diffusion_service import generate_and_store
from services.ml_service import MLService, ModelNotReadyError

router = APIRouter(prefix="/generate", tags=["generate"])


@router.post("", response_model=GenerateResponse)
@limiter.limit(settings.RATE_LIMIT_GENERATE)
def generate(request: Request, body: GenerateRequest, db: Session = Depends(get_db),
             _: User = Depends(feature_required("generator"))) -> GenerateResponse:
    if body.num_images > settings.MAX_GENERATE:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"max {settings.MAX_GENERATE} images per request")
    try:
        rows, ms = generate_and_store(db, body.class_label, body.num_images, body.steps, body.guidance, body.seed)
    except ModelNotReadyError as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(e)) from e
    info = MLService.instance().diffusion_info
    return GenerateResponse(
        class_label=body.class_label, elapsed_ms=ms, model_version=f"ddpm-e{info.get('epoch')}",
        resolution=info.get("img_size") or 64,
        images=[GeneratedImage(id=r.id, class_label=r.class_label, url=r.image_path, created_at=r.created_at)
                for r in rows])


@router.get("/recent", response_model=list[GeneratedImage])
def recent(class_label: str | None = None, limit: int = Query(24, le=100), db: Session = Depends(get_db),
           _: User = Depends(get_current_user)) -> list[GeneratedImage]:
    q = db.query(SyntheticImage).filter(SyntheticImage.is_used_in_training.is_(False))
    if class_label:
        q = q.filter(SyntheticImage.class_label == class_label)
    return [GeneratedImage(id=r.id, class_label=r.class_label, url=r.image_path, created_at=r.created_at)
            for r in q.order_by(desc(SyntheticImage.created_at)).limit(limit)]
