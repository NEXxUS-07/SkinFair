"""POST /api/assistant/chat — questions about a result or skin conditions."""
from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from database import get_db
from services.audit_service import audit
from pydantic import BaseModel, Field

from limiter import limiter
from models.db_models import User
from services.assistant_service import answer, claude_available
from services.auth_service import feature_required, get_current_user

router = APIRouter(prefix="/assistant", tags=["assistant"])


class ChatTurn(BaseModel):
    role: str
    content: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    context: dict | None = None
    history: list[ChatTurn] = []


@router.post("/chat")
@limiter.limit("30/minute")
def chat(request: Request, body: ChatRequest, _: User = Depends(feature_required("assistant"))) -> dict:
    return answer(body.message, body.context, [h.model_dump() for h in body.history])


@router.get("/status")
def status(_: User = Depends(get_current_user)) -> dict:
    from services import ollama_service
    local = ollama_service.enabled_for("use_for_assistant")
    return {"claude": claude_available(), "ollama": local,
            "model": ollama_service.config()["model"] if local else "claude-opus-5-5" if claude_available() else None}


class SummaryRequest(BaseModel):
    prediction_id: uuid.UUID
    audience: Literal["clinician", "patient"] = "clinician"


@router.post("/summary")
@limiter.limit("20/minute")
def summary(request: Request, body: SummaryRequest, db: Session = Depends(get_db),
            user: User = Depends(feature_required("assistant"))) -> dict:
    """Short clinician note or patient-friendly summary of one analysis (local model, or a fixed template)."""
    from routers.history import _get
    from services import ollama_service
    p = _get(db, user, body.prediction_id)
    out = ollama_service.summarize(p, body.audience)
    audit(db, request, "prediction.summary", user, target_type="prediction", target_id=p.id, patient_ref=p.patient_ref,
          details={"audience": body.audience, "source": out["source"]})
    return out
