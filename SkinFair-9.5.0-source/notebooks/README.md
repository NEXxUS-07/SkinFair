# SkinFair 9.8.0 research preview

Open SkinFair-9.8.ipynb in Kaggle, attach kmader/skin-cancer-mnist-ham10000, enable GPU and Internet, and run all cells. Alternatively, with an authenticated Kaggle CLI, replace YOUR_USERNAME in kernel-metadata.json and run `kaggle kernels push -p notebooks` from the source directory. Keep the notebook private. A run consumes Kaggle quota.

The notebook embeds ml/kaggle_train.py and a frozen HAM10000 manifest. It trains a classifier head for one epoch and fine-tunes all layers for five. Model selection uses validation balanced accuracy. Only the selected checkpoint is tested. Treat the test set as exploratory if you repeat the experiment after viewing test results. Lesion separation does not ensure patient separation.

Use Model Card → Kaggle training results to inspect report.json locally. The app does not upload files or change inference. The report hash identifies candidate.pth but does not authenticate a report. Never load untrusted weights. Do not combine these predictions with saved ensemble arrays. The historical split and ordering could not be verified. No skin tone fairness or clinical validation is implied.

The source changes target NEXxUS-07/SkinFair commit 00a6f7c. From a clean clone with Git LFS installed, apply the supplied patch from the repository root with `git apply SkinFair-9.8.patch`. Follow the existing backend setup. In SkinFair-9.5.0-source/frontend run `npm ci`, then `npm run build`. The web archive is that production build and needs the SkinFair API. Older packaged installers remain unchanged.

## Kaggle CLI

From the source directory with a signed-in Kaggle CLI, replace USERNAME with your public Kaggle username. The helper stages only the notebook and private metadata. Submission creates or updates USERNAME/skinfair-98 and consumes GPU quota.

```sh
python scripts/kaggle_run.py USERNAME check
python scripts/kaggle_run.py USERNAME submit
python scripts/kaggle_run.py USERNAME status
python scripts/kaggle_run.py USERNAME download
```

The download command retrieves the latest available output. Check that the intended run completed first. Never commit private tokens or downloaded training outputs.

## CPU reference experiment

Run `python ml/thumbnail_baseline.py hmnist_28_28_RGB.csv baseline-output` using the HAM10000 Kaggle thumbnail file. The Extra Trees model uses color statistics and pooled RGB values. It checks the labels against the embedded manifest but cannot prove image identity within each class because the CSV lacks IDs. Do not load joblib files from untrusted sources. This benchmark cannot replace or validate the deployed classifier.

## Backend setup for this preview

From the repository root, run `git lfs pull --include="SkinFair-9.5.0-source/models/**"`. Then change to SkinFair-9.5.0-source and run `python scripts/check_weights.py`. Install the updated backend requirements in your environment before starting the app. When screening is unavailable, the API returns HTTP 503 for photo uploads, overrides and live frames. This prevents the lesion classifier from processing unscreened photos.

The release workflow builds Android and Linux packages only. The Docker image workflow remains separate. Creating a public release, publishing images and running GPU training are separate operations.
