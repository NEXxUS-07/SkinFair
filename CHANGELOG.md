# Changelog

## 9.7.2

### Fixed
- Phone app Google sign-in: the browser fallback sent Google the server's local address, which Google blocks ("Error 400: invalid_request"). The fallback is now offered only when the server has a public https address; otherwise the app uses Android's account picker and, when that fails, says exactly what to set up in Google Cloud (Android client with package and SHA-1 in the same project, Web client ID in the admin panel).
- Admin panel → Google sign-in: notes on the same-project rule, the consent screen, and local server addresses.

## 9.7.1

### Fixed
- Desktop app: the skin-condition screener (acne, ringworm, eczema and 20 more), similar cases and image generation did not load in the packaged server (missing `kernels` package data). They load again.
- Spot finder: the RF-DETR detector was missing from the 9.7.0 builds, so no spot boxes were shown. It is bundled again (half-precision weights, 60 MB).
- Phone app: the screen looked blurry after the welcome and page animations (a finished animation kept a low-resolution GPU layer). Animations now end on the sharp page.
- Phone app Google sign-in: the admin page shows the new key's SHA-1 (`02:5E:DE:44:68:55:A0:58:55:7B:54:7F:C5:CD:6E:A8:31:18:04:39`). If Android's account picker fails, the sign-in continues in the phone's browser and the app collects the session (`/api/auth/google/login?app=…`, `POST /api/auth/google/app-claim`, one use, 5 minutes).

### Added
- Deep analysis on every lesion result, open without "Show details": heat map, spot boxes and the skin conditions the photo also resembles (`skin_conditions` on `/api/predict` dermoscopic results).
- Skin-photo results: "Run deep analysis" runs the 7-type dermoscopic lesion AI on the same photo.
- Treatment panel: compact layout; each medicine shows a real, openly licensed photo of its form (tablets, capsules, cream tube, lotion, injection, sunscreen) from Wikimedia Commons, fetched once by the server and cached (`GET /api/conditions/medicine-photos`); drawn pictures offline.
- Admins (and super admins) always have every feature, the newest included. New per-role switches: Deep analysis, Photo guide.

### Fixed (pictures)
- Disease pictures from Wikimedia Commons showed as broken images: picture links are now signed so they load in the phone app without a sign-in header, use Wikimedia's standard 500 px size, fall back to loading straight from Wikimedia when the server is refused, and unrelated pictures are filtered out. Pictures that still fail are hidden.

## 9.7.0

### Changed
- DINOv2 member: HAM10000 head mixed with a head trained on ISIC 2019 (weight 0.15, chosen on validation; `ml/prepare_isic2019.py`, `ml/blend_isic2019_dino.py`). HAM10000 test, EfficientNet + DINOv2: balanced accuracy 0.707 → 0.717, macro-F1 0.739 → 0.754. Melanoma threshold re-tuned to 0.21 (test: recall 0.825, precision 0.535, balanced accuracy 0.732). The phone's offline model was re-exported with the mix.
- Patient messages reach the clinic's admins first; an admin assigns the conversation to a doctor (`POST /api/messages/{uid}/assign`).
- Skin-photo analyses are visible to their owner and admins only.
- New results screen (summary card) in the new look; e-mails have an animated header in the same look.
- Phone app: new signing key (reinstall once), Android backups off, smoother WebView. Not minified or compressed.

### Added
- Admin: Shut down / maintenance (animated under-construction screen, phones only or all apps), Usage dashboard, Send an alert, Book a check-up for a patient.
- Biopsy-confirmed performance filter and training-data CSV export; model drift alert for many "not sure" results; monthly self-check reminders; photo guide; smoother welcome intro.
- Download page and update prompt warn that 9.7 must be installed after removing older versions (`reinstallBelow` in `SkinFair-AI.json`).

### Fixed
- Unreadable selected options in dark mode with the Ember colour; Share the app opens the QR page; the Old look shortcut was removed from the menu (still in Settings).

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
