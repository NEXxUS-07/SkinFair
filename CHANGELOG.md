# Changelog

## 9.6.0

### Changed
- Melanoma is reported first when its probability reaches the tuned threshold (0.20). HAM10000 test split: melanoma recall 0.566 → 0.837, precision 0.702 → 0.507, balanced accuracy 0.707 → 0.721. See `ml/tune_melanoma.py` and `results/melanoma_threshold.json`.

### Added
- Phone app: Settings → Phone → *Fixed internet address*, a changeable replacement for the address built into the app.
- Frontend tests for Predict, Settings and Dashboard; backend tests for the melanoma threshold.
- `.gitignore` for signing keys, keystores and `.env` files.

### Fixed
- GitHub Actions workflows moved to the repository root so CI, audits and release builds run.

### Security
- The Android signing key archive was removed from the repository. It remains in earlier history: replace the key.

## 9.5.0
See "What's new in v9.5" in README.md.
