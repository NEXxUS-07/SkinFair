"""GET /api/metrics/fairness — baseline vs fairness-balanced evaluation."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from database import get_db
from models.db_models import FairnessReport, ModelMetric, User
from services.auth_service import get_current_user
from services.ml_service import CLASS_INFO
from services.results_service import CLASSES, artefacts

router = APIRouter(prefix="/metrics", tags=["metrics"])


def _improvement(before: float, after: float, lower_is_better: bool) -> float:
    if before == 0:
        return 0.0
    return ((before - after) / abs(before) if lower_is_better else (after - before) / abs(before)) * 100


def _run_summary(m: dict) -> dict:
    f = m["fairness"]
    return {
        "accuracy": m["accuracy"], "balanced_accuracy": m["balanced_accuracy"], "macro_f1": m["macro_f1"],
        "macro_precision": m["macro_precision"], "macro_recall": m["macro_recall"],
        "macro_auc_roc": m["macro_auc_roc"], "weighted_f1": m["weighted_f1"],
        "fairness_score": f["fairness_score"], "recall_gap": f["recall_gap"],
        "min_class_recall": f["min_class_recall"],
        "dpd_sex": f["demographic_parity_difference"]["sex"]["mean"],
        "eod_sex": f["equal_opportunity_difference"]["sex"]["mean"],
        "dpd_age": f["demographic_parity_difference"]["age_group"]["mean"],
        "eod_age": f["equal_opportunity_difference"]["age_group"]["mean"],
        "n_test": m["n_test"],
    }


@router.get("/fairness")
def fairness(db: Session = Depends(get_db), _: User = Depends(get_current_user)) -> dict:
    a = artefacts()
    base, bal = a.get("baseline"), a.get("balanced")
    if not base and not bal:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No evaluation results yet — run the ML pipeline")
    before, after = base or bal, bal or base

    # per-class metrics come from the model_metrics table
    rows = db.query(ModelMetric).all()
    by = {(r.dataset_type, r.class_name): r for r in rows}

    def pc(run: str, c: str, k: str):
        r = by.get((run, c))
        if r is not None:
            return {"recall": r.recall, "f1": r.f1_score, "precision": r.precision, "auc_roc": r.auc_roc,
                    "accuracy": r.accuracy}[k]
        src = base if run == "baseline" else bal
        return src["per_class"][c]["f1" if k == "f1" else k] if src else None

    per_class = [{
        "class": c, "name": CLASS_INFO[c][0], "support": after["per_class"][c]["support"],
        **{f"before_{k}": pc("baseline", c, k) for k in ("recall", "f1", "precision", "auc_roc")},
        **{f"after_{k}": pc("balanced", c, k) for k in ("recall", "f1", "precision", "auc_roc")},
        "before_eod": before["per_class"][c]["equal_opportunity_diff"],
        "after_eod": after["per_class"][c]["equal_opportunity_diff"],
    } for c in CLASSES]

    sb, sa = _run_summary(before), _run_summary(after)
    cards = []
    for key, label, desc in (
        ("dpd_sex", "Demographic Parity Difference",
         "Mean gap in predicted-class rates between male and female patients"),
        ("eod_sex", "Equal Opportunity Difference", "Mean gap in true-positive rate between male and female patients"),
        ("recall_gap", "Average Recall Gap", "Best-served class recall minus worst-served class recall"),
    ):
        cards.append({"key": key, "metric": label, "description": desc, "before": sb[key], "after": sa[key],
                      "lower_is_better": True, "improvement_pct": _improvement(sb[key], sa[key], True)})

    reports = {r.report_type: r for r in db.query(FairnessReport).all()}
    fr = a.get("fairness") or {}
    return {
        "classes": CLASSES,
        "class_names": {c: CLASS_INFO[c][0] for c in CLASSES},
        "deployed_run": a["deployed"]["run"],
        "runs": {"baseline": sb, "balanced": sa},
        "per_class": per_class,
        "summary_cards": cards,
        "confusion_matrix": {"labels": CLASSES, "baseline": before["confusion_matrix"],
                             "balanced": after["confusion_matrix"]},
        "roc_curves": {"baseline": before.get("roc_curve"), "balanced": after.get("roc_curve")},
        "dataset": {
            k: {"class_distribution": r.class_distribution, "imbalance_ratio": r.imbalance_ratio,
                "demographic_parity_difference": r.demographic_parity_score,
                "generated_count_per_class": r.generated_count_per_class}
            for k, r in reports.items()
        },
        "real_vs_synthetic": (fr.get("after_balancing") or {}).get("real_vs_synthetic"),
        "balancing_strategy": fr.get("strategy"),
        "probe": fr.get("probe"),
        "diffusion": a["metrics"].get("diffusion"),
        "report_summary": a.get("summary"),
    }


@router.get("/model")
def model_info(_: User = Depends(get_current_user)) -> dict:
    """Model card: architecture, data, training history, headline metrics."""
    import json

    from config import settings
    from services.ml_service import MLService

    a = artefacts()
    svc = MLService.instance()
    run = a["deployed"]["run"]
    hist_p = settings.MODELS_DIR / run / "training_history.json"
    ck = {}
    if svc.explainer is not None:
        m = svc.explainer.model
        ck = {"backbone": getattr(m, "default_cfg", {}).get("architecture", "efficientnet"),
              "parameters_m": round(sum(p.numel() for p in m.parameters()) / 1e6, 2), "img_size": svc.explainer.size}
        for member, w in svc.ensemble:  # e.g. the DINOv2 ViT-S/14 head averaged with the EfficientNet
            name = "DINOv2 ViT-S/14 + MLP head" if hasattr(member, "backbone") else "EfficientNet"
            ck["backbone"] += f" + {name} (ensemble, weight {w:g})"
            ck["parameters_m"] = round(ck["parameters_m"] + sum(p.numel() for p in member.parameters()) / 1e6, 2)
        ck["temperature"] = svc.temperature
    dm = a.get("deployed_metrics") or a.get(run) or {}
    return {
        "status": svc.status(), "deployed": a["deployed"], "classifier": ck,
        "diffusion": {**svc.diffusion_info,
                      "parameters_m": round(sum(p.numel() for p in svc.diffusion.parameters()) / 1e6, 2)
                      if svc.diffusion is not None else None,
                      "quality": a["metrics"].get("diffusion")},
        "dataset": a.get("dataset"),
        "training_history": json.loads(hist_p.read_text()) if hist_p.exists() else [],
        "metrics": {k: dm.get(k) for k in ("accuracy", "balanced_accuracy", "macro_f1", "macro_auc_roc",
                                            "weighted_f1", "n_test")} if dm else None,
        "fairness": (dm.get("fairness") or {}).get("fairness_score") if dm else None,
        "summary": a.get("summary"),
        "screening": a.get("screening"),
        "ensemble": a.get("ensemble"),
    }


@router.get("/reliability")
def reliability(_: User = Depends(get_current_user)) -> dict:
    """Skin-tone fairness, "not sure" calibration and ONNX speed results (written by the ml/ scripts)."""
    import json

    from config import settings

    def read(p):
        try:
            return json.loads(p.read_text())
        except (OSError, ValueError):
            return None

    return {"skin_tone": read(settings.RESULTS_DIR / "skin_tone_fairness.json"),
            "uncertainty": read(settings.RESULTS_DIR / "uncertainty_metrics.json"),
            "onnx": read(settings.MODELS_DIR / "onnx" / "onnx_config.json")}
