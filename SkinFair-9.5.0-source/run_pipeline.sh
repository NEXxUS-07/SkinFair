#!/usr/bin/env bash
# Full ML pipeline: data -> diffusion -> balancing -> classifiers -> XAI -> report.
# CPU defaults (what produced the shipped models). On a GPU use the values in README §"Training on a GPU".
set -euo pipefail
cd "$(dirname "$0")"
PY=${PY:-python}

$PY ml/extract_ham10000.py --download                      # 1. HAM10000 (~3.7 GB, no login)
$PY ml/preprocessing.py                                    # 2. EDA + lesion-grouped 70/15/15 split + caches
$PY ml/train_diffusion.py --img-size 64 --base 32 \
    --batch-size 32 --max-minutes 140 --ckpt-every 3       # 3. class-conditional DDPM
$PY ml/fairness_balancer.py plan --strategy hybrid --target 800   # 4a. quotas
$PY ml/generate.py --plan results/fairness_report.json     # 4b. synthesise minority images
$PY ml/evaluate_fid.py                                     # 4c. FID / SSIM / PSNR
$PY ml/fairness_balancer.py build                          # 4d. balanced_dataset.csv + ResNet50 probe
$PY ml/train_classifier.py --dataset baseline --epochs 12 --patience 5   # 5a. baseline
$PY ml/train_classifier.py --dataset balanced --epochs 12 --patience 5   # 5b. fairness-balanced
$PY ml/evaluate_classifier.py                              # 6. test-set metrics + plots
$PY ml/select_model.py                                     # 7. copy the deployed checkpoint to models/best_model.pth
$PY ml/shap_analysis.py --n-per-class 8                    # 8. aggregate SHAP importance
$PY ml/fairness_report.py                                  # 9. HTML + PDF report + summary.json
$PY ml/train_dino_head.py                                  # 10a. DINOv2 ViT-S/14 features + MLP head
$PY ml/deploy_dino_ensemble.py                             # 10b. 50/50 ensemble + calibration (deployed if validation improves)
