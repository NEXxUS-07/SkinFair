# SkinFair 9.8.0 research preview

Open SkinFair-9.8.ipynb in Kaggle, attach kmader/skin-cancer-mnist-ham10000, enable GPU and Internet, and run all cells. Alternatively, with an authenticated Kaggle CLI, replace YOUR_USERNAME in kernel-metadata.json and run `kaggle kernels push -p notebooks` from the source directory. Keep the notebook private. A run consumes Kaggle quota.

The notebook embeds ml/kaggle_train.py and a frozen HAM10000 manifest. It trains a classifier head for one epoch and fine-tunes all layers for five. Model selection uses validation balanced accuracy. Only the selected checkpoint is tested. Treat the test set as exploratory if you repeat the experiment after viewing test results. Lesion separation does not ensure patient separation.

Use Model Card → Kaggle training results to inspect report.json locally. The app does not upload files or change inference. The report hash identifies candidate.pth but does not authenticate a report. Never load untrusted weights. Do not combine these predictions with saved ensemble arrays. The historical split and ordering could not be verified. No skin tone fairness or clinical validation is implied.

The source changes target NEXxUS-07/SkinFair commit 00a6f7c. From a clean clone with Git LFS installed, apply the supplied patch from the repository root with `git apply SkinFair-9.8.patch`. Follow the existing backend setup. In SkinFair-9.5.0-source/frontend run `npm ci`, then `npm run build`. The web archive is that production build and needs the SkinFair API. Older packaged installers remain unchanged.
