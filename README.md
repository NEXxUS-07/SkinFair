> **SkinFair v10 interface preview** · [Compare the clinician, patient and photo analysis screens](docs/v10/README.md)

> **9.8.0 research preview** · [Kaggle training and local report review](SkinFair-9.5.0-source/notebooks/README.md). Packaged releases below refer to earlier versions.

<div align="center">

# SkinFair AI

**Skin-check app with explainable AI for clinics and patients: phone app, desktop app and web.**

Take a photo of a spot, get an explained result (heat map, spot boxes, likely skin conditions),
read about treatment and talk to your clinic. Fairness-checked across skin types I–VI.

`v9.7.2` · Android APK · Linux AppImage · Windows / macOS installers · installable web app (PWA)

![SkinFair dashboard](docs/screenshots/v97_dashboard.jpg)

</div>

> ⚠️ Research and education only. This is not a medical device and must not be used for diagnosis.

## At a glance

| Lesion result | Deep analysis: heat map | Deep analysis: spots |
|---|---|---|
| ![Result](docs/screenshots/v97_result.jpg) | ![Heat map](docs/screenshots/v97_deep_heat.jpg) | ![Spot finder](docs/screenshots/v97_deep_spots.jpg) |
| **What else it resembles** | **Treatment (compact, medicine pictures)** | **Features per role** |
| ![Skin conditions](docs/screenshots/v97_deep_skin.jpg) | ![Treatment](docs/screenshots/v97_treatment.jpg) | ![Features per role](docs/screenshots/v97_features.jpg) |

| Welcome | Phone home | Skin photo (ringworm) | Lesion result |
|---|---|---|---|
| ![Welcome](docs/screenshots/v97_phone_intro.jpg) | ![Phone home](docs/screenshots/v97_phone_home.jpg) | ![Skin photo](docs/screenshots/v97_phone_skin.jpg) | ![Phone result](docs/screenshots/v97_phone_result.jpg) |

| Usage dashboard | Animated e-mails |
|---|---|
| ![Usage](docs/screenshots/v97_usage.jpg) | ![E-mail](docs/screenshots/v97_email_header.gif) |

### What it does

- **Two AIs, one answer.** Close-ups of a mole go to the 7-type lesion ensemble (EfficientNet + DINOv2, HAM10000 and
  ISIC 2019, melanoma-first rule). Ordinary skin photos go to a 24-class skin-condition model (acne, ringworm, eczema,
  psoriasis, hives, warts…). Anything that isn't skin is refused instead of guessed.
- **Deep analysis on every result**: Grad-CAM heat map, RF-DETR spot boxes, SHAP regions and "what else it resembles".
- **Treatment & medicines library** for 31 conditions (OTC vs prescription, when to see a doctor, sources).
- **Clinic tools**: doctor reviews with biopsy-confirmed accuracy, messages (admin assigns a doctor), appointments,
  alerts, maintenance switch for the phone apps, usage dashboard, roles and audit log.
- **Works offline on the phone**: int8 ONNX models in the APK give a quick check without the server.
- **Fairness**: results evaluated per Fitzpatrick skin type; diffusion-generated images balance the training set.

### Download

Get the latest APK and AppImage from the release files (APK 46 MB; AppImage split in parts, join with
`cat SkinFair-*-linux-x86_64.AppImage.part* > SkinFair.AppImage`). The desktop app runs the server and every model
locally and serves the APK and its QR code to phones on the same network. Google sign-in setup: Admin panel →
Google sign-in (step-by-step in the app).

## Architecture

It contains:

| Module | Technology | What it does |
|---|---|---|
| 1. ML pipeline | PyTorch, diffusers (DDPM) | EDA, bias analysis, a class-conditional diffusion model that generates synthetic lesion images |
| 2. Classifier | EfficientNet (timm) | Skin lesion classification (7 classes), baseline vs fairness-balanced |
| 3. XAI | pytorch-grad-cam, SHAP | Grad-CAM heatmaps + SHAP maps + top-3 regions for every prediction |
| 4. Backend API | FastAPI, SQLAlchemy, JWT in httpOnly cookies | Verified sign-up, password reset, sessions, prediction, history, metrics, generation, built-in automation, rate limiting |
| 5. Database | PostgreSQL (SQLite for local runs), Alembic | users, predictions, synthetic_images, model_metrics, fairness_reports |
| 6. Frontend | React 18, Vite, Tailwind, Recharts, Workbox | Installable PWA with the dashboard, analysis, live camera, tracking, care finder, library and admin pages |
| 8. Desktop | Electron + PyInstaller | Windows/macOS/Linux installers that run the backend and models locally, offline |
| 7. Fairness eval | scikit-learn, scipy, Jinja2, WeasyPrint | DPD / EOD / recall gap, McNemar tests, HTML + PDF report |


### Smart routing: any skin photo gets a proper answer

The HAM10000 lesion model only understands **dermoscopic** images. Every upload is therefore screened first (`ml/skin_screening.py`):

| Detected image type | What happens |
|---|---|
| Dermoscopic lesion image | 7-class EfficientNet lesion model, with Grad-CAM, SHAP, risk level and a report |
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
- **Melanoma first, then a safety net.** Since v9.6, melanoma is reported as the result whenever its probability reaches 20% (`melanoma_threshold` in `models/ensemble.json`, tuned by `ml/tune_melanoma.py`), because a missed melanoma costs far more than an extra referral. If another high-risk class (BCC) gets 20% or more but isn't the top prediction, the result, report and assistant warn that it cannot be ruled out and recommend a dermatologist.
- **Lesion tracking.** A per-patient timeline grouped by body site, with a risk and confidence trend chart, side-by-side comparison of any two visits, and alerts when the predicted class or risk changes.
- **Share and follow-up.** Share a result via WhatsApp or email, copy it, or download a calendar reminder (.ics, with a 1-day alarm) timed by risk: 2 weeks, 6 weeks or 3 months.
- **Voice read-out.** A "Listen" button reads the result and advice aloud in English, Hindi, Spanish or French, using the browser's speech engine. It works offline.
- **Model card.** Architecture, data, training curves, metrics, intended use and limitations.
- **Phone app settings.** Settings → Phone shows the server the phone uses, lets you change it, and (since v9.6) set the clinic's *fixed internet address* the phone falls back to, tested before it is saved. Also app lock with fingerprint or screen lock, instant alerts, and the offline quick check.
- **Interface.** Light, dark or system theme. A ⌘K / Ctrl+K command palette, a collapsible sidebar, toast notifications, skeleton loading states, and layouts that work on phones.

## What's new in v9.7.2

* **Google sign-in on phones fixed**: no more "Error 400: invalid_request". Phones use Android's account picker; the
  in-browser fallback is only offered when the server has a public https address. Setup errors are explained in the app.

## What's new in v9.7.1

* **Deep analysis** on every lesion result: heat map, spot boxes and which skin conditions (acne, ringworm, eczema,
  psoriasis and more) the photo also resembles. Skin photos get a **Run deep analysis** button for the lesion AI.
* **Treatment** panel is compact and shows real photos of each medicine's form (tablets, cream tube, lotion...).
* **Admins get every feature**, always. Disease pictures from Wikimedia load again (APK and desktop).
* **Desktop fixes**: skin-condition results, similar cases, image generation and the spot finder work again in the app.
* **Phone fixes**: sharp screen after animations; Google sign-in falls back to the phone's browser if the account
  picker fails. For the picker, add an Android OAuth client in Google Cloud: package `ai.skinfair.app`, SHA-1
  `02:5E:DE:44:68:55:A0:58:55:7B:54:7F:C5:CD:6E:A8:31:18:04:39`.

## What's new in v9.7

- **Reinstall the phone app once.** The 9.7 phone app is signed with a new key, so Android cannot update 9.6 or older in place. Uninstall the old SkinFair app, then install 9.7. Later updates install over 9.7 as usual. Your account and analyses stay on the server; only the app's saved sign-in and settings on that phone are reset.
- **A more accurate model, also in the phone app.** The DINOv2 member now mixes its HAM10000 head (85%) with a new head trained on 21,754 ISIC 2019 images (15%). The HAM10000 validation and test lesions were left out of that training. The mix was chosen on the validation split, and the test split was used once. EfficientNet + DINOv2 on the HAM10000 test split, before → after: balanced accuracy 70.7% → 71.7%, macro-F1 0.739 → 0.754, accuracy 85.4% → 85.8%. With the re-tuned melanoma threshold (0.21): melanoma recall 82.5% and precision 53.5% (9.6: 83.7% and 50.7%), balanced accuracy 73.2% (9.6: 72.1%). The head trained on ISIC 2019 alone was worse (test balanced accuracy 68.5% in the mix), so it was not used on its own. The phone's offline check uses the same mix, still in one pass. Numbers: `results/isic2019_dino.json`, `results/melanoma_threshold.json`. These are honest held-out numbers: the model is not at 90%.
- **Messages go to the admin first, then to a doctor.** A patient's *Message the clinic* button (under every result, and in Messages) now reaches the clinic's admins, not every clinician. The admin picks *Pass to a doctor…* in the conversation. That doctor is told, sees the conversation from then on and gets every new message. The patient sees who answers. In the inbox, each patient conversation shows its doctor or *Needs a doctor*.
- **Admins book check-ups and send alerts:**
  - Appointments → *Book for a patient*: an admin or doctor books a check-up directly (patient, doctor, time, in person, video or phone). The patient and the doctor are told on the bell, live and on the phone. A private video link is made automatically.
  - Admin panel → *Send an alert*: a short notice to everyone, all patients, all doctors or chosen people, with an optional page it opens.
- **Skin-photo analyses are private.** Patients, doctors and researchers see only their own skin-photo analyses. Admins see all of them, and only admins are told about new ones.
- **New results screen.** In the new look, results open with a black summary card: the photo, the answer in large type, how likely it is, a dot bar, the three top possibilities with orange bars, and the Listen, Assistant and PDF buttons. Skin-photo results have the same card.
- **Photo guide.** *Add a photo* shows five tips (daylight, 10 cm, spot in the middle, tap to focus, no flash). Before the first camera photo, a short guide opens once.
- **Usage dashboard.** Admin panel → *Usage*: analyses per day (lesion and skin photo), active people, analysis speed, the busiest users and phones in use, over 7, 30 or 90 days or a year.
- **Biopsy results.** Doctor review → Performance has an *All reviews / Biopsy-confirmed only* switch, so the accuracy shown can be limited to cases a lab confirmed. *Export training data* downloads the reviewed cases as CSV (no patient names or references) to retrain the model later.
- **Model drift alerts.** The weekly check also warns when many recent photos give a "not sure" result (more than 35%), with the reasons in the e-mail and a bell alert to admins.
- **Self-check reminders.** Patients who allow reminders get a monthly reminder to check their skin (bell and phone). Settings → Notifications → *Self-check reminders* turns it off.
- **Fixes:**
  - Selected options in Settings → Appearance were unreadable in dark mode with the Ember colour; the text is visible now.
  - *Share the app* opens the *Get SkinFair* page with the QR code.
  - The *Old look* shortcut was removed from the profile menu. The classic look is still in Settings → Appearance.
- **Phone app:** not shrunk or compressed. Android backups of the app's data are off, so a sign-in cannot be copied to another phone through a backup. The screen scrolls more smoothly and the page is not reloaded after taking a photo.
- **Shut down the phone app for maintenance.** Admin panel → *Shut down / maintenance*: one button closes the phone app (or phones and computers) for everyone except admins. People see an animated *Under construction* screen with your title, message, an optional countdown to the time it is back, and *Check again*. Choose the animation (construction, upgrade, new launch), use a ready-made message, or let doctors keep working. Open apps switch at once, the others within a minute. When you open the app again, people see a short *We are back!* animation.
- **Smoother welcome intro.** The intro builds in steps: the SkinFair dot logo draws itself dot by dot, the headline slides in sharp, the *Swipe to get started* bar shines and its button nudges to show the swipe, and the screen fades out smoothly when you start. Only motion and fading are animated, which phones can draw cheaply, and it is still when the phone is set to reduce motion.
- **Animated e-mails.** Every e-mail (verification, password reset, alerts, messages, reports) has a new dark header in the app's orange look. The SkinFair dot logo builds itself dot by dot, the name slides in and an orange ring pulses. It is an animated image, so it plays in Gmail, Outlook.com, Apple Mail and phone mail apps. Outlook on Windows shows the finished logo. Apple Mail also fades the e-mail in, moves a shine along the orange bar and makes the button pulse gently.

## What's new in v9.6

- **Melanoma is called more often when it might be there.** An analysis now reports melanoma first whenever its probability reaches 20%, even if another class scores higher. On the HAM10000 test split this raises melanoma recall from 57% to 84%, while precision falls from 70% to 51% (more referrals that turn out benign). Balanced accuracy goes from 0.707 to 0.721. The threshold was chosen on the validation split by `ml/tune_melanoma.py` and is stored in `models/ensemble.json` (`melanoma_threshold`). It applies to full analyses and the live camera.
- **New in the interface:**
  - Settings → Phone has a new *Fixed internet address* card, with *Test and save* and *Use the built-in address* buttons, and a clear message when an address is not saved.
  - Results show **Melanoma** as the main result (red, urgent referral advice) when its probability is 20% or more, so the traffic light, report, PDF, voice read-out and assistant all lead with it.
  - The live camera uses the same melanoma rule.
- **Changeable fixed internet address in the phone app.** Settings → Phone → *Fixed internet address*: enter the clinic's https address, tap *Test and save*. The phone checks that it is a SkinFair server, then uses it in place of the address built into the app when it looks for the server and when it shares the app. *Use the built-in address* goes back.
- **Continuous integration runs again.** The GitHub Actions workflows are at the repository root, so tests, dependency audits and release builds run on every push.
- **More tests.** New frontend tests for Predict, Settings and Dashboard, and backend tests for the melanoma threshold.
- **Signing key removed from the repository.** The Android signing key is no longer in the repository, and a `.gitignore` keeps keys and keystores out.

## What's new in v9.5

- **Phone app updates for everyone:**
  - When the desktop app is updated, every user is told once, by themselves, that the new phone app is ready. They see it on the bell, as a live alert and as a phone notification.
  - In Admin panel → Phones & connections, "Send update to all" sends the same alert again in one click.
  - On the phone the update card with the Download button opens at once.
- **Faster first screen:** the home shows instantly from the last saved data, then refreshes. The 3D body and the charts load only when they come into view. The saved data is cleared on sign-out.
- **New look on the remaining pages:** Results, Analytics, Model card and Settings use the new cards, with bold headers, black tabs and a black first number card.
- **Sign-in screens:** they follow the phone's or computer's light/dark setting (Auto), and so do the intro and the Android start screen. A tap on the switch picks Light or Dark; the next tap goes back to Auto.

## What's new in v9.4.1 (phone app)

- The app connects to the clinic's fixed address reliably, even after the clinic computer was reinstalled. An old one-time tunnel address is replaced by the fixed address automatically.
- The app opens faster: saved settings load together, and the connection to the server starts while the first screen draws. The intro is shorter.
- The 3D body on the phone home has its proper height again.

## What's new in v9.4

- The computer home fits one screen with no scrolling: three columns that size to the window. The Today card uses a bold font.
- The full dashboard is now its own menu item, "Full dashboard", in the side menu and on the phone's menu. The pill button above the phone tab bar is gone.
- The dot background is smoother. Dots near the mouse lean towards it. On the phone, a slow orange shimmer moves across the dots like a reflection.
- Buttons and menus stay still when the cursor moves, because there is no blur over the moving background.
- Text is darker and bolder throughout the new look.
- The "Ask SkinFair" button is a small round icon. After an analysis it opens out for a few seconds to "Ask about this result".
- Admin panel → Features: each role can have these switched on or off:
  - Full dashboard
  - New/old look switch
  - Share the app
  - Instant alerts switch
  - Moving dot background
  - Swipe review on phones
  - Phone update prompt
- Opening screen:
  - The SkinFair logo sits above the card.
  - The animation is smooth, even while the app is loading.
  - On Android 12 and later, the start screen shows the new logo on the intro colour instead of the old icon.

## What's new in v9.3

* **New look everywhere, old look one tap away.** The phone, web and desktop apps all open in the new look (light grey,
  white cards, black cards, orange accent). "Old look" / "New look" in the account menu switches back and forth; Settings
  → Appearance still has Liquid Glass and Classic.
* **Interactive dot background.** A fine dot grid behind every screen leans toward the mouse or finger and glows orange
  near it. It only draws while something moves, so the phone stays cool; it is off with "reduce motion".
* **New intro.** The start screen on every app (and the Android launch screen) is the black SkinFair card with the
  dot-matrix logo: "Check smarter. Care anywhere."
* **Computer home in three columns** with the 3D body map (black stage), the week's dot chart, today's work and the
  top conditions. The full dashboard is still one button away.
* **Sign-in** in two columns on a computer, fitted to the window on every screen size (no scrolling), and compact on
  phones.
* **Every page:** pill tabs, soft grey fields, black icon bubbles, and black summary cards on Patients and Appointments.
* **Admin panel:** folding menu groups (the menu never scrolls), a smaller header and tiles, and an Overview that fits
  the window.
* **E-mails from patients** carry the patient's medical identity card: photo, patient ID, condition, allergies,
  emergency contact. Allergies and emergency contact are new fields under Settings → Profile.
* **Update prompt in the phone app.** When the clinic computer has a newer APK, the phone shows "Update available –
  SkinFair 9.x" with one Download button.

## What's new in v9.2

* **9.2.1: the new look reaches updated phones.** A phone that updates from 9.1 or older now switches to the new
  look (Ember) on its first start and shows the swipe-to-start welcome once; before, it kept the look saved by the
  old version. The sign-in, create-account, forgot-password and connect screens have the new look too (grey page,
  black card with the dot logo, white form card). Anything chosen later in Settings → Appearance is kept.
* **Review on the phone.** Doctor review on a phone shows one case at a time as a card: swipe right to confirm the
  result, swipe left to pick the right diagnosis. Buttons do the same, plus Inconclusive and Skip, and the last
  decision can be undone. On a computer the queue is unchanged.
* **Message and Report on every analysis.** Every analysis card (Patient history, the patient home, skin-photo
  analyses) has a Report button and a Message button. Patients write to their care team; doctors and admins write
  straight to the patient. The analysis goes with the message.
* **Instant alerts with the app closed, on any network.** The Android app keeps one connection to the clinic server
  open and shows each message and alert the moment it is saved, on Wi-Fi or mobile data, on the same network or over
  the internet link. Android requires a small permanent notification while this runs ("Instant alerts are on"); it
  can be turned off in Settings → Phone. The 15-minute background check stays as a backup.
* **E-mails with ID cards.** Every e-mail has a new design. It shows who sent it (photo, name, role, staff ID and
  clinic, like a staff badge) and, when it is about a patient, a medical identity card (name, patient ID, reference,
  age and sex, condition, last check). An "About this e-mail" box lists the sender, recipient, date and subject.
* **Get the app: a QR screen.** Clinic poster (QR) opens on a scan screen with an Android app / Web app switch and an
  orange QR card, with Copy link, Share and Download. The page a phone opens after scanning has the same look and
  opens on the choice that was scanned. The printable A4 poster is one tap away and can point to either choice.
* **Share the app.** "Share the app" in the profile menu and at the bottom of the menu drawer opens the phone's share
  sheet (WhatsApp, SMS, e-mail) or copies the link.
* **Ember look for the phone app.** A new phone home in the style of modern finance apps. It starts with a "Swipe to
  get started" welcome screen with dot-matrix art. The home screen has:
  * a black card with the big number and its decimals in grey, a trend chip and an instant-alerts switch;
  * four round quick actions;
  * a tick dial (reviews done, or days since the last self-check) and a dot progress bar;
  * a black "Instant alerts: Active" switch card and recent activity;
  * a dot-matrix chart of the week (All or High-risk) with the busiest day in orange;
  * a black "Top conditions" card with orange bars.

  It also brings a light grey page, a floating black tab bar with an orange centre camera and an active dot, two-tone
  page titles, an orange start-up screen and the Urbanist font. Ember is the default in the Android app. Settings →
  Appearance switches between Ember, Liquid Glass and Classic on any device, and on a phone the full dashboard (3D
  body, AI & data) is one tap away.

## What's new in v9.1

* **Real-time on the phone, without the heat.** The phone app used to ask the server again and again (bell, unread
  count, camera prompts, notifications): about 48,000 requests a day while it sat idle. Over the free internet link
  that quickly uses up the monthly allowance, and then messages, dots and the feed arrive late or not at all. Now
  everything comes through the one live connection and the old checks run only while it is down: an idle, signed-in
  phone sends no requests at all. Messages show up in an open chat in well under a second.
* **Phone dashboard.** The weather is a small icon and temperature next to the clock (tap it for the full weather
  card). The 3D body is smaller and comes after today's numbers; staff get a greeting card with the key numbers and a
  New analysis button; the patient home shows its shortcuts as compact tiles. In the Android app the home screen keeps
  its size (no pinch zoom).
* **Faster app, smooth menu.** The slide-out menu is a solid panel that only slides (the blur behind it was redrawn
  on every frame). After start-up every menu page is loaded in the background, so each opens instantly.
* **Premium QR codes.** Rounded dots, the SkinFair logo in the middle and a gradient frame, with the address and a
  Copy address button underneath. Still scannable: checked with the app's own scanner at every size used.
* **Cooler phone.** The header clock stops while the app is in the background and the background heartbeat line is
  drawn still on touch screens.
* **Skin-photo analyses in Patient history.** They show at the top of Patient history (photo, condition, how sure,
  date) the moment they are saved, on every device of the person and of the care team.
* **Message your doctor from the result.** Under every result there is a "Message your doctor" card: one-tap
  questions ("Is this serious?") or your own, sent with the analysis straight to the care team's chat. It shows when
  a doctor is online. Links to analyses in messages open them.
* **Sounds.** A short chime and vibration when an analysis is ready (messages and alerts already had theirs).
* **Correct online status.** A patient's chat shows "A doctor is online now"; doctors' online/offline changes reach
  patients at once, and a slow internet link no longer shows a connected person as offline.
* **QR code page.** Scanning the desktop's QR code always opens the download page now (the app's offline cache used
  to show the web app instead). The page is simpler: **Android app** (APK, with version and size) or **Web app** (in
  the browser), plus short tips.

## What's new in v9.0

* **Every analysis reaches the admins.** Lesion (dermoscopy) analyses and everyday skin-photo analyses both notify
  the admins and clinicians of the clinic, with the condition, how sure the analysis is and a link to the report.
  Notifications are now stored on the server, so nothing is lost when the app was closed; the bell catches up when it
  opens.
* **Phone alerts when the app is closed.** The Android app checks the clinic's server about every 15 minutes in the
  background and shows new messages, doctor replies, follow-ups and analyses as phone notifications. Tapping one opens
  the right page. Signing out stops it. (Firebase push still works when it is set up; this needs no extra setup.)
* **A report for skin-photo analyses.** "Report (PDF)" on a skin-photo result, and Generate Report, make a one-page
  A4 report: the photo with the pointer and the area box, the most likely condition with its range, the other
  possibilities, the skin cancer check, what usually helps, when to see a doctor and the medicines often used.
* **Plain condition names and honest uncertainty.** Results say "Herpes or HPV (viral infection)" instead of
  "Herpes, HPV and other STDs", with the dataset group underneath. When the models are not sure (top answer under
  30%, or two answers close together) the result says **Not sure what this is** and lists the closest matches instead
  of naming one. A range bug that could show "95-100%" for an unlikely condition is fixed.
* **Better spot marking.** Spot rings stay on the main area of skin: no more rings on hair, clothes or the wall
  behind the person, and fewer, stronger spots.
* **Smoother phone app.** The 3D body has no real-time shadows on phones (a painted soft shadow instead), draws at a
  lower pixel ratio, draws only while it is touched or changing and stops turning by itself after 8 seconds. Glass
  blur is lighter and decorative animations stop on touch screens.
* **Smaller app.** The phone's offline models store their weights in half precision while the maths stays in
  float32 (`ml/shrink_onnx.py`): EfficientNet 16.0 -> 8.1 MB with the same answer on 1,501 of the 1,503 test photos
  and the same accuracy; the photo-type and condition heads 3.2 -> 1.6 MB with the same answer on all 13,340 test
  photos. The 3D body file is 30% smaller (16-bit positions, largest change 0.014 mm). The spot detector is half the
  size (114 -> 60 MB; same spots on 99 of 100 photos, and faster), and the desktop app leaves out PyTorch's own test
  programs. **APK 53.7 -> 43.9 MB (18% smaller); desktop download 1.49 -> 1.38 GB, 2.4 -> 2.1 GB installed.** The
  server's main models (EfficientNet, DINOv2, CLIP, PanDerm) are unchanged. The bundled desktop server answers about
  3 seconds after start and has every model loaded after about 9 seconds.
  Not reached: the 30-40% target. The rest of the size is the main models (kept as they are on purpose; PanDerm's
  licence also allows it to be shared only unmodified), PyTorch and OpenCV. Shrinking the Android code with R8 was
  left off because it could not be tested on a real phone here.
* **Admin panel at one fixed size.** No page zoom, text zoom or pinch-zoom while it is open (your zoom comes back
  when you leave), no sideways drift, a fixed content width, and compact two-column tiles on phones.
* **Premium finish.** Layered card shadows, gradient buttons, and nothing cut off: the top bar fits at 1280 px, the
  phone header shows the whole page title and the weather values wrap.

## What's new in v8.0

* **The app is now called SkinFair** (no "AI" in the name). The desktop app keeps its existing data folder, so
  patients, analyses and settings are all still there after the update.
* **A fixed internet address**: the phone app connects to the clinic's ngrok domain
  (https://garland-speller-applaud.ngrok-free.dev) by default, and always tries it when looking for the computer again.
  The desktop app runs ngrok on that domain by itself (Settings → Phone from anywhere: Automatic / ngrok / Cloudflare;
  the ngrok authtoken is entered there or with `ngrok config add-authtoken`, never in the code). App traffic carries its
  own name, so ngrok's "visit site?" page never replaces pictures or live updates. The clinic poster prints the
  address under its QR code.
* **No more "internal error until restart"**: the analysis limit counted every phone behind the internet link (and the
  desktop window) as one address, so a busy clinic used it up together and analyses failed until the app restarted.
  Limits now count per signed-in user (120 analyses a minute each). The database runs in write-ahead mode with a lock
  wait (no "database is locked" under load), the analysis engine repairs itself after unexpected failures (it loads
  the models again in the background), and the app retries busy moments by itself. Tested with six devices
  analysing at once: no errors.
* **Everyday skin-photo analyses are saved** (with their pointer) and **clinicians and admins are told about every
  analysis** live in the app, with a link to open it. **"Analyze as dermoscopic"** overrides are reported to the
  administrators (with what the photo check had said) and recorded in the audit log.
* **Treatment button** on every result: what helps first, treatment options (over the counter / prescription),
  medicines with how to use them and the form they come in (pictures of a cream tube, tablets, a bottle...), when to see
  a doctor, prevention and sources (DermNet, NHS, AAD). General information, with a clear safety note.
* **Premium look**: an iOS-style frosted-glass tab bar on phones (floating, with an active pill and a raised camera
  button) and a glass slide-out menu; a clinical teal 3D body stage (imaging grid, medical crosses, heartbeat line); an
  admin **Overview** page (people, analyses, reviews and phones waiting, app errors, overrides, failed sign-ins, the
  engine, storage, quick actions), section search and a back button in the admin panel; the top bar fits at laptop
  widths.
* **Smoother phones**: no edge smoothing on dense phone screens, and phones with little memory start with the flat
  body map (one tap shows the 3D body).
* **Wrong pictures are refused**: the image-type check was retrained on far more varied data (screenshots, documents,
  textures, everyday objects from Imagenette, phone skin photos from SCIN, PAD-UFES-20 and Fitzpatrick17k, dermoscopy
  from HAM10000 and ISIC 2019; `ml/prepare_v8_data.py`, `ml/train_gate_v8.py`). On held-out test pictures overall
  correctness went from 87.8% to **99.5%**: screenshots 72.5% → 100%, documents 83.3% → 100%, textures 76.2% → 98.3%
  refused; SCIN phone photos 61.3% → 98.4%, PAD-UFES-20 11.1% → 99.6%, Fitzpatrick17k 84.7% → 99.1% and ISIC 2019
  95.7% → 99.8% accepted (HAM10000 100% → 99.5%).
* **Everyday skin photos, more accurate**: the 24-condition model is now also trained on PAD-UFES-20 smartphone
  photos and Fitzpatrick17k clinical photos across skin tones (`ml/add_v8_skin_photos.py`,
  `ml/tune_skin_head.py --scin --more pad,fitz`). Mean balanced accuracy over its four test sets (never used in
  training) went from 39.6% to **58.4%**: PAD-UFES-20 smartphone photos 22.2% → 78.4% (accuracy 18.0% → 90.0%),
  Fitzpatrick17k 31.6% → 50.8% (accuracy 28.0% → 54.2%), SCIN phone photos 32.3% → 32.8%, DermNet atlas 72.2% →
  71.7% (accuracy 75.1% → 75.3%, top-3 88.2% → 88.9%). Bacterial infections 45% → 63%, psoriasis 51% → 64%, herpes
  59% → 66%, pigmentation 67% → 72% (warts 61% → 57% and contact dermatitis 66% → 62% are a little lower).
* **Lesion model with ISIC 2019, tested and not adopted**: a CLIP lesion head trained with the extra ISIC 2019 photos
  scored the same on HAM10000 validation photos (81.0% balanced accuracy, no gain) and lowered melanoma recall there,
  so the current head is kept, as the adoption rule requires (`ml/train_clip_head_v8.py`,
  `results/clip_head_v8.json`).
* **New data used**: PAD-UFES-20 (smartphone lesion photos, split by patient), Fitzpatrick17k (clinical photos across
  skin tones, mapped to the 24 conditions) and ISIC 2019 (9,017 dermoscopy photos after removing 16,315 that may be
  HAM10000 copies, found by picture fingerprint). DDI (Stanford) needs an approved access request, so it is not used.
* **Not in this version**: a 3–4 times smaller ONNX-only engine. The CLIP model changes its answers when converted
  (int8 ONNX similarity as low as 0.971), and the heat maps, SHAP, PanDerm and the skin heads all need PyTorch, so
  the safe saving today is only about 10%. It stays on the list.

## What's new in v7.2

* **Better on real phone photos (SCIN)**: the 24-condition model is now also trained on 2,465 dermatologist-labelled
  phone photos from SCIN (Google and Stanford Medicine, 2024), chosen for the hardest conditions (bacterial
  infections, herpes, scabies and bites, psoriasis, contact dermatitis) and the common ones (eczema, hives, fungal,
  acne, healthy skin), with stronger class weights and a per-condition correction chosen on validation photos
  (`ml/add_scin_photos.py`, `ml/tune_skin_head.py`). On 305 SCIN test cases (phone photos, never used in training):
  accuracy **7.5% → 42.6%**, balanced accuracy 14.1% → 32.3% (eczema 0% → 53%, contact dermatitis 2% → 50%,
  acne 7% → 79%, hives 15% → 71%, bacterial infections 24% → 35%, herpes 0% → 33%, scabies and bites 0% → 15%).
  On the 4,667 DermNet atlas test photos balanced accuracy is unchanged (72.2%), accuracy 77.7% → 75.1% and top-3
  91.1% → 88.2%; some conditions are lower there (malignant lesions 81% → 71%, warts 70% → 61%, psoriasis 66% → 51%,
  bacterial 53% → 45%). The model was kept because the rule fixed before testing (the mean of the two test sets)
  favours it, and phone photos are what the app sees. The separate malignancy check still runs on every photo.
  Results: `results/skin_head_tuning.json`.
* **How sure the AI is, as a range**: "60–75% likely" instead of one number. For lesions the range is where the
  app's models (EfficientNet, DINOv2, CLIP, PanDerm) agree: the combined probability ± their spread, at least 5
  points wide; for skin photos, the spread between the model's heads and views. Shown on the result, the report page
  and the PDF; saved with each analysis (database migration 0020).
* **Similar cases**: the three labelled reference pictures that look most like the user's photo (closest CLIP
  embeddings): 605 phone photos (SCIN close-ups and the library's clinical photos) and 239 HAM10000 dermoscopy
  images, 7.7 MB in `backend/similar` with credits. Pictures of private areas are left out.
* **Offline check on the phone for everyday skin photos**: the phone's DINOv2 model now also describes the photo,
  and two small heads say what kind of photo it is and which of the 24 conditions it looks like
  (`ml/train_phone_skin.py`; the APK does not grow). On test photos never used in training: photo type 99.9%
  correct (3,808 photos), 24 conditions 63.8% balanced accuracy and 86.6% top-3 on DermNet (the full analysis on the
  computer: 72.2%), 27% balanced accuracy on SCIN phone photos. The lesion check is unchanged.
* **One-click update**: Help → Install update… (or Settings → Updates): choose the new AppImage, any one of its
  parts or the Windows installer; the app checks every file against SHA256SUMS, joins the parts, installs, points
  the menu at the new version and restarts (the old version can be removed in the same step). The app no longer
  contacts any update site by itself; an own update server can still be set.
* **Windows installer (.exe)**: built on Linux with the official embeddable Python 3.12 for Windows, the Windows
  builds of every library and the Visual C++ runtime, packed by NSIS (`desktop/scripts/build_win_server.py`,
  `desktop/electron-builder.win.js`). Not yet tested on a Windows PC.
* **Video walkthrough script**: `docs/VIDEO_WALKTHROUGH.md`, a 6-minute scene-by-scene script for the desktop and
  phone apps.
* Tests: back-end tests for the ranges, similar cases and the backup channel; desktop tests for the update from a
  file; the end-to-end tests check the similar-case pictures and the ranges.

## What's new in v7.1.2

* **Messages in real time on every link**: some internet links (the phone-from-anywhere relays) hold back the live
  stream and deliver it in batches, so new messages only showed after a refresh and people looked offline. The app now
  notices this within a few seconds and switches to a backup channel that asks the server again and again (long
  polling); it remembers the choice for next time. An open chat also checks for itself whenever the live link is down.
* **Online dots that follow people**: the green dot in Messages, the new-conversation list and the admin "Online
  now" list changes the moment someone opens or closes the app (no reload). Online means the app is open on a device
  right now, or the account was used in the last five minutes.
* **Red dots**: every notification (message, diagnosis, review, appointment, new account, phone waiting, app error)
  puts a red dot on the menu item it belongs to, in the sidebar, the admin shortcuts and the phone tab bar ("More"
  when the item is in the full menu). The dot clears when that page is opened.
* **Phone header**: the home page shows the app name, SkinFair, instead of "Dashboard".
* **Pointer on the phone**: Android often restarts the app's page while the camera is open, and an everyday skin
  photo's result is not stored on the server, so the result and its pointer were lost. The last result is now kept
  on the device (cleared at sign-out); the photo comes back from the server, and "Analyze as dermoscopic" still works.
* **Connect my phone (Phone Camera)**: works over the backup channel too, and the phone looks for a waiting camera
  request the moment its live link connects, so the "Use this phone as the camera?" prompt appears at once.
* **New logo** on the desktop start-up screen and on the phone download page (the last places with the old one).
* Tests: 174 back-end, 33 front-end and 8 end-to-end (new: real-time messages over a buffering link with online and
  red dots; Connect my phone; the pointer after a page restart).
* **Phone from anywhere with Wi-Fi mode on**: the desktop server now keeps the real address of the internet relay, so
  a phone that comes in over the internet is no longer refused as "not on the same network".

## What's new in v7.1

* **Pointer to the condition on clinical photos**: for acne, ringworm, pimples, warts and the other skin conditions,
  the result shows *where* on the photo the condition is: a red pointer on the clearest spot, a dashed box around the
  affected area, a ring around each separate spot, and an optional heat map (chips: Pointer, Spots, Heat map). It is
  found by comparing the skin with the person's own normal skin (redness, darkness, scale, rough surface; hair and
  background ignored), finding round spots (not creases or finger gaps), and running the skin-condition model on parts
  of the photo. For acne the spot finder also boxes each pimple. The phone camera results show the same red dot.
* **Stronger skin-condition model** (acne, ringworm, warts, eczema and 20 more): a new CLIP + DINOv2 head
  (multi-view training, mirrored test-time views, 3 heads) trained on all 15,557 DermNet training photos plus
  healthy-skin and face photos (17,192 in all; `ml/improve_skin_head.py`). On all 4,667 test photos, never used in
  training: balanced accuracy **59.3% → 72.2%**, accuracy 65.1% → 77.7%, top-3 83.8% → 91.1%; ringworm recall
  60% → 81%, warts 57% → 70%, acne 91% → 97%, eczema 55% → 71% (`results/skin_head_v2.json`).
* The ABCDE card was removed from the analysis.
* **Pointer on legs and arms**: checked on leg photos (vasculitis, cellulitis, eczema): it marks the affected skin and
  ignores the background and the healthy limb.
* **New logo everywhere**: app icon (Android, desktop, browser), start-up intro, sidebar, sign-in, PDF reports and
  posters. In the app it is a tile that follows the appearance (dark tile on the light theme, light on dark).
* **Results page** in the menu: every analysis opens there; "Analyze as dermoscopic" works from it.
* **Crash alerts**: if a page of the app crashes for anyone (browser, desktop or phone), the server records it in the
  audit log and alerts the admins live, by push and by e-mail (the same crash at most once per 10 minutes).
* **Faster**: after the models load, one full analysis runs in the background, so the first real analysis takes about
  0.5 s instead of 3.5–4.7 s; the pointer uses fewer photo windows (skin photos 1.4 s -> 0.85 s on CPU).
* **Extra models can be real members**: `ml/train_extra_heads.py` trains a skin-lesion head for an extra
  image-and-text model (MONET, SigLIP so400m, ...) on HAM10000 and finds the share that helps most on validation
  without lowering melanoma recall. A model with a trained head gets up to that tested share (all extras together at
  most 50%, AI models page shows the numbers and a "Use X%" button); models without one stay at 15% together.
* **Phone from anywhere, more reliable**: the desktop checks its new internet address through public DNS-over-HTTPS
  when its own DNS has not caught up, so the phone link no longer hangs on "Checking". The phone finds the computer
  again by itself (relay, local network scan, hotspot ranges); after the first QR scan only sign-in is needed.
  If Cloudflare cannot be reached from the network (port 7844 blocked) or cloudflared is not installed, the desktop
  switches by itself to a backup https link over ssh (localhost.run, port 22, no account). The backup link goes
  through a local relay that marks every request as internet traffic, so sign-in rate limits and the other internet
  rules apply exactly as with Cloudflare.
* **Report page**: one fixed, aligned toolbar (Back / Print / PDF, then sharing and export), same button size.
* Training scripts save their progress and resume after a restart.

## What's new in v7.0

* **All models as one, tuned together**: EfficientNet-B0, DINOv2, the CLIP head and the PanDerm head get their shares
  and the confidence temperature from one joint search on the 1,503 validation photos (melanoma recall kept at least
  as high as before); the "not sure" cut-offs were moved so the app abstains as often as before. Test split, scored
  once (`results/combined_model.json`): balanced accuracy **76.3% → 77.4%**, melanoma recall **72.9% → 73.5%**
  (accuracy 86.7% → 85.3%: rare, dangerous types are called more often). The AI models page shows these numbers.
  Extra image-and-text models (AI models page) are not trained on skin lesions, so together they get at most 15%.
* **Full AI on the phone, offline**: the APK runs both image models on the device (EfficientNet-B0 + DINOv2 int8)
  with a melanoma weight chosen on validation: test balanced accuracy 72.2%, melanoma recall 72.3% (the previous
  one-model check: 70.1% / 63.9%). Photos taken offline are still analysed in full when the phone reconnects.
* **Ask a specialist (teledermatology)**: staff send a secure link (expiry, optional password, optional e-mail) to a
  specialist who needs no account; they see the photos, the AI result and earlier photos of the same spot, and send
  back diagnosis, urgency and advice (once). The clinic is notified; the opinion appears on the case and the report,
  and "Use as doctor review" records it.
* **Mole map**: Lesion tracking shows a body map of the patient's spots by latest risk, and each spot can have a
  re-photo reminder (every 1, 3, 6 or 12 months); a job tells the clinician once per due period.
* **Hospital link** (Admin panel → Hospital link): HL7 v2.5.1 ORU^R01 export next to FHIR R4 on every report, and
  "Send to hospital" by FHIR or HL7 over HTTPS, or HL7 over MLLP/TCP with ACK check; optional automatic sending after a
  doctor's review; encrypted token; every send in the audit log.
* **Cloud server** (Admin panel → Cloud server): deployment options, address check, a password-protected move package
  (database + photos) for the cloud server, and a "clinic moved" switch that offers phones a one-tap move.
* **Mobile hotspot and laptop hotspot**: the phone finds the computer on the laptop's hotspot (Linux 10.42.0.x,
  Windows 192.168.137.x), its own hotspot or the clinic Wi-Fi, and finds the same computer again after a network
  change while staying signed in; the desktop announces its new address as soon as its network changes.
* **Zoom and text** (Settings → Appearance): 80–150% zoom (desktop window, also Ctrl +/−/0; phone text) and
  Regular / Bold / Extra bold text, bold by default.
* **Admins**: compact top-bar shortcuts (Messages, Users, Account requests, Admin panel, Settings) with live counts;
  message or alert a patient straight from their analysis; Automations only for staff.
* **Phone camera**: the live camera screen fits one phone screen with a large Capture button.
* The Android app is signed with a new key in this version: uninstall the old app once, then install this one.

## What's new in v6.6

* **Phones on the same Wi-Fi connect by themselves**, no QR code or address: "Go live for phones" now also switches on
  the Wi-Fi connection, and the computer announces its Wi-Fi address next to its internet address. The app tries the
  Wi-Fi address first, so it works even where the mobile network blocks the free internet addresses (trycloudflare),
  and it scans many more home-router address ranges. After signing in, the super admin approves the phone once.
* A typed internet address that the phone's network blocks is explained, and the app then looks for the clinic by itself.
* **My profile** is its own page (picture, name, account type, your data, shortcuts); **Settings** is separate
  (security and devices, notifications and sounds, appearance, phone, about).
* **Account requests**: recent decisions are listed, the admin menu shows how many requests and phones are waiting, and
  the person's app shows the new role straight away.
* The phone's top bar shows the real-time time and date next to the live dot.
* **AI models page** (Admin → AI models): every model with its state and share of the result; switch DINOv2, the CLIP
  head, PanDerm or the spot finder off and on; add extra image-and-text models (SigLIP / CLIP family, e.g. MedSigLIP or a
  dermatology CLIP) by pasting their Hugging Face link, with progress, a token for gated models (used once, not saved)
  and a share of the result (0-50 %). Their second opinions show on every result.
* Fixed: the MedSigLIP download failed in the desktop app ("outgoing traffic has been disabled"); downloads now use
  direct requests that the app's offline setting does not block.

## What's new in v6.5

* **New phones need approval.** A phone that signs in for the first time shows "Waiting for your clinic" until an
  admin of the clinic or a super admin approves it in Admin → **Phones & connections** (live notification with a tone).
  A phone approved once stays approved; admins are never held; the browser and the desktop app are not affected.
  At the clinic, the waiting phone shows a 6-digit pairing code that the admin types there to approve exactly that
  phone (like a Bluetooth pairing code). The same page lists connected phones (disconnect), the "Approve new phones"
  rule and "Go live for phones".
* **Typing the internet address** without https:// works (e.g. xyz.trycloudflare.com); an old free address gets a clear
  message (it changes each time SkinFair restarts on the computer: use "Find my clinic automatically").
* **When the clinic computer is off**, the phone still works: it signs in from its saved account, shows saved results,
  gives an on-device AI result for a new photo straight away and runs the full analysis by itself when the computer is
  back. (Using the phone with the computer permanently off needs SkinFair on an always-on server: see docs/DEPLOY_WORLDWIDE.md.)
* **Messages**: a super admin can edit or delete any message (marked "edited", recorded in the audit log); everyone can
  edit or delete their own within 15 minutes.
* **Account menu**: Clinic poster, About, Check for updates and Presentation mode are grouped under one "More" option.

## What's new in v6.4

* **Phones connect without a QR code.** On the clinic computer, choose **Go live for phones** (asked once, or Settings →
  Phone). Patients then just install the app: it finds the clinic by itself (the address the computer announces, or a
  scan of the Wi-Fi), and they create an account or continue with Google. "Scan / change" on the sign-in page is there
  for a different clinic or when the automatic search cannot reach it.
* **Continue with Google** on the computer and in the phone app (Android's own account picker; the server checks the
  token with Google). Set it up in Admin → Sign in with Google; the page shows the redirect address, the app's package
  name and signing fingerprint for Google Cloud.
* **Patients by default.** Everyone who signs up (or uses Google) gets a patient account. Choosing Clinician or
  Researcher sends a request that only a super admin sees, in Admin → Account requests, with a live notification and
  e-mail; the person is told the decision. Patients can also ask later in Settings.
* **MedSigLIP-448 (Google)** as a second opinion on every result: in Admin → AI models, paste a Hugging Face read token
  (after accepting Google's terms on the model page); the server downloads the model once and never saves the token.
  Its share of the final result is 0 % (second opinion only) unless you raise it, up to 50 %.
* **Alerts and messages are truly live on the phone**: the live connection reconnects by itself when it goes quiet,
  catches up on anything sent meanwhile, and alerts are also checked every 30 seconds while the app is open.
* **Features per role** now covers messages, sending alerts, appointments, spot finder, MedSigLIP, PDF reports, sharing,
  lesion tracking, library, weather, 3D body map, phone camera, poster and analytics; switched-off features disappear
  from the menus and the server refuses them.
* Opening screen with the AI engine starting (models coming online one by one), a back button on every inner page, the
  Android back button (closes dialogs, goes back, minimises at home), live-camera zoom (optical or digital, pinch,
  1×/2×/3×), and full-screen Messages on phones.

## What's new in v6.3

* **Phone app stays connected and signed in.** It opens at once with your account, even when the clinic computer is
  off or has a new address, and reconnects by itself: it remembers every address of the server (Wi-Fi, internet),
  checks the server's identity, and reads the new internet address the computer announces after a restart. A small
  "Reconnecting…" bar shows meanwhile. No new sign-in, no new QR code. Sign-ins on the phone last 90 days from the
  last use, and a refresh whose answer was lost on a weak network can be retried safely. On the computer, closing the
  window keeps SkinFair running in the tray so phones stay connected (quit from the tray menu).
* **Messages.** Every user has a private conversation with the care team. Clinicians and admins see all conversations
  of their clinic, start new ones, share a patient's analysis and send a **diagnosis card** (condition, urgency,
  advice). Photos are re-saved without location data. Typing indicator, unread badges, withdraw within 15 minutes.
* **Alerts with tones.** The care team can alert a patient or a clinician (notice, important, urgent), for example
  about a rare case. The alert opens full screen on their computer and phone with its own tone; urgent alerts ring
  until confirmed and are also e-mailed. The sender sees when it was confirmed.
* **Live notifications on computer and phone**: a notification centre under the bell (messages, diagnoses, reviews,
  check-ups, analyses) plus system notifications. Sounds can be switched off in Settings → Notifications.
* **Spot finder** on every result: boxes around each lesion found in the photo, from the RF-DETR-Base skin-lesion
  detector by Kenan Tabak / EVREN benchmark ([model](https://huggingface.co/Kauhsik/rfdetr-base-skin-lesion-detection-tr),
  CC BY 4.0). Run `python scripts/get_spot_model.py` once in a source checkout; the desktop app includes it.
* **Dashboard**: Overview (full-height 3D body, today, activity, weather, latest analyses) and AI & data tabs.
* **Precise phone location**: Android's own location service, refined to about 20 m; never the computer's address.
* **Clinic poster**: all options in one panel (name, headline, QR link, colour) with a live preview; saved as an A4 PDF.
* **The look you choose is kept**: the desktop app reopens in the light/dark mode, colour and style you left it in.
* Solid pop-up panels, a row menu that stays in place, and an analysis panel with the Analyse button always visible.

## What's new in v6.2

* **Dashboard in four tabs that each fit one screen** (Today, Body map, Activity, AI & data): no long scrolling page.
* **How the AI was trained**, step by step on the AI & data tab: 2M+ dermatology images (PanDerm's pre-training by its
  authors) → 8,661 SkinFair training images (7,009 real HAM10000 + 1,652 synthetic) → 1,503 tuning photos → 1,503 test
  photos never seen in training.
* **PanDerm ships inside the desktop app** (the authors' original weights, unchanged, with credit; non-commercial
  licence), so no separate download is needed.
* **3D view without flicker:** it starts directly in the chosen view and fades your figure in; the anatomy model is only
  downloaded when one of its layers is opened.
* **Dark mode:** brighter secondary text and deeper weather colours for comfortable reading.
* **Phone from anywhere:** when Cloudflare's free address service is rate-limited (HTTP 429) the app now says so and
  retries by itself after a pause, instead of blaming the network.

## What's new in v6.1

* **Liquid Glass design (new default):** floating translucent glass panels with light catching their edges, over a
  soft colourful background in your colour theme, in light and dark mode. Built to stay smooth: the background is a
  still layer that only drifts, so panels need no live blur; real blur is used only for dialogs and menus on
  computers, and phones get a slightly more solid glass. The original look is kept as **Classic** (Settings →
  Appearance → Style).
* **Live weather** on the home screen, the dashboard and Find Care: temperature, feels-like, humidity, wind, UV now and
  peak, air quality (US AQI, PM2.5), the next 12 hours and 3 days, sunrise and sunset, and **skin advice for the
  weather** (sun, heat rash, dry air, cold, humidity, pollution). Refreshes every 10 minutes. Free services, no key:
  Open-Meteo, with MET Norway as an automatic backup.
* **Your face on the 3D body:** the profile picture is projected onto the face of the 3D model.
* **Faster location:** the last known place shows instantly, a rough fix arrives in about a second and precise GPS
  follows; location and map services are asked in parallel and nearby searches are reused when you move a little or
  shrink the radius.
* **Smoother desktop and phone apps:** GPU acceleration on Linux (with an automatic safe mode if the graphics driver
  crashes), the 3D body is drawn only while visible and lowers its resolution on slow devices instead of stuttering,
  time-based motion, no blur effects on phones and over the live camera, pages preloaded in the background.
* **PanDerm in the AI ensemble:** PanDerm (Yan et al., *Nature Medicine* 2025), a dermatology foundation model trained
  on 2 million skin images, adds its opinion to every analysis (weight 0.35, via a classifier head trained on its
  features: `ml/train_panderm_head.py`). HAM10000 balanced accuracy: validation 77.1% → **79.9%**, test 73.4% →
  **77.2%** (overall test accuracy 85.5% → 86.5%). About 0.1 s extra per analysis on a CPU.
  **Licence: CC BY-NC-ND 4.0, non-commercial use only.** The weights are therefore not shipped: Admin panel → Local
  AI → *PanDerm* downloads the original 343 MB file from the authors once (until then the app analyses exactly as
  before). Do not switch it on in a paid product without the authors' permission.

## What's new in v6.0

**Security**
* **Sign-in from a new country alert:** e-mail, phone notification and pop-up, with a **This wasn't me** button that signs the account out everywhere and sends a password-reset e-mail.
* **Data retention policy:** Admin panel → Backups: delete patient photos and/or chat messages older than 6 months to 10 years, automatically every night, always after a safety backup. Results, reviews and history are kept.
* **Several clinics on one server:** each clinic's admins and doctors see only their own patients, cases, doctors and accounts; the super admin manages clinics and moves accounts (Admin panel → Clinics). A single-clinic install is unchanged.

**Everyday use**
* **Staff dashboard "today" strip:** new analyses, reviews waiting (with high-risk count), check-ups today, unread messages, plus the UV index.
* **Live clock:** date and time in the top bar update every second. **Settings → Appearance → Date & time** sets 12/24-hour, time zone and seconds for the whole app.
* **Analytics page:** analyses per day by risk, risk mix, busiest hours and days, findings, review agreement and median review time, check-ups, AI self-test, CSV export.
* **Offline history:** past results stay readable without a connection, with an "offline" bar. Photos taken offline are analysed automatically when you are back online.

**Phone app**
* **Share to SkinFair:** Share → SkinFair from the gallery or WhatsApp opens New analysis with that photo.
* **Home-screen shortcuts:** long-press the app icon for **Check a spot** (opens the live camera) and **My history**.

**Platform**
* **FHIR R4 export** of any analysis (Patient, Media, Observation, DiagnosticReport, SNOMED CT codes) for hospital systems: the **FHIR export** button on the report.
* **Nightly AI self-test:** analyses 14 reference photos with known diagnoses and e-mails the super admin if the AI breaks.
* **One-click Google Drive backup:** encrypted daily backups into your own Drive (only the files SkinFair creates are visible to it; the newest 10 are kept).
* **Windows installer** built on GitHub (Actions → Release), and a **free public demo** on Hugging Face Spaces in one command ([guide](docs/DEPLOY_WORLDWIDE.md)).

**Showcase**
* **Landing page** at `/about`, a **printable clinic poster** with a QR code (account menu → Clinic poster), and **presentation mode** (account menu → Presentation mode), an automatic guided tour of the main screens.
* **Technical report** for submission or viva: [docs/report/SkinFair-AI-Technical-Report.pdf](docs/report/SkinFair-AI-Technical-Report.pdf).

## What's new in v5.3

* **Phone camera on the computer is smooth**: the phone's picture now arrives as a continuous video stream at about 13 frames per second (it was about 1). Frames are encoded much faster, and the phone never queues pictures on a slow connection.
* **Smoother webcam**: the app asks for 30 frames per second and switches a slow webcam to 640×480. The live AI runs only as often as your computer can comfortably manage, so the video never stutters.
* **Live camera inside New Analysis**: a **Photo | Live camera** switch. The separate menu item is gone; old links still work.
* **3D map**: Find Care uses vector maps (OpenFreeMap, free, no key) with **3D buildings**, tilt, rotate and a 2D/3D button. It also works where the old map tiles were refused.
* **Phone from anywhere keeps working after restarts**: the free tunnel address changes when the desktop app restarts. The desktop now posts its current address to a private channel (from the QR code), and the phone app finds it and switches by itself, staying signed in.
* **More realistic 3D body**: studio lighting with soft reflections, skin with pores and colour variation, and soft shadows.
* **See the spot on the body**: every analysis shows a 3D body that turns and zooms to where the spot is, next to the finding.
* **ABCDE check**: Asymmetry, Border, Colour, Diameter and Evolution are measured on the photo, with the lesion outline drawn on it. This is guidance, not a diagnosis.
* **UV index today**: on the home screen and in Find Care, with sun-protection advice for your location (Open-Meteo, free).

## What's new in v5.2

* **Colour themes**: Settings → Appearance → Colour (green, blue, violet, teal, rose, orange), in light and dark mode, on every device.
* **Camera that just works**: if the preferred settings fail, it falls back to any camera, gives clear messages (permission, busy, no camera found), and has a **camera picker** on computers with more than one camera. Phone photos are shrunk to 2048 px and straightened before upload, so analysis is fast even on mobile data.
* **Live GPS for the desktop from your phone**: Find Care → **Use my phone's GPS**. The phone asks *Share your location with your computer?* and shares it live for 30 minutes. It is held in memory only and you can stop it with one tap.
* **Phone as a camera, more robust**: the phone notices a waiting request within seconds, even if the live event was missed. The desktop tells you when no phone with your account is open.
* **Fairness across skin tones**: each analysis has a Fitzpatrick skin type (I–VI), estimated from the healthy skin in the photo or entered by you. *Doctor Review → Performance* shows how often doctors agreed with the AI for each skin type and warns when one type does worse.
* **Video check-ups**: booking a video appointment creates a private video-call link with a **Join video call** button.
* **Phone app**: a **Check-ups** tab with a badge for unread messages (patients).
* **Download my data**: Settings → Security gives a zip of everything the app holds about you.
* **Showcase data**: Admin panel → Backups → **Load showcase data** fills the app with marked sample patients (DEMO-…). It includes months of photos with change alerts, doctor reviews, a booked video check-up and a conversation. All of it is analysed by the real AI, and one click removes it again.
* **More accurate AI (+1.5 points balanced accuracy)**: a third model was added to the ensemble: a classifier on the CLIP image features the app already computes for every photo, so it costs almost nothing extra. Chosen on the validation split (75.8 → 77.1 %); the test split was scored once (71.9 → 73.4 % balanced accuracy, accuracy unchanged at 85.5 %). Details: `results/clip_head.json`, `ml/train_clip_head.py`.
* **Signed Android app (release key)**: updates install over the previous version. The key is kept outside the code.

## What's new in v5.1

* **Phone as a live camera for the computer**: *Phone Camera* on the desktop shows a QR code; the phone streams a live picture, you press capture on either device, and the result appears on the computer.
* **Appointments**: on any result, *Ask for a check-up* (in person, video or phone). Doctors see requests in *Appointments*, then book, move, decline or finish them. Both sides get live pop-ups, phone notifications and e-mails, a calendar file, and a reminder the day before.
* **Secure chat on a case**, with photos: only the patient and the doctors on the case can read it. Photos are re-saved without location data and kept behind sign-in, and notifications never include the message.
* **Referral letter** to a dermatologist: findings, photos with the doctor's marks, how the spot changed over time, and urgency; print it or save it as a one-page PDF.
* **Tap the body** to say where the spot is (front or back); the list is still there.
* **Desktop auto-update** from the GitHub releases page (Help → Check for updates). A custom update server still works.
* **Security and speed**: 0 known vulnerable packages (`python-jose` replaced by PyJWT, React Router 7.18), an audit step in CI, and a [security checklist](docs/SECURITY.md). The server answers in about 3 s instead of 10 s; the AI models finish loading in the background. The most-used pages load in the background before you open them.
* **A more accurate model, trained by you on a free GPU**: `ml/notebooks/train_isic_colab.ipynb` trains on ISIC 2019 (≈25,000 images) with the HAM10000 test lesions excluded; `ml/integrate_isic_model.py` adds it only if it beats the current model on the validation split (see [docs/DEPLOY_WORLDWIDE.md](docs/DEPLOY_WORLDWIDE.md)).

## What's new in v5.0

| Area | What you get |
|---|---|
| **Lesion change tracking** | Every new photo of a patient's body site is compared with the previous one: measured size, colour (CIEDE2000), border irregularity, asymmetry and colours, with outlines drawn on both photos. A change triggers an alert (pop-up, e-mail, push). |
| **Guided photos** | Every photo is checked before the analysis (light, sharpness, glare, spot size and position) with a *Retake* prompt; the live camera coaches in one line ("Move closer", "Perfect, hold still"), can speak, vibrates and captures by itself on phones. |
| **Clear results** | A traffic light (green / amber / red) with one plain sentence first, your photo next to real examples, technical details folded for patients. |
| **Doctor workflow** | Assign cases to a doctor (notified; visible to them), draw on the photo (circle, arrow, pen, text), verified reports with a tamper-evident code + QR and a public verify page. |
| **Patients** | A *patient* account type with a simple home (Check my skin · My history · Find a doctor), a shorter menu and a three-screen intro. |
| **Monitoring** | Admin panel → Monitoring: health checks (database, model, disk, e-mail, backups, jobs, errors, tunnel), request/error/speed charts, and an e-mail to the super admins when something fails. |
| **Backups** | Daily encrypted backups are also copied to a folder you choose (e.g. a Google Drive sync folder), with one-click restore. |
| **Phone updates** | The phone app shows *Update available* when the desktop app carries a newer APK. |
| **Push notifications** | Firebase Cloud Messaging (optional set-up in Admin panel → Push notifications): review ready, case assigned, spot changed, follow-up reminders. |
| **Always-on server** | `deploy/install-server.sh`: one command on any Ubuntu server for a permanent HTTPS address. |

## What's new in v4.2: use it from anywhere, build it on GitHub

- **Phone from anywhere (mobile data):** *Settings → Desktop → Let my phone connect from anywhere* opens an encrypted Cloudflare Tunnel from the desktop app (uses `cloudflared`; Arch: `sudo pacman -S cloudflared`). The QR code then carries a public `https://` address; an optional tunnel token gives a permanent address. The server sees each visitor's real address (rate limits, lockouts, audit log), and the first account can never be created through the internet. See **[docs/DEPLOY_WORLDWIDE.md](docs/DEPLOY_WORLDWIDE.md)**, which also covers running it on a cloud server.
- **Everything builds on GitHub:** publishing a release builds the Android APK (signed with your key from repository secrets), the Linux/Windows/macOS desktop apps with the APK inside, and a server container image on GitHub Container Registry.
- **Model accuracy:** two post-hoc improvements (per-class decision bias, retrained DINOv2 head with weight averaging / mixup / stronger class weights) were evaluated with validation-only selection and **not deployed** because they did not improve the validation split; results are in `results/decision_tuning.json` and `results/dino_head_improvement.json`. The deployed model is unchanged (test: 86 % accuracy, 72 % balanced accuracy, AUC 0.97).

## What's new in v4.1: the phone app

- **A real phone layout** (Android app and phone browsers): bottom tab bar (Home · Analyse · Camera · Patients · More), page title with a live indicator, room for the notch and gesture bar, larger touch targets, patient cards instead of a wide table, and no sideways scrolling on any page.
- **QR code installs the app:** on the computer, *Settings → Desktop → Let phones on my Wi-Fi connect* shows a QR code. Scanned with the phone's normal camera it opens a page served by the computer with **Download the Android app** (the APK is bundled with the desktop app). Scanned inside the app, the same code connects it.
- **Live updates:** every signed-in device (phone and computer) gets changes the moment they happen, over one long-lived connection (`GET /api/events`, Server-Sent Events): new analyses, doctor reviews, new accounts and deleted records refresh the dashboard, patient list and review queue, with a pop-up and a phone notification. It reconnects by itself after Wi-Fi drops or when the app comes back to the foreground. (Notifications arrive while the app is open; there is no cloud push service.)

## Fixes in v4.0.1 – 4.0.2

- **E-mail on Arch / Fedora:** the desktop app now finds the system's trusted certificates (it failed with "TLS handshake failed" before).
- **No links in e-mails from the desktop app:** sign-up works straight away (a "your account was created" e-mail is sent), every sign-in sends a short "signed in successfully" e-mail (can be switched off in Settings → Security), and a forgotten password is reset with a **6-digit code** typed into the app.
- **Send test** on the Mail page uses the Google connection when Gmail is connected.
- **Delete all patient records** (Admin panel → Backups): removes every analysis but keeps accounts and settings; a safety backup is made first.
- **More realistic 3D body:** one smooth anatomical surface (built by `ml/build_body_model.py`), with *Anatomy*, *Skin*, *Muscles* and *X-ray* views and zoom to a marked body area.

## What's new in v4.0 (final release)

| Area | What you get |
|---|---|
| **Fresh start, no demo account** | The first start asks you to create the owner account (super admin) in the app. *Admin panel → Backups → Start fresh* wipes all users and data (a safety backup is made first). |
| **Sign-in** | Split screen with a live 3D anatomy stage, a light / dark switch, large fields, "remember my e-mail" and password-manager friendly fields. |
| **3D body on the dashboard** | An anatomical figure (see-through skin over muscles, ribs and nerves) with a glowing marker where lesions were analysed, coloured by the highest risk; drag to turn, Front / Back, click a marker for details. |
| **Simpler analysis** | Three ways to add a picture: *Upload*, *Take photo* (phones) and *Live camera*. Patient details are folded away; large phone photos are shrunk automatically. |
| **Better live camera** | Blurry or badly lit frames are ignored, a "steady" meter shows when the result is stable, optional auto-capture, torch and zoom on phones, and the capture keeps the sharpest of six frames for the full analysis. |
| **Connect with Google (mail)** | Send e-mail from a Gmail account without an app password (OAuth, XOAUTH2), with a green / red delivery status and the last result. |
| **Admin panel** | Sign-in charts, new users per week, CSV export of all sign-in activity, e-mail alerts for new accounts and lockouts. |
| **Pictures for every condition** | 182 credited pictures for all 31 library conditions (HAM10000, Fitzpatrick17k, Google SCIN, Wikimedia Commons). |
| **Find Care** | Live location, or *Set on map* to click where you are. |
| **Android app** | Connect to the desktop app over Wi-Fi with a QR code (or type the address); camera, GPS, notifications, fingerprint unlock, share sheet, and an offline quick check that runs on the phone. |
| **Layout** | Fixed sidebar and top bar with the content scrolling inside; dark mode is dark everywhere and is remembered. |

## What's new in v3.2

| Area | What you get |
|---|---|
| **E-mail that just works** | The security mode follows the port (587 = STARTTLS, 465 = SSL) and the From address follows the Gmail account automatically; saving the Mail settings signs in to the server and says exactly what is wrong; the Mail page shows the last delivery result. |
| **Admin e-mail alerts** | New accounts, lockouts and deleted accounts are e-mailed to the super admins (or chosen addresses); optionally every sign-in, sign-out and failed sign-in. *Admin panel → Alerts*. |
| **Separate admin panel** | `/admin` is its own area with a sidebar: sign-in activity (who signed in and out, when, device, IP, who is online now, last sign-in / sign-out per user), users, analyses, mail, alerts, e-mail log, security, audit log, policies, features, rate limits, backups, local AI and logs. |
| **Disease pictures** | Every condition page shows real pictures (140 built in: HAM10000 dermoscopy and Fitzpatrick17k clinical photos across skin types I–VI, credited) and can fetch more from Wikimedia Commons; the library has a "type a disease name, see pictures" search. |
| **Profile pictures** | Upload in Settings → Profile; shown in the menu, top bar, admin panel and user lists. |
| **Find Care location** | Uses GPS / Wi-Fi location where available, otherwise an approximate location from the internet connection (always in the desktop app), refreshed in live mode. |
| **Look and fixes** | Larger, bolder type (SF Pro on Apple devices, Inter elsewhere); the report's Back button no longer closes the desktop app. |

## What's new in v3.1

| Area | What you get |
|---|---|
| **Real e-mail** | *Admin console → Mail*: SMTP settings with Gmail / Brevo / Resend presets, a **Send test** button with plain-language errors (wrong app password, blocked port, …), password stored encrypted. Every e-mail is logged (*E-mail log*) and failed ones are retried after 5, 15, 60 and 180 minutes. The desktop app asks new users to verify their e-mail only once mail is set up. |
| **Sign-in codes by e-mail** | 6-digit codes, valid 10 minutes, single use, stored hashed, 5 attempts, new code at most once a minute. Users choose authenticator app or e-mail; *Policies* can require two-step verification for nobody, admins or everyone; **Trust this device for 30 days** (revocable in Settings). |
| **Super admin and admin console** (`/admin`) | Users (add / invite, edit, disable, delete with typed confirmation, reset link or temporary password, sign out everywhere, reset 2FA, change role, **read-only view-as**), all patients and analyses with search and CSV, system status and ONNX on/off, background jobs, disk usage, log viewer, encrypted backups (create / download / restore), security overview (failed sign-ins, locked accounts, all sessions), password policy, allowed sign-up domains, idle timeout, breached-password check, feature switches per role, rate-limit dashboard. Every action is audited; regular admins cannot see or change super admins. |
| **Desktop and full screen** | F11 or the top-bar button (web and desktop). Desktop: remembers window size and position, tray icon, notifications when an analysis or batch finishes in the background, automatic updates (electron-updater, set the update server in *Settings → Desktop*), **clinic / kiosk mode** (full screen without menu, PIN to leave, optional start with the computer, PIN lock when idle). Version and model details in *Settings → About*. |
| **Local AI (Ollama, optional)** | Assistant answers and clinician / patient summaries from a model on your own computer, through the same safety checks as before. Optional vision second opinion, **evaluated on held-out test images and switched off automatically when it is worse than the classifier**. Arch Linux steps: [docs/OLLAMA.md](docs/OLLAMA.md). |
| **Doctor review** | Confirm or correct each result (and say how: clinical, dermoscopy, biopsy). A *Performance* dashboard shows agreement, balanced accuracy, high-risk sensitivity, per-class recall / precision and a confusion matrix for your own patients. |
| **Secure share links** | Read-only report link that expires, can be revoked, optionally needs a password and optionally includes patient details; views are counted and audited. |
| **Passkeys, policies, Hindi** | Password-less sign-in with passkeys / security keys (WebAuthn), idle session timeout, new passwords checked against known breaches (k-anonymity, only 5 hash characters leave the server), English and **हिन्दी** interface. |

## What's new in v3

| Upgrade | Result (held-out test data) |
|---|---|
| **Faster inference (ONNX Runtime)** | Classifier ensemble **97 ms** per image instead of 193 ms (**2× faster**): EfficientNet fp32 ONNX (24 ms vs 67 ms) + DINOv2 int8 ONNX (73 ms vs 126 ms). Accuracy unchanged within 0.3 pt: 86.0% / balanced 72.8% / macro-F1 0.758 (PyTorch 86.0% / 72.6% / 0.761). CLIP stays on PyTorch because int8 changed its embeddings (min cosine 0.971). PyTorch is the automatic fallback. |
| **"Not sure" answers** | Abstains on **12%** of test images; accuracy on the answered 88% is **90.8%** (vs 85.9% on all), the abstained ones are only 51% accurate. Catches **42%** of wrong answers (error-detection AUROC 0.858). Melanomas detected *or* flagged: **74%** (vs 58% recall alone). Blurred, blank, noisy, clinical-photo and object images: **100%** flagged as unfamiliar. |
| **2FA + audit log** | Authenticator-app sign-in (RFC 6238, verified against the RFC test vector), 10 single-use recovery codes, encrypted secrets, replay protection, lockout on wrong codes, admin reset; append-only audit log of sign-ins, security changes, admin actions and every view / change / delete / export of patient data, with filters and CSV export. |
| **Skin-tone fairness** | Clinical photos (Fitzpatrick17k, 1,237 images, types I–VI): malignancy AUROC of the existing skin-condition model **0.77** (worst type I 0.72, gap 0.17) → new malignancy check **0.90** (worst type 0.84, gap 0.15, 5-fold out-of-fold). The image gate does not reject darker skin (≤ 1.7% "not skin" for every type) but sends 24% of type-I close-ups to the dermoscopic model. Dermoscopic (HAM10000, skin tone from ITA): 85% of training images are "very light" and only 5 are "dark", so performance on darker skin cannot be established from this data. |

![Skin tone & reliability](docs/screenshots/v3_chart.jpg)

| "Not sure" result | Two-factor set-up | Audit log |
|---|---|---|
| ![Not sure](docs/screenshots/v3_uncertain.jpg) | ![2FA](docs/screenshots/v3_twofa.jpg) | ![Audit](docs/screenshots/v3_audit.jpg) |

**How it works**
- *ONNX:* `ml/export_onnx.py` exports the networks, makes int8 versions and keeps a variant only if test balanced accuracy and macro-F1 stay within 0.5 points; the choice and the measured numbers are in `models/onnx/onnx_config.json` (`USE_ONNX=0` forces PyTorch). Grad-CAM, SHAP and the diffusion generator use PyTorch.
- *"Not sure":* `ml/calibrate_uncertainty.py` fits all thresholds on the validation split: calibrated confidence (answer ~90%), EfficientNet/DINOv2 disagreement, Mahalanobis distance of the CLIP embedding to the training classes (99th percentile), plus blur / exposure / contrast checks at run time (`ml/uncertainty.py`). The result is stored with each analysis and shown on the result, report and live camera.
- *2FA:* Settings → Security → Turn on two-factor authentication (password, scan the QR code, enter a code, save the recovery codes). Sign-in then asks for a code; Google sign-in too. Admins can reset it under Users. API clients send `"otp"` with `POST /api/auth/token`.
- *Audit log:* admin page **Audit Log** (`GET /api/admin/audit`, `/api/admin/audit/export`); every user sees their own sign-in history under Settings → Security.
- *Skin tone:* `ml/skin_tone_fairness.py` downloads nothing itself: put `meta.parquet` (spycoder/fitzpatrick) and the image parquets (ZYXue/Fitzpatrick_17k) in `data/fitz/`. Images are joined to the original Fitzpatrick17k labels by MD5. Results are on **Fairness Metrics → Skin tone & reliability**.

**Limitations (honest):** Fitzpatrick17k types I and VI have only ~60 photos each, so per-type numbers have wide uncertainty; the malignancy check is validated within Fitzpatrick17k only; HAM10000 has almost no darker-skin dermoscopy, so the lesion model's fairness across skin tones remains unmeasured. Collecting diverse dermoscopic data (e.g. DDI, PAD-UFES-20) is the next step.

---

## 1. Results of the trained models

All numbers below come from the **held-out test set** of 1,503 images. The split is grouped by `lesion_id`, so no lesion appears in both train and test. The models were trained on a 4-core CPU with no GPU.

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
