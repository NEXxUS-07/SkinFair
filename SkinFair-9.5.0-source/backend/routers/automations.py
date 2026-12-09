"""Automation engine API: list jobs and runs (everyone), pause/resume, change interval, run now (admin)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from config import settings
from database import get_db
from models.db_models import AutomationJob, AutomationRun, User
from services import email_service
from services.audit_service import audit
from services.auth_service import get_current_user, require_admin
from services.automation_service import JOBS, run_job

router = APIRouter(prefix="/automations", tags=["automations"])


class JobUpdate(BaseModel):
    enabled: bool | None = None
    interval_minutes: int | None = Field(default=None, ge=5, le=60 * 24 * 31)


def _run_out(r: AutomationRun | None) -> dict | None:
    if r is None:
        return None
    return {"id": str(r.id), "job_key": r.job_key, "trigger": r.trigger, "status": r.status, "summary": r.summary,
            "started_at": r.started_at, "finished_at": r.finished_at,
            "duration_ms": int((r.finished_at - r.started_at).total_seconds() * 1000) if r.finished_at else None,
            "details": {k: v for k, v in (r.details or {}).items() if k != "traceback"}}


def _job_out(db: Session, j: AutomationJob) -> dict:
    d = JOBS[j.key]
    last = db.query(AutomationRun).filter(AutomationRun.job_key == j.key).order_by(AutomationRun.started_at.desc()).first()
    return {"key": j.key, "title": d.title, "description": d.description, "enabled": j.enabled,
            "interval_minutes": j.interval_minutes, "next_run_at": j.next_run_at if j.enabled else None,
            "last_run_at": j.last_run_at, "last_status": j.last_status, "last_run": _run_out(last)}


@router.get("")
def list_jobs(db: Session = Depends(get_db), _: User = Depends(get_current_user)) -> dict:
    jobs = [_job_out(db, j) for j in db.query(AutomationJob).all() if j.key in JOBS]
    jobs.sort(key=lambda j: list(JOBS).index(j["key"]))
    return {"scheduler": "running" if settings.AUTOMATION_ENABLED else "disabled",
            "email": "smtp" if email_service.is_configured() else "outbox", "jobs": jobs}


@router.get("/runs")
def runs(job: str | None = None, limit: int = Query(30, ge=1, le=200), db: Session = Depends(get_db),
         _: User = Depends(get_current_user)) -> list[dict]:
    q = db.query(AutomationRun)
    if job:
        q = q.filter(AutomationRun.job_key == job)
    return [_run_out(r) for r in q.order_by(AutomationRun.started_at.desc()).limit(limit).all()]


@router.patch("/{key}")
def update_job(key: str, body: JobUpdate, request: Request, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)) -> dict:
    j = db.get(AutomationJob, key)
    if j is None or key not in JOBS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown job")
    if body.interval_minutes is not None:
        j.interval_minutes = body.interval_minutes
        j.next_run_at = datetime.now(timezone.utc) + timedelta(minutes=body.interval_minutes)
    if body.enabled is not None:
        j.enabled = body.enabled
        if body.enabled and j.next_run_at is None:
            j.next_run_at = datetime.now(timezone.utc) + timedelta(minutes=1)
    db.commit()
    audit(db, request, "automation.update", admin, target_type="job", target_id=key, details=body.model_dump(exclude_none=True))
    return _job_out(db, j)


@router.post("/{key}/run")
async def run_now(key: str, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    if key not in JOBS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown job")
    run = await run_in_threadpool(run_job, key, "manual")
    audit(db, request, "automation.run", admin, target_type="job", target_id=key, outcome="success" if run.status == "ok" else "failure")
    return _run_out(run)
