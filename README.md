<div align="center">

# SkinFair AI 10.3

**Skin checks with explainable AI for clinics and patients: phone app, desktop app and web.**

Spot check, face check, product checker, 3D skin scan, two-AI second opinion, paid consultations and plans.
Fairness-checked across skin types I–VI.

`v10.3.0` · Android APK · Linux AppImage · installable web app (PWA)

<img src="docs/screenshots/v911_icon.png" width="96" alt="SkinFair app icon">

</div>

> ⚠️ Research and education only. This is not a medical device and must not be used for diagnosis.

## See it working

<table>
<tr>
<td align="center" width="20%"><img src="docs/screenshots/v10_result.gif" width="180" alt="Results"><br><b>Results 2.0</b><br><sub>Answer, two-AI check, heat map, swipe cards</sub></td>
<td align="center" width="20%"><img src="docs/screenshots/v10_home.gif" width="180" alt="Home"><br><b>Home 2.0</b><br><sub>One tap to every check, recent items</sub></td>
<td align="center" width="20%"><img src="docs/screenshots/v10_face.gif" width="180" alt="Face check"><br><b>Face skin analysis</b><br><sub>Selfie → skin score, 5 concerns, routine</sub></td>
<td align="center" width="20%"><img src="docs/screenshots/v10_products.gif" width="180" alt="Product checker"><br><b>Product checker</b><br><sub>Ingredients vs your skin and allergies</sub></td>
<td align="center" width="20%"><img src="docs/screenshots/v10_scan3d.gif" width="180" alt="3D scan"><br><b>3D skin scan</b><br><sub>Height, size and volume of a spot</sub></td>
</tr>
</table>

| Search everything (Ctrl/⌘ K) | Admin panel: new features |
|---|---|
| ![Search](docs/screenshots/v10_search.gif) | ![Admin](docs/screenshots/v10_admin.gif) |

## New in 10.3
- **Home screen widget (Android):** today's UV, your next check-up and a "Check a spot" button.
- **Share a result on WhatsApp:** one tap makes a clean result picture, made on the phone and never uploaded.
- **Turn on location in one tap:** Android's own "Turn on location?" popup when GPS is off.
- **Smaller UV card** that no longer pushes Home up, in the phone and Linux apps.
- **Doctors:** review queue with waiting times and one-tap replies ("Looks fine", "Book a visit", "Urgent").
- **Admins:** one-click Shut down on the dashboard (3 s undo), and a step-by-step Razorpay set-up guide with "Test the keys".
- **Safer "not sure":** if melanoma has a 12% or higher chance but isn't the answer, the app says "see a doctor". On the test photos this cut silently missed melanomas from 23 to 14.

## From 10.2
- **One-tap phone updates:** an update page downloads the new app inside SkinFair as one checked file, with progress, and opens the installer.
- **Barcode product scan:** point the camera at a cream's barcode; its ingredients fill in and the check runs.
- **UV & skin tips on Home:** today's UV, temperature and humidity with tips, even offline.
- **Faster, lighter, safer:** smaller offline download, every screen works offline, sign-ins have a maximum age, more rate limits.
- From 10.1: live app icons, recent pages in one row, a 3D scan how-to filmed on real skin, a faster intro, and phone-from-anywhere that switches to Cloudflare when ngrok hits its limit.

## What SkinFair 10.0 does

### Checks
- **Spot check (lesions):** two AIs, ConvNeXt-Tiny and DINOv2 ViT-S/14 (fine-tuned on ISIC 2019), each give their answer. The result says whether they **agree, partly agree or disagree**, then gives one answer with a melanoma-first rule. When it is unsure, it says "Not sure: see a doctor".
- **New results screen:** the answer comes first, then swipe cards: an **animated heat map**, the two AIs, what it means and next steps.
- **Everyday skin photos:** a 24-class skin-condition model (acne, eczema, psoriasis, ringworm, hives, warts…). Photos that aren't skin are refused instead of guessed. Blurry or dark photos are caught before analysis, with a retake and flash prompt.
- **Face skin analysis:** a selfie gives an overall skin score and scores for **acne, pigmentation, fine lines, dark circles and redness**, plus a morning and evening routine. The selfie is checked first (one face, straight on, light, glare, sharpness). Repeat selfies show what changed. Scores are measured against the person's own skin, so they behave the same on every skin tone (checked on 838 FairFace photos across 7 groups).
- **Product ingredient checker:** take a photo of a cream's ingredient list (OCR runs on your own server) or paste it. It checks the list against your **skin type, conditions, pregnancy and your saved allergies**, flags comedogenic and irritating ingredients, and names the helpful ones. Unknown ingredients are marked "not in our list", never "safe".
- **3D skin scan:** take 3 to 8 photos while moving the phone around a spot to get a 3D height map you can turn. With a coin, ruler or the SkinFair sticker for scale, it measures **height, width, length and volume** with a likely range. On synthetic test bumps: 1 mm reads 1.09 mm, 2 mm reads 1.96 mm, 3 mm reads 2.69 mm, and flat skin reads flat. Limit: on very smooth or dark skin in dim light there is too little visible texture to measure depth. The scan then says so and asks for brighter light, instead of giving a number.
- **Deep analysis:** heat map checked against lesion outlines, lesion outline with automatic ABCD, spot boxes, SHAP regions and "what else it resembles".
- **Hair & scalp and wound & burn checks**, with wound size in cm² and a healing chart. The automatic scale works with a coin, ruler or sticker.

### Care
- **Paid consultations and plans:** a "Pay" button on booked appointments, and Plus (monthly/yearly) and Clinic plans. Payments go through **Razorpay** (UPI, cards, net banking) or **Stripe**, or a built-in test mode. The server confirms every payment with the gateway itself. Keys are stored encrypted. The super admin sets prices, currency and keys.
- Doctor review queue (most urgent first), messages with the care team, check-up booking with video consults, skin diary, 3D body mole map, re-check and appointment reminders on the phone, and a PDF doctor report with the spot's history.
- Conditions & medicines library (31 conditions, OTC vs prescription, when to see a doctor) and an AI assistant that knows the result on screen.

### Feel
- **Search everything:** pages, analyses, skin photos, products, 3D scans and (for admins) people, plus **recent items**.
- **Simpler menu:** *Check* and *Care*.
- **Haptics and sound:** a light buzz on taps, a double buzz on success, a strong one on errors, and optional soft tones (Settings → Appearance → Touch and sound).
- **Smooth everywhere:** the Android app asks for the screen's **highest refresh rate (up to 120 Hz)**, and every animation is time-based. Long lists draw only what is on screen. Measured at 60 fps with the CPU slowed 4×.
- **Fits every phone:** real status bar, notch and gesture bar sizes are read from Android, so nothing hides under them.
- **Dark mode checked** on every page, phone and computer, with an automatic contrast test.
- Opening animation in both apps; light, dark or system theme; English and Hindi.

### Admin
- **New features (10.0) page:** what each new feature does, which roles can use it, counts for the week, and the latest face scans, product checks, 3D scans and payments with who made them.
- Features per role (every feature can be switched per role), users and clinics, phones, maintenance switch, audit log, security overview, backups, AI models and plugins, usage and monitoring.

## Download

Get the APK and AppImage from `downloads/10.3.0` (APK 97 MB. The AppImage is split in parts; join them with
`cat SkinFair-10.3.0-linux-x86_64.AppImage.part* > SkinFair.AppImage && chmod +x SkinFair.AppImage`).
The desktop app runs the server and every model locally, and gives phones on the same network the APK and its QR code.

**Payments:** they are off until the super admin turns them on in **Plans & payments**. Choose *Test mode* to try the whole flow without money,
or add your own Razorpay key id/secret or Stripe secret key. While real payments are on, the PanDerm model
(licensed for non-commercial use only) is left out of the analysis automatically.


## Architecture

It contains:

| Module | Technology | What it does |
|---|---|---|
| 1. ML pipeline | PyTorch, diffusers (DDPM) | EDA, bias analysis, a class-conditional diffusion model that generates synthetic lesion images |
| 2. Classifier | ConvNeXt-Tiny + DINOv2 (ONNX Runtime) | Skin lesion classification (7 classes) with a melanoma-first rule and a "not sure" answer; earlier EfficientNet models kept for comparison |
| 3. XAI | pytorch-grad-cam, SHAP | Grad-CAM heatmaps + SHAP maps + top-3 regions for every prediction |
| 4. Backend API | FastAPI, SQLAlchemy, JWT in httpOnly cookies | Verified sign-up, password reset, sessions, prediction, history, metrics, generation, built-in automation, rate limiting |
| 5. Database | PostgreSQL (SQLite for local runs), Alembic | users, predictions, synthetic_images, model_metrics, fairness_reports |
| 6. Frontend | React 18, Vite, Tailwind, Recharts, Workbox | Installable PWA with the dashboard, analysis, live camera, tracking, care finder, library and admin pages |
| 8. Desktop | Electron + PyInstaller | Windows/macOS/Linux installers that run the backend and models locally, offline |
| 7. Fairness eval | scikit-learn, scipy, Jinja2, WeasyPrint | DPD / EOD / recall gap, McNemar tests, HTML + PDF report |


### Smart routing: any skin photo gets a proper answer

The lesion models only understand **dermoscopic** images. Every upload is therefore screened first (`ml/skin_screening.py`):

| Detected image type | What happens |
|---|---|
| Dermoscopic lesion image | 7-class lesion models (ConvNeXt-Tiny + DINOv2, two opinions), with heat map, SHAP, risk level and a report |
| Regular skin or face photo (phone or clinical) | **24-class skin-condition classifier**: 23 DermNet groups (acne/rosacea, eczema, psoriasis, fungal infections, warts, hives, bacterial infections, …) plus **healthy skin**. Shows the top-5 conditions with descriptions and how urgently to seek care |
| Not skin (objects, scenes, documents) | Rejected with a clear message instead of a fake diagnosis |

Both heads are logistic-regression classifiers on frozen CLIP ViT-B/32 embeddings. They were trained on DermNet (19.6k photos), normal-skin photos, CelebA faces, Imagenette and HAM10000. Users can override the gate ("Analyze as dermoscopic").


- **Secure accounts.** Sign-up with e-mail verification, password reset by e-mail (link valid 15 minutes, single use), e-mail alert when a new device signs in, account lockout after 5 wrong passwords, a list of signed-in devices with remote sign-out, optional "Sign in with Google", roles (admin, clinician, researcher) and admin user management (roles, enable/disable, verify, unlock). See [Security](#security).
- **Built-in automation.** Follow-up reminder e-mails for un-reviewed high-risk lesions, a weekly summary, database backups, security clean-up, model drift monitoring and health checks run inside the backend on a schedule, with an Automations page to pause, reschedule or run them. See [Automation](#automation).
- **Installable.** Install from the browser on any device (PWA, works offline for saved pages), or use the desktop installers with everything built in. See [Install the app](#install-the-app).
- **New analysis.** Drag-and-drop upload, an automatic image-quality check (resolution, exposure, contrast and blur), and optional patient details (ID, age, sex, body site, notes). Results include:
  - a confidence gauge and a risk level with suggested next steps
  - the top-3 differential diagnoses
  - probabilities for every class
  - a Grad-CAM overlay with an opacity slider
  - SHAP maps with the top-3 regions
- **Clinical report.** A one-click, printable A4 report for each analysis (save it as PDF), with patient details, findings, explanations and signature lines.
- **Batch analysis.** Screen up to 30 images in one queue. Grad-CAM and SHAP are optional, the queue can be stopped and resumed, and results export to CSV.
- **Patient history.** Search by patient ID, filename or notes. Filter by class, risk level or saved status, sort any column, open a slide-over detail view, bookmark cases, export to CSV and delete.
- **Dashboard.** Headline numbers, a 14-day activity chart (all analyses vs high-risk), risk breakdown, the real vs synthetic training mix, fairness progress, and recent cases.
- **Fairness metrics.** A fairness grade, before/after cards, per-class bars, a recall radar, confusion matrices, ROC curves, group fairness by sex and age, the training-set balance, diffusion image quality, EDA plots, and a PDF report.
- **Synthetic generator.** Choose a class, number of images, guidance scale and sampling steps. Also shows per-class sample grids and the most recently generated images.
- **Find care nearby (live and detailed).** Live location with accuracy, area name and live tracking: distances and travel times update as you move. Shows the **correct emergency numbers for your country**, the **nearest emergency hospital**, and **Open now / Closed · opens 9 AM** worked out from OpenStreetMap opening hours. Filters: open now, emergency/24h, has phone, wheelchair. Each place has a detail panel with a mini map, car and walking ETA, call/WhatsApp/email/website, full address, weekly timetable, specialities, beds, operator and accessibility, plus share, copy, Google Maps and "report wrong info" buttons.
- **Generate an image from a disease name.** Type "melanoma", "mole", "cherry angioma", "basal cell carcinoma" and so on. Synonyms map the name to the DDPM classes. For conditions the generator can't draw (eczema, acne, …) you get a description, urgency guidance and reference links.
- **Live camera analysis.** Point a webcam or phone camera (or a clip-on dermatoscope) at the skin. The app checks quality live (light and blur), sends small centre-crop frames to `/api/predict/live` (about 0.2 s each, nothing stored), and smooths predictions over the last 6 frames with a stability score. It applies the same image-type gate and melanoma safety net as a normal upload. "Capture & full analysis" sends a full-resolution frame through the normal pipeline (Grad-CAM, SHAP, report, history). Camera access needs `localhost` or HTTPS.
- **Conditions & medicines library.** 31 conditions (the 7 lesion types and 24 skin-condition groups), each with overview, symptoms, causes and risk factors, diagnosis, treatment options, **common medicines marked OTC or prescription-only** (86 entries; no prescription doses), self-care, when to see a doctor, prevention, contagiousness, and DermNet/NHS/AAD references. Every result links to its entry, and the assistant answers treatment and medication questions from it.
- **Faster analysis.** Predictions return with Grad-CAM in well under a second. SHAP (the slow part, a few seconds on CPU) is computed only when you open the Explainability tab (`POST /api/history/{id}/shap`) or when it's requested in batch mode.
- **AI chat assistant.** A floating "Ask SkinFair" button on every page. It knows the result on screen and answers questions such as "Is this serious?", "What should I do next?", "How is it treated?", "What does the heatmap show?" or "How accurate is it?". It works offline from a curated knowledge base. If `ANTHROPIC_API_KEY` is set, it uses Claude (`claude-opus-5-5`, low effort, server-side refusal fallback enabled) grounded in the same facts and the current prediction, and falls back to the knowledge base on any error. Set `ASSISTANT_USE_CLAUDE=0` to force offline mode.
- **Melanoma first, then a safety net.** Melanoma is reported as the result whenever its probability reaches 23% (`melanoma_threshold` in `models/ensemble.json`, tuned by `ml/tune_melanoma.py`), because a missed melanoma costs far more than an extra referral. If another high-risk class (BCC) gets 20% or more but isn't the top prediction, the result, report and assistant warn that it cannot be ruled out and recommend a dermatologist.
- **Lesion tracking.** A per-patient timeline grouped by body site, with a risk and confidence trend chart, side-by-side comparison of any two visits, and alerts when the predicted class or risk changes.
- **Share and follow-up.** Share a result via WhatsApp or email, copy it, or download a calendar reminder (.ics, with a 1-day alarm) timed by risk: 2 weeks, 6 weeks or 3 months.
- **Voice read-out.** A "Listen" button reads the result and advice aloud in English, Hindi, Spanish or French, using the browser's speech engine. It works offline.
- **Model card.** Architecture, data, training curves, metrics, intended use and limitations.
- **Phone app settings.** Settings → Phone shows the server the phone uses, lets you change it, and set the clinic's *fixed internet address* the phone falls back to, tested before it is saved. Also app lock with fingerprint or screen lock, instant alerts, and the offline quick check.
- **Interface.** Light, dark or system theme. A ⌘K / Ctrl+K command palette, a collapsible sidebar, toast notifications, skeleton loading states, and layouts that work on phones.

## 1. Results of the trained models

All numbers below come from the **held-out test set** of 1,503 images. The split is grouped by `lesion_id`, so no lesion appears in both train and test. The models were trained on a 4-core CPU with no GPU.

### Main model: ConvNeXt-Tiny + DINOv2 ViT-S/14

| Test set (1,503 images) | Accuracy | Balanced acc. | Macro-F1 | Macro AUC | Melanoma recall |
|---|---|---|---|---|---|
| Plain top answer | 88.0% | 78.6% | 0.806 | 0.984 | 66.9% |
| With the melanoma safety threshold (0.23, deployed) | 85.8% | 78.8% | – | 0.984 | 81.9% |
| Only the photos it is sure of (86.3%) | 92.8% | 85.7% | – | – | – |

The sections below are the earlier models, kept for comparison.

### Skin-lesion classifier (EfficientNet-B0, 224 px)

| Model | Accuracy | Balanced acc. | Macro-F1 | Macro AUC | Fairness score | Grade |
|---|---|---|---|---|---|---|
| Baseline (real data only) | 84.5% | 64.4% | 0.702 | 0.969 | 0.604 | D |
| Fairness-balanced EfficientNet | 85.0% | 70.0% | 0.723 | 0.968 | 0.707 | C |
| **Balanced EfficientNet + DINOv2 (deployed)** | **86.0%** | **72.3%** | **0.759** | **0.971** | **0.737** | **C** |

- **Melanoma recall improved by +28.9 percentage points.** McNemar's test finds this significant (p < 0.05) for: mel, nv.
- The recall gap between the best- and worst-served class fell by **27%**. Balanced accuracy rose by **8.7%** relative, and overall accuracy also went up (+0.5 pp).
- Equal-opportunity difference by sex: 0.135 → 0.107.
- XAI sanity check: on average 28–38% of each class's SHAP mass falls in the central 3×3 cells. That is about 2× the 18% expected by chance, so the model looks at the lesion rather than the surrounding skin.

| Class | n | Recall baseline | Recall balanced | F1 baseline | F1 balanced | AUC balanced |
|---|---|---|---|---|---|---|
| akiec | 50 | 0.440 | 0.460 | 0.579 | 0.554 | 0.968 |
| bcc | 77 | 0.831 | 0.779 | 0.795 | 0.784 | 0.990 |
| bkl | 165 | 0.715 | 0.727 | 0.735 | 0.710 | 0.951 |
| df | 18 | 0.500 | 0.667 | 0.643 | 0.706 | 0.983 |
| mel | 166 | 0.325 | 0.614 | 0.454 | 0.626 | 0.930 |
| nv | 1006 | 0.982 | 0.939 | 0.922 | 0.930 | 0.963 |
| vasc | 21 | 0.714 | 0.714 | 0.789 | 0.750 | 0.988 |

The balanced model was trained as **decoupled re-balancing**: the baseline network was fine-tuned on the fairness-balanced data, with per-epoch class quotas, 50/50 real/synthetic for minority classes, weighted CE and a low-res augmentation. The best epoch was epoch 2. Full plots and McNemar tests are in `results/fairness_report.pdf`.

### Second model: frozen DINOv2 ViT-S/14 + MLP head (deployed ensemble)

Training the EfficientNet longer overfits, and averaging it with near-copies of itself didn't help. So a **different kind of model** was added: a self-supervised vision transformer (DINOv2 ViT-S/14, frozen) with an MLP head trained on its features (4 augmented views per image, `ml/train_dino_head.py`). On its own it is weaker (test accuracy 82.2%, macro-F1 0.667), but it makes different mistakes, so the 50/50 average is better than either model:

| Test set (1,503 images) | Accuracy | Balanced acc. | Macro-F1 | AUC | Fairness | Melanoma recall / precision |
|---|---|---|---|---|---|---|
| EfficientNet alone | 85.0% | 70.0% | 0.723 | 0.968 | 0.707 | 61.4% / 63.8% |
| DINOv2 head alone | 82.2% | 66.2% | 0.667 | 0.940 | — | — |
| **Ensemble (deployed)** | **86.0%** | **72.3%** | **0.759** | **0.971** | **0.737** | 58.4% / 67.4% |

- The deployment rule was fixed **before** looking at test: an equal 50/50 average, deployed only if validation macro-F1 *and* balanced accuracy both improve. Validation went from 0.714 to 0.765 macro-F1 (`ml/deploy_dino_ensemble.py`, `results/dino_ensemble_metrics.json`).
- Per-class recall: akiec 0.46 → 0.52, bcc 0.78 → 0.82, bkl 0.73 → 0.76, df 0.67 → 0.72, nv 0.94 → 0.95, vasc unchanged. Melanoma recall fell slightly (61.4% → 58.4%) while precision rose. The UI safety net still flags every image with a melanoma probability ≥ 20%. The sex equal-opportunity gap for melanoma fell from 0.15 to 0.03.
- The fairness report PDF still describes the baseline vs balanced EfficientNet comparison. The dashboard metrics come from the deployed ensemble (`results/deployed_metrics.json`).

### Calibration, ensemble check and speed

- **Confidence calibration.** A temperature fitted on the validation set (T = 0.75 for the single model, 0.6 for the ensemble) brings the test-set expected calibration error to 1.5–2.6%, without changing predictions. A displayed "70%" really means about 70%.
- **What did *not* help:** three more fine-tune epochs reached validation macro-F1 0.704, below the deployed model's 0.715. A 3-model ensemble chosen on validation scored *lower* on test (balanced accuracy 65.6% vs 70.0%) and was 3× slower. Only the architecturally different DINOv2 model above helped.
- **Speed (4-core CPU, end-to-end HTTP, median of 5):** full analysis with the 2-model ensemble (image check + 4-view TTA + Grad-CAM + save) takes about **0.3–0.4 s**, down from about 5 s when SHAP was always computed. A live camera frame takes **0.17–0.22 s**. Both models are warmed up at startup, so the first request is fast too. On-demand SHAP takes about 6.8 s. The 4 TTA views run as one batch, which is 1.8× faster with identical output.

### Synthetic image generator (class-conditional DDPM, 64 px, 4.3 M params, about 2,900 steps on CPU)

FID **197** (real-vs-real reference 17), nearest-neighbour SSIM 0.29, PSNR 19.1 dB. The images show class-specific colour and shape but are blurry. That is expected from a short CPU run, and the FID is far above the < 50 target from the project brief. Retrain on a GPU with `notebooks/train_on_gpu_colab.ipynb` (128 px, 150 epochs) to get realistic images. Even with these low-quality images, using them for balancing improved minority-class recall, as shown above.

### Skin screening (CLIP ViT-B/32 + trained heads)

| Head | Test accuracy | Balanced | Top-3 |
|---|---|---|---|
| Image-type gate (dermoscopic / skin photo / not skin) | 99.8% | 99.8% | – |
| Skin conditions (23 DermNet + healthy skin, MLP) | 65.1% | 59.3% | 83.8% |

The "Healthy skin" class reaches F1 1.00 on this test set, which is optimistic: its photos come from different sources (normal-skin set and CelebA) than the DermNet disease photos.
---

## 2. Quick start (no Docker): run the trained models in about 5 minutes

Requirements: Python 3.10+ and Node 18+. The trained checkpoints are already in `models/`. The skin-screening gate needs the CLIP ViT-B/32 vision weights: run `python scripts/export_clip.py` once (175 MB, saved to `models/clip-vision/`), or the backend downloads them on first use. The Find Care page needs internet (OpenStreetMap).

```bash
# 1. backend (Python virtual env)
python -m venv .venv && source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
pip install -r backend/requirements.txt

# 2. frontend build (served by FastAPI)
cd frontend && npm install && npm run build && cd ..

# 3. configuration (optional in development: defaults work, e-mails go to the local outbox)
cp .env.example .env

# 4. start
cd backend && uvicorn main:app --port 8000
```

Open **http://localhost:8000**: the first start asks you to create the owner account. Without SMTP settings, verification and reset e-mails are saved to the local outbox: open **Admin panel → E-mail log**, or copy the link from the server log.
Interactive API docs are at http://localhost:8000/docs.

To develop the frontend with hot reload, run `npm run dev` inside `frontend/` (http://localhost:5173). It proxies `/api` to port 8000.

Windows users can run `start_windows.bat`, and Linux/macOS users can run `./start.sh`. Both scripts do the three steps above.

## 3. Docker (PostgreSQL + FastAPI + Nginx/React)

```bash
cp .env.example .env            # change the secrets
docker compose up --build       # frontend http://localhost:3000, API http://localhost:8000
docker compose --profile worker up --build   # adds Redis + Celery ml_worker for async diffusion jobs
```

The `backend` service reserves an NVIDIA GPU (`deploy.resources.reservations.devices`). On a machine without the NVIDIA container toolkit, delete that block from `docker-compose.yml`. The database schema is created and migrated automatically on start-up (Alembic). A plain SQL version is in `backend/schema.sql`.

**HTTPS with your own domain:** set `DOMAIN=skinfair.example.com`, `PUBLIC_URL=https://skinfair.example.com`, `FORCE_HTTPS=true` in `.env`, point the domain's DNS at the server, then `docker compose --profile https up -d`. Caddy gets and renews a Let's Encrypt certificate, redirects HTTP to HTTPS and sends HSTS.

## Install the app

### As a PWA (all devices, no store needed)
Open the deployed site over HTTPS (or `http://localhost:8000`):
- **Android (Chrome/Edge):** tap **Install** in the banner, or menu → *Install app*.
- **iPhone/iPad (Safari):** Share → **Add to Home Screen** (the app shows a hint).
- **Windows / macOS / Linux (Chrome, Edge):** click the install icon in the address bar, or the **Install** banner.

The installed app opens in its own window with a splash screen, keeps working offline for pages and data you have already opened, and shows **"A new version is available – Reload"** after an update. Analyses, sign-in and the care finder need a connection.

### Android app
Install `SkinFair-AI-4.0.0.apk` (allow "install unknown apps" for your file manager once). On the computer open SkinFair → *Settings → Desktop* → switch on **Let phones on my Wi-Fi connect**; a QR code appears. In the phone app tap **Scan the QR code**. Phone and computer must be on the same Wi-Fi; only private network addresses are accepted. Without a connection the app offers an offline quick check that runs on the phone (EfficientNet, ONNX; 85% accuracy on the HAM10000 test split, less reliable than the full analysis).

### Desktop installers (backend and models built in, works offline)
| OS | File | Notes |
|---|---|---|
| Linux | `SkinFair-AI-<ver>-linux-x86_64.AppImage`, `SkinFair-AI-<ver>-linux-amd64.deb` | AppImage: `chmod +x` then run. deb: `sudo apt install ./SkinFair-AI-*.deb` |
| Windows | `SkinFair-AI-<ver>-win-x64.exe` | NSIS installer, per-user, choose the folder |
| macOS | `SkinFair-AI-<ver>-mac-arm64.dmg` (Apple Silicon), `…-mac-x64.dmg` (Intel) | Unsigned builds: right-click → Open the first time |

The desktop app starts its own local server on `127.0.0.1` (never exposed to the network) and keeps data in the per-user app-data folder (`%APPDATA%\SkinFair`, `~/Library/Application Support/SkinFair`, `~/.config/SkinFair`). Put a `.env` with SMTP or Google settings in its `data` folder to enable e-mail; without SMTP, e-mail verification is off for this single-user install.

### Building the installers
On a release, `.github/workflows/release.yml` builds all installers on GitHub's Linux, Windows and macOS (Apple Silicon + Intel) runners and attaches them to the release. To build locally on the matching OS:

```bash
pip install -r backend/requirements.txt "pyinstaller>=6.10"
python scripts/export_clip.py                     # offline CLIP weights
cd frontend && npm ci && npm run build && cd ..
cd desktop && npm ci
npm run build:server                              # PyInstaller backend -> desktop/backend-dist/
npm run dist:linux                                # or dist:win / dist:mac:arm64 / dist:mac:x64
```
Installers appear in `desktop/dist/`. Icons and splash screens are generated from the logo with `python scripts/make_icons.py`. Windows/macOS code signing is optional: add `CSC_LINK`/`CSC_KEY_PASSWORD` (and `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` for notarisation) as repository secrets.

## Configuration

All settings are environment variables; `.env.example` lists every one with comments. The ones you will usually set:

| Variable | Purpose |
|---|---|
| `ENV` | `production` enforces a strong `SECRET_KEY` and JSON logs |
| `PUBLIC_URL` | e.g. `https://skinfair.example.com`, used in e-mail links and the Google redirect; `https://` also turns on Secure cookies |
| `SECRET_KEY` | ≥ 32 random characters (`python -c "import secrets; print(secrets.token_urlsafe(48))"`) |
| `DATABASE_URL` | PostgreSQL URL; SQLite when empty |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | outgoing e-mail |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional Google sign-in |
| `FORCE_HTTPS`, `CORS_ORIGINS`, `TRUSTED_HOSTS` | transport security for production |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | optional: create the first admin without the first-start screen (unattended servers) |
| `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | optional separate super admin; otherwise the first admin is promoted |
| `ANTHROPIC_API_KEY` | optional, richer assistant answers |

### E-mail
**Gmail, the simple way: Connect with Google.** *Admin panel → Mail → Connect with Google*. Once: in Google Cloud Console create a project, enable the Gmail API, set up the OAuth consent screen (add your Gmail as a test user, or publish the app so the connection does not expire after 7 days), and create an *OAuth client ID* of type **Desktop app**. Paste its client ID and secret in the Mail page, press **Connect with Google**, choose your Gmail account and allow "Send e-mail". The status turns green after a real test message is delivered. No password is stored; Google can revoke the access at any time.

**Any SMTP server.** Sign in as super admin → **Admin console → Mail** sign in as super admin → **Admin console → Mail** → pick a preset, fill in user and password, **Send test**, **Save**. The same can be set with environment variables:
- **Gmail:** turn on 2-step verification, create an **App password** (Google Account → Security → App passwords), then `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=you@gmail.com`, `SMTP_PASSWORD=<16-character app password>`.
- **Brevo:** `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, user and SMTP key from *SMTP & API*.
- **Resend:** `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`, `SMTP_SECURITY=ssl`, `SMTP_USER=resend`, `SMTP_PASSWORD=<API key>`; verify your sending domain first.

E-mails sent: verification, password reset, sign-in codes, password changed, new-device sign-in alert, account locked, security notices, follow-up reminders, weekly summary, drift alerts. Sending never blocks a request; every message is in *Admin console → E-mail log*, failed ones are retried automatically. Without SMTP everything goes to the outbox.

### Google sign-in (optional)
Google Cloud Console → APIs & Services → Credentials → *OAuth client ID* (Web application). Authorised redirect URI: `<PUBLIC_URL>/api/auth/google/callback`. Put the ID and secret in `.env`; the button appears on the sign-in page automatically. A Google account is linked to an existing account with the same verified e-mail.

## Security

| Area | Implementation |
|---|---|
| Passwords | bcrypt (cost 12); at least 8 characters with letters and numbers; never stored or logged in plain text |
| Sessions | 15-minute JWT access token + opaque refresh token (14 days), both in `httpOnly`, `Secure` (on HTTPS), `SameSite=Strict` cookies. The refresh token rotates on every use; reusing an old one revokes the session. Sessions are listed per device and can be signed out remotely. API clients can use `POST /api/auth/token` + `Authorization: Bearer` |
| E-mail tokens | random, stored as SHA-256 hashes, single use; verification 24 h, reset 15 min; a new link invalidates the previous one; generic answers so nobody can find out which e-mails have accounts |
| Brute force | 5 wrong passwords lock the account for 15 minutes (with an e-mail); per-IP rate limits on every auth route (`RATE_LIMIT_AUTH`) |
| CSRF | double-submit token (`sf_csrf` cookie + `X-CSRF-Token` header) on every cookie-authenticated write, plus an Origin check |
| Headers | CSP (no inline scripts), HSTS (on HTTPS), X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy (camera/location for this site only), COOP/CORP |
| HTTPS | `FORCE_HTTPS=true` redirects HTTP → HTTPS behind a TLS proxy (run uvicorn with `--proxy-headers`, as the Dockerfiles do); Caddy profile or Render/Railway provide certificates; `scripts/dev-https.sh` gives local HTTPS with mkcert |
| CORS / hosts | only `CORS_ORIGINS` may send credentialed requests; `TRUSTED_HOSTS` rejects unknown Host headers |
| Input | Pydantic validation on every route, one JSON error format, HTML/control characters stripped from stored text, CSV-formula injection guard on exports, SQLAlchemy bound parameters only (no string-built SQL), uploads limited to JPG/PNG ≤ 10 MB and decoded with Pillow |
| Secrets | only in environment variables / `.env` (git-ignored); `.env.example` documents them |
| Logging | request id on every response (`X-Request-ID`) and log line; JSON logs in production; `/health` and `/api/health/ready` for monitors |

Error format for every failure:
```json
{"error": {"code": "account_locked", "message": "Too many failed attempts…", "request_id": "3f2a…"}, "detail": "Too many failed attempts…"}
```

### Local HTTPS (mkcert)
```bash
./scripts/dev-https.sh          # creates a trusted certificate for localhost, serves https://localhost:8443
```
The camera (live analysis) and geolocation (find care) require HTTPS or `localhost`.

## Automation

The backend runs a scheduler in-process (no Redis needed). Jobs are claimed atomically in the database, so several workers never run the same job twice. Every run is logged; admins manage them on the **Automations** page (pause, change interval, run now), and recent runs appear under the bell icon.

| Job | Default | What it does |
|---|---|---|
| Follow-up reminders | every 6 h | e-mails the clinician when a melanoma/BCC/actinic-keratosis analysis with a patient ID has no follow-up image after `FOLLOW_UP_DAYS` (30); each analysis is reminded once |
| Weekly summary | weekly | analyses, high-risk findings, patients and saved cases from the last 7 days |
| Security clean-up | daily | deletes expired/used e-mail tokens, dead sessions and run logs older than 90 days |
| Database backup | daily | consistent SQLite copy to `DATA_DIR/backups`, keeps the last `BACKUP_KEEP` (7); PostgreSQL: use the provider's backups |
| Model drift monitor | daily | compares the last 30 days' class mix with the training data and e-mails admins if it drifts (TV distance > 0.30) |
| Model health check | hourly | reloads the models if they are not loaded |
| Upload retention | **off** | deletes image files of *unsaved* analyses older than `UPLOAD_RETENTION_DAYS`; off by default because it deletes data |

Users can turn off reminders, the weekly summary and sign-in alerts in **Settings → Notifications**.

## Deployment

### Render (recommended, automatic HTTPS)
1. Push the repository to GitHub.
2. Render → **New → Blueprint** → pick the repo. `render.yaml` creates the web service (Docker, single container with UI + API + models), a persistent disk for uploads and backups, and a PostgreSQL database. `SECRET_KEY` is generated.
3. Fill the variables marked *sync: false*: `PUBLIC_URL` (`https://<service>.onrender.com`), `CORS_ORIGINS` (`["https://<service>.onrender.com"]`), `TRUSTED_HOSTS` (`["<service>.onrender.com"]`), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and the SMTP values.
4. Deploy. Render issues and renews the TLS certificate; `FORCE_HTTPS=true` redirects any HTTP request. Add a custom domain under *Settings → Custom Domains* and update `PUBLIC_URL`/`CORS_ORIGINS`/`TRUSTED_HOSTS`.

The models need about 2 GB of RAM (the *Standard* plan); the first start takes 1–2 minutes while they load (`/health` answers immediately, `/api/health/ready` when the models are ready).

### Railway
New project → *Deploy from GitHub repo* (uses the root `Dockerfile`) → add a PostgreSQL plugin and set `DATABASE_URL=${{Postgres.DATABASE_URL}}` (replace `postgresql://` with `postgresql+psycopg2://`), add a volume mounted at `/data`, set the same variables as above, then *Settings → Networking → Generate domain*. Railway provides HTTPS automatically.

### Any Docker host
`docker build -t skinfair .` then `docker run -p 8000:8000 -v skinfair-data:/data --env-file .env skinfair`, behind a TLS proxy, or use `docker compose --profile https up -d` with Caddy.

## 4. Re-training from scratch

`./run_pipeline.sh` runs every step in order. The steps are:

| # | Step | Command |
|---|---|---|
| 1 | Download HAM10000 (Hugging Face mirror, no login) | `python ml/extract_ham10000.py --download` (or `--kaggle-dir <path>` for the Kaggle zip) |
| 2 | EDA + bias plots + **lesion-grouped** 70/15/15 split | `python ml/preprocessing.py` |
| 3 | Train the class-conditional DDPM | `python ml/train_diffusion.py ...` |
| 4 | Fairness balancing plan → generate → FID → build | `fairness_balancer.py plan`, `generate.py --plan`, `evaluate_fid.py`, `fairness_balancer.py build` |
| 5 | Train the baseline and fairness-balanced classifiers | `train_classifier.py --dataset baseline / balanced` |
| 6 | Evaluate on the test split | `python ml/evaluate_classifier.py` |
| 7 | Choose the deployed model | `python ml/select_model.py` |
| 8 | Aggregate SHAP importance | `python ml/shap_analysis.py` |
| 9 | Fairness report (HTML/PDF/summary.json) | `python ml/fairness_report.py` |
| 10 | Second model + calibrated ensemble | `python ml/train_dino_head.py` then `python ml/deploy_dino_ensemble.py` |
| 11 | Skin screening (image-type gate + 24 skin conditions) | `python ml/skin_screening.py --raw <dir with dermnet/ celeba/ imagenette/ normal/>` (see the module docstring for the dataset IDs) |

### Training on a GPU (paper settings)

The shipped models were trained on a **4-core CPU with no GPU**, so the settings were scaled down: EfficientNet-B0 at 224 px for 12 epochs, and a 4.3 M-parameter DDPM at 64 px for about 2.3 h. On Colab or Kaggle, `notebooks/train_on_gpu_colab.ipynb` uses the settings from the project brief:

```bash
BACKBONE=efficientnet_b3.ra2_in1k IMG_SIZE=300 python ml/train_classifier.py --dataset balanced --epochs 50 --patience 10
python ml/train_diffusion.py --img-size 128 --base 64 --batch-size 16 --epochs 150
```

Every hyper-parameter can also be overridden with an environment variable (see `ml/ml_config.py`).

## 5. Project structure

```
SkinFairAI/
├── ml/                         # Module 1, 2, 3, 7
│   ├── ml_config.py            # all paths & hyper-parameters
│   ├── extract_ham10000.py     # dataset download/unpack
│   ├── preprocessing.py        # EDA, bias plots, grouped split, caches        (Prompt 1A)
│   ├── dataset.py              # HAMDataset (+ minority augmentation)          (Prompt 1A)
│   ├── diffusion_model.py      # class-conditional U-Net DDPM + CFG + DDIM      (Prompt 1B)
│   ├── train_diffusion.py / generate.py / evaluate_fid.py                      (Prompt 1B)
│   ├── fairness_balancer.py    # equal / proportional / hybrid strategies      (Prompt 1C)
│   ├── fairness_metrics.py     # DPD, EOD, recall gap, McNemar
│   ├── classifier.py / train_classifier.py / evaluate_classifier.py            (Prompt 2A)
│   ├── gradcam.py / shap_analysis.py / explainer.py                            (Prompt 2B)
│   ├── select_model.py
│   ├── fairness_report.py + templates/report.html.j2                           (Prompt 5C)
├── backend/                    # Module 4, 5 (Prompt 3A, 3B, 5B)
│   ├── main.py  config.py  database.py  limiter.py  tasks.py (Celery)
│   ├── security.py             # headers, HTTPS redirect, CSRF/Origin checks, request ids, JSON errors
│   ├── sanitize.py             # free-text cleaning
│   ├── desktop_server.py + skinfair-server.spec   # backend bundled in the desktop app (PyInstaller)
│   ├── models/db_models.py     # ORM: users, predictions, synthetic_images, model_metrics, fairness_reports
│   ├── routers/                # auth, predict, history, metrics, generate, dashboard, automations, admin, care, ...
│   ├── services/               # ml_service, auth_service, email_service, automation_service, assistant_service, ...
│   ├── schemas/prediction.py   # Pydantic v2 schemas
│   ├── alembic/ + alembic.ini  # migrations     schema.sql   # plain SQL
│   └── tests/                  # pytest: api, auth, automation, assistant, ml_service
├── frontend/                   # Module 6 (Prompt 4A-4D) React 18 + Tailwind + Recharts
│   └── src/{pages,components,hooks,utils,context}
├── desktop/                    # Electron app (src/main.js), electron-builder config, icons in build/
├── scripts/                    # make_icons.py, export_clip.py, dev-https.sh
├── .github/workflows/          # ci.yml (tests + build), release.yml (installers for every OS)
├── Dockerfile  render.yaml  Caddyfile   # single-container deploy, Render blueprint, HTTPS proxy
├── models/                     # trained checkpoints (best_model.pth, diffusion_checkpoint.pth, ...)
├── results/                    # metrics JSON, plots, fairness_report.html/.pdf, summary.json
├── sample_images/              # 14 held-out test images (2 per class) to try in the app
├── notebooks/train_on_gpu_colab.ipynb
├── docker-compose.yml  .env.example  run_pipeline.sh
```

## 6. API

Browsers authenticate with the session cookies (plus the `X-CSRF-Token` header on writes); scripts can get a bearer token from `POST /api/auth/token` and send `Authorization: Bearer <token>`. Interactive docs: `/docs`.

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | create an account and send the verification e-mail |
| POST | `/api/auth/verify-email` | `{token}` → verifies and signs in |
| POST | `/api/auth/resend-verification` | `{email}` → new verification link |
| POST | `/api/auth/login` | email + password → session cookies (`423` when locked, `403` when unverified) |
| POST | `/api/auth/token` | email + password → bearer + refresh token in the body (API clients) |
| POST | `/api/auth/refresh` | rotate the refresh token (cookie, or `{refresh_token}` for API clients) |
| POST | `/api/auth/logout`, `/api/auth/logout-all` | sign out this device / all other devices |
| GET / DELETE | `/api/auth/sessions[/{id}]` | signed-in devices / sign one out |
| POST | `/api/auth/forgot-password` | `{email}` → reset link (always `202`) |
| GET | `/api/auth/reset-password/validate?token=` | check a reset link before showing the form |
| POST | `/api/auth/reset-password` | `{token, password}` → new password, all sessions signed out |
| GET | `/api/auth/google/login` | start Google sign-in (when configured) |
| GET | `/api/auth/providers` | which sign-in options the server offers |
| GET | `/api/auth/me` | current user (incl. notification preferences) |
| POST | `/api/predict` | multipart image → `predicted_class, confidence, all_class_scores, gradcam_image_url, shap_image_url, top_regions, ...` |
| GET | `/api/history` | paginated, searchable, sortable history (`page, page_size, search, predicted_class, saved_only, sort_by, order`) |
| GET | `/api/history/export` | CSV export |
| GET/PATCH/DELETE | `/api/history/{id}` | view / save + notes / delete |
| GET | `/api/metrics/fairness` | per-class metrics before/after, DPD/EOD, confusion matrices, ROC curves, FID |
| POST | `/api/generate` | `{class_label, num_images≤16, guidance, steps}` → generated image URLs |
| GET | `/api/dashboard/stats` | totals, trend, accuracy, fairness score, class distribution, recent predictions |
| GET | `/api/health`, `/health`, `/api/health/ready` | model status / liveness / readiness (database + models) |
| GET | `/api/automations` | jobs with schedule, last and next run |
| GET | `/api/automations/runs?job=&limit=` | run log |
| PATCH | `/api/automations/{key}` | admin: `{enabled, interval_minutes}` |
| POST | `/api/automations/{key}/run` | admin: run a job now |
| GET | `/api/admin/outbox[/{id}]` | admin: e-mails captured when SMTP is not configured |
| PATCH | `/api/auth/me` | update profile |
| POST | `/api/auth/change-password` | change password |
| GET / PATCH | `/api/admin/users[/{id}]` | admin: list users, change role, enable/disable, verify, unlock |
| GET | `/api/metrics/model` | model card (architecture, training history, metrics) |
| GET | `/api/care/nearby?lat=&lon=&radius_km=` | nearby dermatologists, clinics, hospitals and pharmacies (OSM Overpass → Nominatim fallback, cached) |
| GET | `/api/care/geocode?q=` | city or area → coordinates |
| GET | `/api/care/reverse?lat=&lon=` | area name, country and local emergency numbers |
| POST | `/api/predict/live` | camera frame → image type + fast prediction (nothing stored) |
| POST | `/api/history/{id}/shap` | compute the SHAP explanation on demand |
| GET | `/api/conditions[/{key}]` | condition library (by slug, class code, name or alias) |
| POST | `/api/assistant/chat` | `{message, context?, history?}` → `{answer, urgency, topic, suggestions, source}` |
| GET | `/api/history/patients` | patients with analysis count, sites and highest risk |
| GET | `/api/history/timeline?patient_ref=` | one patient's analyses grouped by body site, with change flags and alerts |

`POST /api/predict` also accepts optional form fields: `patient_ref`, `patient_age`, `patient_sex`, `lesion_site`, `notes`, `quality_score` and `explain` (true/false). `GET /api/history` also accepts `risk=high|medium|low`.

Rate limits per IP: 30 predictions and 10 generations per minute; sign-in routes `RATE_LIMIT_AUTH` (10/minute), registration 5/minute, password-reset requests 5/minute. Uploads must be JPG or PNG and at most 10 MB.

**AI assistant output.** With `ANTHROPIC_API_KEY` set, Claude (`claude-opus-5-5`) gets a specific system prompt (rules, urgency levels, two worked examples) and must return JSON matching a strict schema (`output_config.format`). The reply is validated with Pydantic plus safety rules (no medicine doses, no definitive diagnosis), retried once with the validation error, and replaced by the rule-based knowledge-base answer if it still fails or the API is unreachable. The app also enforces a minimum urgency (e.g. "see a dermatologist soon" whenever melanoma cannot be ruled out), whatever the model says.

## 7. Methods

**Leakage-free split.** HAM10000 has 10,015 images of 7,470 lesions, and many lesions were photographed more than once. The split uses `StratifiedGroupKFold` on `lesion_id`, so no lesion appears in both train and test. Many published HAM10000 accuracies come from random splits that leak these duplicates, so they are higher than what the model achieves on truly unseen lesions.

**Diffusion model.** The generator is a `diffusers.UNet2DModel` with a learned class embedding (7 classes plus a null label). It uses a linear 1000-step schedule and Adam at lr 2e-4. Training uses class-balanced sampling and EMA weights. Sampling uses classifier-free guidance (w = 2) and DDIM with 50 steps.

**Fairness balancing (hybrid).** Every minority class is raised to 800 images per epoch, and `nv` is capped at 2 × 800. Synthetic images make up at most 50 % of a class. The rest of the gap is filled by oversampling real images with strong augmentation. The majority class is re-sampled every epoch, so all real `nv` images are still used. A random 25 % of images are down-scaled during training. This stops the classifier from learning that a blurry image means a synthetic image and therefore a minority class. The balanced run uses CrossEntropy weighted by (1/freq)^0.5 with label smoothing 0.1.

**Fairness metrics.** HAM10000 has no skin-tone labels, so patient **sex** and **age group** are the sensitive attributes:
- *Demographic parity difference*: max − min over groups of P(ŷ = c | group), averaged over classes.
- *Equal opportunity difference*: max − min over groups of TPR_c(group), averaged over classes.
- *Recall gap*: best per-class recall − worst per-class recall (class fairness).
- *Fairness score* (dashboard): `1 − ½·recall_gap − ½·EOD_sex`.

**XAI.** Grad-CAM uses the last conv layer (`conv_head`). SHAP uses `GradientExplainer` (expected gradients) with a 16-image stratified background. The SHAP maps are lightly Gaussian-smoothed, and the top-3 regions are taken from a 7 × 7 grid.

## 8. Tests

```bash
cd backend && python -m pytest -q   # 92 tests: API, auth flows, 2FA (app + e-mail), mail (local SMTP server), admin console,
                                    # view-as, backups, policies, features, Ollama (fake server), review, share links,
                                    # passkeys (software authenticator), audit log, automation, assistant, ONNX, ML service
cd frontend && npm test             # Vitest: password policy, API errors, safety net, roles, menu filtering, Hindi
cd frontend && npm run build && npm run e2e   # Playwright: sign up → e-mail code → sign in → analysis
```
The auth tests cover verification, single-use and expiring reset links, refresh-token rotation and reuse detection, CSRF and Origin checks, lockout after 5 failures, login alerts, rate limiting, session revocation and the error format. CI runs both suites on every push.

## 9. Dataset licence

HAM10000: Tschandl P., Rosendahl C. & Kittler H. *The HAM10000 dataset, a large collection of multi-source dermatoscopic images of common pigmented skin lesions.* Sci. Data 5, 180161 (2018). It is released under CC BY-NC 4.0, so non-commercial use only. The images in `sample_images/` come from that dataset.
