"""Decide whether to deploy EfficientNet-B0 + DINOv2 head as an ensemble.

To avoid over-fitting the validation set (an earlier 3-model weight search looked better on
validation and worse on test), the rule is fixed in advance:
  * equal 50/50 average of the deployed EfficientNet ("balanced") and the DINOv2 head,
  * temperature fitted on validation,
  * deployed only if validation macro-F1 AND balanced accuracy both beat the single model.
Test numbers are reported either way.

    python ml/deploy_dino_ensemble.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ml_config as config  # noqa: E402
from calibrate_ensemble import ece, fit_temperature, score, temper  # noqa: E402
from evaluate_classifier import compute_metrics, predict  # noqa: E402

MAIN = "balanced"


def main() -> None:
    torch.set_num_threads(4)
    res, ys, dfs = {}, {}, {}
    for s in ("val", "test"):
        df = pd.read_csv(config.SPLIT_DIR / f"{s}.csv")
        cache = np.load(config.CACHE_DIR / f"{s}_{config.CACHE_SIZE}.npy")
        dfs[s], ys[s] = df, df["label"].to_numpy()
        cnn = predict(MAIN, df, cache)
        dino = np.load(config.MODELS_DIR / "dino" / f"probs_{s}.npy")
        res[s] = {"cnn": cnn, "dino": dino, "ens": (cnn + dino) / 2}

    t_single = fit_temperature(res["val"]["cnn"], ys["val"])
    t_ens = fit_temperature(res["val"]["ens"], ys["val"])
    report = {}
    for name in ("cnn", "dino", "ens"):
        t = t_ens if name == "ens" else t_single if name == "cnn" else fit_temperature(res["val"][name], ys["val"])
        report[name] = {s: {**score(temper(res[s][name], t), ys[s]), "ece": ece(temper(res[s][name], t), ys[s])}
                        for s in ("val", "test")}
        report[name]["temperature"] = t
    print(json.dumps(report, indent=2))

    v_e, v_c = report["ens"]["val"], report["cnn"]["val"]
    deploy = v_e["macro_f1"] > v_c["macro_f1"] and v_e["bal_acc"] > v_c["bal_acc"]
    print("deploy ensemble:", deploy)
    out = {"rule": "fixed 50/50 average, deployed only if validation macro-F1 and balanced accuracy both improve",
           "deployed": "ensemble" if deploy else "single", **report}
    (config.RESULTS_DIR / "dino_ensemble_metrics.json").write_text(json.dumps(out, indent=2))
    if not deploy:
        return

    # pack the backbone into the checkpoint (fp16) so the app works offline
    from train_dino_head import load_backbone
    ck = torch.load(config.MODELS_DIR / "dino" / "head.pth", weights_only=False)
    ck["backbone_state"] = {k: v.half() for k, v in load_backbone().state_dict().items()}
    torch.save(ck, config.MODELS_DIR / "dino" / "dino_classifier.pth")
    ens = {"main": MAIN, "main_weight": 0.5, "temperature": t_ens,
           "members": [{"ckpt": "dino/dino_classifier.pth", "weight": 0.5, "type": "dino"}]}
    (config.MODELS_DIR / "ensemble.json").write_text(json.dumps(ens, indent=2))
    cal = temper(res["test"]["ens"], t_ens)
    (config.RESULTS_DIR / "deployed_metrics.json").write_text(json.dumps(compute_metrics(ys["test"], cal, dfs["test"]), indent=2))
    em = {"selected_on": out["rule"], "weights": {MAIN: 0.5, "dino_vit_s14": 0.5}, "temperature": t_ens,
          "validation": report["ens"]["val"],
          "test": {**report["ens"]["test"], "ece_before": ece(res["test"]["ens"], ys["test"]), "ece_after": report["ens"]["test"]["ece"]},
          "test_single_models": {MAIN: report["cnn"]["test"], "dino_vit_s14": report["dino"]["test"]}}
    (config.RESULTS_DIR / "ensemble_metrics.json").write_text(json.dumps(em, indent=2))
    print("deployed:", ens)


if __name__ == "__main__":
    main()
