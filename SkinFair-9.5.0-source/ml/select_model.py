"""Pick the checkpoint the web app serves and copy it to models/best_model.pth.

Selection rule (fairness-aware): highest test macro-F1; ties (< 0.005) are
broken by the higher fairness score. Writes results/deployed_model.json.
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402

runs = {}
for run in ("baseline", "balanced"):
    p = config.RESULTS_DIR / f"{run}_metrics.json"
    if p.exists():
        m = json.loads(p.read_text())
        runs[run] = (m["macro_f1"], m["fairness"]["fairness_score"], m["accuracy"], m["balanced_accuracy"])
if not runs:
    raise SystemExit("evaluate the classifiers first")
best = max(runs, key=lambda r: (round(runs[r][0] / 0.005), runs[r][1]))
shutil.copy(config.MODELS_DIR / best / "best_model.pth", config.MODELS_DIR / "best_model.pth")
info = {"run": best, "macro_f1": runs[best][0], "fairness_score": runs[best][1], "accuracy": runs[best][2],
        "balanced_accuracy": runs[best][3], "candidates": {k: dict(zip(["macro_f1", "fairness_score", "accuracy",
                                                                         "balanced_accuracy"], v))
                                                          for k, v in runs.items()}}
(config.RESULTS_DIR / "deployed_model.json").write_text(json.dumps(info, indent=2))
print(json.dumps(info, indent=2))
