"""Reads the evaluation artefacts produced by the ML pipeline (results/*.json)
and mirrors them into the database tables model_metrics / fairness_reports."""
from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path

from sqlalchemy.orm import Session

from config import settings
from models.db_models import FairnessReport, ModelMetric, SyntheticImage

log = logging.getLogger("skinfair.results")
CLASSES = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]


def _read(name: str) -> dict | None:
    p: Path = settings.RESULTS_DIR / name
    return json.loads(p.read_text()) if p.exists() else None


@lru_cache
def artefacts() -> dict:
    return {
        "baseline": _read("baseline_metrics.json"),
        "balanced": _read("balanced_metrics.json"),
        "fairness": _read("fairness_report.json"),
        "metrics": _read("metrics.json") or {},
        "summary": _read("summary.json"),
        "dataset": _read("dataset_summary.json"),
        "deployed": _read("deployed_model.json") or {"run": "balanced"},
        "screening": _read("screening_metrics.json"),
        "deployed_metrics": _read("deployed_metrics.json"),
        "ensemble": _read("ensemble_metrics.json"),
    }


def deployed_metrics() -> dict | None:
    a = artefacts()
    return a.get("deployed_metrics") or a.get(a["deployed"]["run"]) or a.get("balanced") or a.get("baseline")


def seed(db: Session) -> None:
    a = artefacts()
    if db.query(ModelMetric).count() == 0:
        for run in ("baseline", "balanced"):
            m = a.get(run)
            if not m:
                continue
            for c in CLASSES:
                pc = m["per_class"][c]
                db.add(ModelMetric(model_version=f"effnet-{run}-v1", dataset_type=run, class_name=c,
                                   accuracy=pc["accuracy"], precision=pc["precision"], recall=pc["recall"],
                                   f1_score=pc["f1"], auc_roc=pc["auc_roc"],
                                   demographic_parity_diff=pc.get("demographic_parity_diff")))
    fr = a.get("fairness")
    if fr and db.query(FairnessReport).count() == 0:
        for key in ("before_balancing", "after_balancing"):
            if key in fr:
                r = fr[key]
                db.add(FairnessReport(report_type=key, class_distribution=r["class_distribution"],
                                      imbalance_ratio=r["imbalance_ratio"],
                                      demographic_parity_score=r["demographic_parity_difference"],
                                      generated_count_per_class=fr.get("generated_count_per_class", {})
                                      if key == "after_balancing" else {}))
    if fr and db.query(SyntheticImage).filter(SyntheticImage.is_used_in_training.is_(True)).count() == 0:
        fid = (a["metrics"].get("diffusion") or {}).get("per_class", {})
        for c, n in (fr.get("generated_count_per_class") or {}).items():
            db.add_all([SyntheticImage(class_label=c, image_path=f"data/synthetic/{c}/syn_{c}_{i:05d}.png",
                                       fid_score=(fid.get(c) or {}).get("fid"), generation_model_version="ddpm-train",
                                       is_used_in_training=True) for i in range(n)])
    db.commit()
    log.info("results seeded into database")
