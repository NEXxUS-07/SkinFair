# Changelog

## 10.3.0

- **Smaller UV card on Home, fixed in place.** One line with the UV level, temperature and humidity, plus the most important tip. Tap it to see all tips. Same in the phone app and the Linux app. The Home screen no longer slides up under the top bar.
- **"Turn on location?" in one tap.** If the phone's location (GPS) is off when you tap "Use my live location" (Find care) or the UV card, Android's own popup appears, the same one Google Maps uses. Tap OK and SkinFair carries on. Without Google Play services it opens the Location settings page instead. Background checks never pop it up twice in a row.
- **Share a result on WhatsApp.** Results → "Share result" makes a clean picture of the result on the phone: photo, answer, match %, risk, date, and a reminder that it is AI screening, not a diagnosis. It opens the share sheet (WhatsApp, Telegram, e-mail…). Nothing is uploaded. The risk shown follows the same safety rules as the Results screen: a high-risk "also possible", the malignancy check or a "not sure" answer can only raise it, never lower it.
- **Home screen widget (Android).** Shows today's UV, your next check-up (appointment or photo re-check) and a "Check a spot" button that opens New analysis, even when the app was closed. The app lock still applies. It never shows a diagnosis or names. UV appears only if it is from today. Long-press the home screen → Widgets → SkinFair.
- **Review queue 2.0 for doctors.** At the top: how many high-risk and "AI not sure" cases are waiting, and the oldest wait. Each case shows how long it has waited (red after 2 days). One-tap replies, "Looks fine", "Book a visit" and "Urgent", file the review and alert the patient at once, with Undo. Riskiest cases stay first.
- **One-click Shut down on the dashboard (admins).** A red power button next to your name closes SkinFair on every phone and computer for everyone except admins, with 3 seconds to undo. Press it again to open the app. Your saved maintenance message is kept. All the options are still under Admin → Shut down / maintenance.
- **Razorpay set-up guide and Payments in the admin panel.** Admin → Payments (Razorpay): an 8-step guide with links (account, KYC, Payment Links, API keys, paste and save, test, try a test payment, go live) that ticks steps off as they are done. "Test the keys" asks Razorpay or Stripe whether the saved keys work, without charging anything, and says whether they are test or live keys.
- **Better "not sure" answers.** New rule: when melanoma is not the answer but still has a 12% or higher chance, the app says "not sure, see a doctor" instead of giving a calm answer. Chosen on 1,503 validation photos run through the live model, then checked once on the 1,503 test photos. On test it now catches 57% of the AI's mistakes (was 52%) and silently misses 14 melanomas (was 23). The trade-off is that 82% of photos get a direct answer (was 86%), and those answers are slightly more accurate (92.5%).
- **AI model check.** The blend of the two AIs, its temperature and the melanoma threshold were searched again on validation photos. Nothing beat the current settings, so the current model stays (test: 88.0% accuracy, 78.6% balanced accuracy). A full retrain needs a GPU, which was not available for this release.

## 10.2.0

- **Proper in-app update for the phone app.** "Update now" opens an update page: version, what's new, size, one download inside the app with a progress ring, speed and time left, then Android's installer. The file is checked against the server's SHA-256 and SkinFair's signing key before installing, kept as a single file in the app's own storage (no more SkinFair-AI (1).apk, (2).apk… in Downloads), resumes if the connection drops, and is replaced by the next update. Android asks once for "Allow from this source"; the page explains it and continues by itself.
- **Barcode product scan.** Product checker → "Scan the barcode": live camera reader (the phone's own reader, or ZXing on the Linux app), torch, read from a photo, or type the number. The product's ingredients fill in from Open Beauty Facts / Open Food Facts and the check runs straight away. Photographing or typing the ingredients still works.
- **UV & skin tips on Home.** Today's UV level, temperature and humidity where you are (rough location, about 10 km, never stored), with 2–4 skin tips. Shows the last answer when offline, and explains what to do when location is turned off.
- **Faster and lighter.** The offline download for the web app dropped from about 13.5 MB to 6.2 MB (iPhone-only splash pictures are no longer downloaded by everyone). Home appears in under 2 s even on a slow phone. Every main screen opens offline.
- **Security.** A sign-in now has a maximum age (browser 60 days, phone app 1 year) on top of the existing idle timeout and token rotation; every route has an overall rate cap and payments have their own limits; desktop dependency alert fixed (0 known issues in the phone/web and desktop packages); product pictures are allowed only from the two product databases.

## 10.1.0

- **Home: live app icons.** Check a spot, Face check, Product checker and 3D scan are app-style icons that show what they do: a scan line, a blinking face, a bubbling flask and a turning cube. They fit every phone width.
- **Recent in one line.** Recent pages scroll sideways in a single row, with a small ✕ to clear them.
- **3D scan live demo.** A how-to filmed on real skin (a raised mole photographed by phone, from the PAD-UFES-20 dataset, CC BY 4.0) with a coin beside it: the phone glides across, its screen shows what the camera sees, and it flashes at each photo. The steps (coin next to the spot, phone 10-15 cm above, move 1-3 cm and tap) sits beside the photo controls, and a progress bar shows how many photos are taken. Stacked on phones.
- **Faster intro, no Skip button**, in the phone app and the Linux app.
- **Phone from anywhere keeps working when ngrok hits its limit.** If ngrok reaches its free-plan limit or keeps failing, the Linux app switches to a free Cloudflare address (or localhost.run) automatically, and phones get the new address by themselves. ngrok is tried again on the next start.
- Server: product lookup by barcode (Open Beauty Facts / Open Food Facts) and today's UV and weather with skin tips (Open-Meteo), ready for the app screens in the next update.

## 10.0.0

### Added
- **Face skin analysis.** A selfie gives scores for acne, pigmentation, fine lines, dark circles and redness, plus an overall skin score. It also gives a morning and evening routine and tips. The selfie is checked first (one face, facing the camera, enough light, no glare, sharp). Later selfies show what changed. Scores are measured against the person's own skin, so they work the same on every skin tone (checked on 838 FairFace photos).
- **Product ingredient checker.** Take a photo of a cream's ingredient list (read on the device's server, no cloud) or paste it. The app says whether it suits your skin type and conditions (acne, rosacea, eczema, dark marks, pregnancy), and warns about your saved allergies and common allergens. Ingredients it does not know are marked "not in our list", never "safe".
- **3D skin scan.** Take 3 to 8 photos while moving the phone around a spot to see a 3D height map you can turn. With a coin or the SkinFair sticker for scale, it measures height, width, length and volume, with a likely range. If the photos show too little skin texture to measure (very smooth or dark skin in dim light), it says so instead of guessing.
- **Instant second opinion.** Two different AIs (ConvNeXt and DINOv2) each give their answer, and the result shows whether they agree, partly agree or disagree. Saved with every analysis.
- **Payments and plans.** Paid consultations (a "Pay" button on booked appointments) and SkinFair plans (Plus monthly or yearly, Clinic). Payments go through Razorpay (UPI, cards, net banking) or Stripe, or a built-in test mode. The payment is confirmed with the gateway by the server, never trusted from the browser. Keys are stored encrypted. The super admin sets prices and keys in Plans & payments.
- **New results screen.** The answer comes first, then swipe cards: an animated heat map, the two AIs, what it means and next steps.
- **Search everything.** The search box (Ctrl/⌘ K, or the search button) finds analyses, skin photos, products, 3D scans and, for admins, people, as well as pages. It also shows recent items.
- **Home 2.0.** One tap to Check a spot, Face check, Product checker and 3D scan, plus your recent items.
- **Haptics and sound.** Light vibrations on taps, a double buzz when a result is ready and a strong one on errors (phone app), plus optional soft sounds. Switch them in Settings → Appearance → Touch and sound.
- **Admin panel: New features (10.0).** Shows what each new feature does, which roles can use it, counts for this week, and the latest face scans, product checks, 3D scans and payments with who made them. Features per role marks the new switches.

### Changed
- **Simpler menu:** Check (Home, New analysis, Results, Face, Products, 3D scan, Scalp & wounds) and Care (Patients, Tracking, Diary, Appointments, Messages, Find care, Plans).
- **Fits every phone.** The app reads the phone's real status bar, notch and gesture bar sizes, so nothing sits under them anymore (camera Flash/close buttons, menu, dashboard, dialogs).
- **120 Hz.** The Android app asks for the screen's highest refresh rate. Animations are time-based, so they run at the same speed on 60, 90 and 120 Hz screens.
- **Smooth long lists.** The conversation list draws only what is on screen, so it stays smooth with thousands of conversations.
- **Dark mode checked.** Every page was checked in light and dark mode, on phone and computer, with an automatic contrast test. Text that was too dim was fixed (Online badge, notification counts, step numbers, admin labels).
- The old start card and welcome slides are gone in both apps. Only the new opening animation remains.
- The PanDerm model (licensed for non-commercial use only) is switched off automatically while real payments are on.
- Clinic admins see only their own clinic's face scans, product checks and 3D scans; deleting an account also deletes these and their photos; the photo retention limit covers selfies and 3D photos.

## 9.13.1

### Changed
- The opening animation now plays every time the app opens, signed in or not. Before, it only showed on the sign-in screen.
- Linux desktop app: the start window plays the same animation (shapes, "Snap. Check. Care.", icon and name), then shows "Starting the AI engine" until the app is ready. The app window waits for the animation to finish.

## 9.13.0

### Fixed
- **Super admin sees every patient's analyses.** The Results page has a "All patients / Mine" switch (All patients by default for admins). The dashboard's Recent activity now includes patients' phone skin photos, with who took them.
- **Correct date and time everywhere.** The server sent times without a time zone, so the phone and desktop apps showed them shifted by the UTC offset (5 h 30 min in India). Times now carry their zone. Appointment e-mails and PDFs use local time instead of UTC.

### Added
- **Photo check before the result.** Blurry, too dark, or not skin: the app asks for a retake before analysing. "Not skin" uses the AI image-type check. A rash photo no longer needs one clear spot. A clinician can still choose "Analyze anyway".
- **Flash in the SkinFair camera:** on/off button (remembered), and a "Too dark: tap to turn on the flash" prompt.
- **Re-check reminders:** "Re-check this spot in 2 / 4 / 8 / 12 weeks" on every result. On the day, a notice in the app and by e-mail, and the phone shows its own notification at 10:00, even offline.
- **Appointment reminders on the phone:** the day before and 1 hour before, scheduled on the phone itself.
- **Doctor report (PDF):** a second page with the history of the spot, showing earlier photos and heat maps, results, reviews and a trend line of the high-risk chance.
- **New opening animation:** bold shapes pop in, "Snap. Check. Care." beats in, the shapes gather into the app icon, and the name rises (about 3 s, tap to skip, off with reduced motion). It plays once per app start in both apps.

## 9.12.0

### Changed
- New app icon "Midnight navy": navy fading to black, glossy finish and rim, logo mark about 2 px bigger. Used for Android (adaptive, monochrome, notification, splash), desktop (PNG/ICO/ICNS, splash), web and e-mails.
- New default colour theme "Navy", matching the icon across the whole app in light and dark mode. Phones on the old orange default switch once; Ember orange is still in Settings → Appearance.
- Intro and sign-in redesigned for the new logo, in both apps: navy hero card, floating glossy logo with halo, orbits and a light sweep, and a navy swipe button.
- E-mails use the navy header with the app logo, and blue buttons and accents.
- The video call button is gone from the dashboard, the menu, messages and the analysis actions. It is now only in Appointments.

### Added
- Animations: pages rise in with a stagger, cards and list rows slide in, progress bars grow, dashboard numbers count up, the active tab pops, and buttons respond when pressed. All of them are off when the system asks for reduced motion.
- Lighter updates: phone web updates download only the files that changed (`/api/app/web-manifest` with per-file SHA-256). Unchanged files come from the app itself. A full zip download is kept as a fallback.
- Linux: on first start of a new version the desktop app replaces the old menu icon and refreshes the menu itself.
- Faster start: a shorter splash, and the update check loads only when an update is pending.

### AI
- The malignancy check for phone and clinical photos is now also trained on PAD-UFES-20: 2,298 smartphone photos, biopsy-proven, from Pacheco et al. 2020, MIT licence. Results on photos the model never saw (out-of-fold):
  - Fitzpatrick17k: AUROC 0.920 (was 0.901), worst skin type 0.853 (was 0.843), gap between skin types 0.122 (was 0.147).
  - PAD-UFES-20 phone photos: 0.826 (was 0.676).
  - Per skin type I–VI: 0.853, 0.928, 0.906, 0.894, 0.971, 0.974.
- Limits:
  - PAD-UFES-20 is mostly light skin (73 photos of types IV–VI). Darker skin is still measured mainly on Fitzpatrick17k.
  - DDI was not used: it needs a Stanford data-use agreement.
  - The setting was picked from a small grid of out-of-fold scores, so these numbers can be slightly optimistic.
- The previous head is kept as `malignancy_head_v911.npz`. The Skin tone fairness page shows the new results.

## 9.11.0

### Added
- **Online / offline icon** in the top bar: green "Online" when the clinic server answers, red "Offline" when not, plus an amber "Offline analysis" button when the on-device models are installed.
- **Video call button**: "Video call now" for patients (calls their care team) and a green call button for staff on a patient's chat and on analyses. It opens the consult room straight away and e-mails the other person a link. New menu item "Video call".
- **Book a check-up**: the patient chooses a doctor, video or in person, and a free 30-minute slot (clinic hours 09:00-17:00, Monday-Saturday, Asia/Kolkata; change with `BOOKING_HOURS`, `BOOKING_DAYS`, `BOOKING_SLOT_MIN`, `CLINIC_TZ`). A slot that is taken is no longer offered.
- **Skin diary** (`/diary`, migration 0026): every day, itch and pain from 0 to 10, symptoms, treatments, a note and an optional mole from the mole map; a chart of the last 30 entries. Doctors of the same clinic can read it.
- **"Not sure: see a doctor" answer**: when the AI is unsure (and the result is not high risk), the headline says so and gives its best guess underneath.
- **"Why the AI says this"**: a short plain explanation under each result: the top two answers, the ABCD signs, what the heat map shows, why it is unsure, and notes for darker skin.
- **New app icon and look**: an ember-orange icon with the white loop and the SkinFair mark at the top left. It is used for the phone app (adaptive, round and themed icons, and the notification icon), the desktop app, the browser favicon, the start screens (black, with the icon and an ember glow), the welcome and sign-in screens and the logo inside the app (`scripts/make_icons_911.py` makes them all from one drawing).
- **Live photo helper**: "Take photo" opens a full-screen camera with three lights, for light, focus and distance. The button turns green when all three are good. Photos are taken at the camera's full resolution (a real still photo where the phone allows it). "Phone camera" opens the normal camera instead, and is offered if the live camera cannot start.
- **Over-the-air updates for the phone app**: from 9.11 on, the phone app gets new screens and fixes from your clinic server (the desktop app) without a new APK.
  - It only ever moves to a newer build, never to an older server's.
  - It downloads in the background and switches only when the app is next opened, never in the middle of a task.
  - If the new version does not start, the phone goes back to the previous one by itself and does not try that build again.
  - The SHA-256 check catches a broken download. It does not protect against a tampered server, because the check comes from the same server.
  - Each update is about 100 MB, because it includes the on-device AI models, so the first one takes a while on mobile data.
  - New native features (plugins, permissions) still need a new APK.
- **Review queue sorted by urgency**: cases with the highest chance of melanoma or BCC come first, then cases where the AI was not sure, with "Urgent" and "AI not sure" labels.
- **Admin chart "AI accuracy over time"**: by week, how often doctors agreed with the AI and how often it was not sure.
- **E-mails show the sender's profile photo**: small and round, with a short pop-in animation (none if the phone asks for reduced motion). It falls back to initials when there is no photo.

### Changed
- **AI uncertainty re-calibrated for the 9.10 model** (thresholds chosen on validation, then tested once on 1,503 HAM10000 photos). The AI answers 86.3% of photos and is **92.8% accurate on those** (balanced 85.7%). For the 13.7% it marks "not sure", accuracy is 57.8%, so these are the photos a doctor should check. It catches 48% of all errors. Overall accuracy is unchanged: 85.8% with the melanoma safety threshold, 88.0% without it.
- **Dashboard values** show the real model name (ConvNeXt-Tiny + DINOv2), "Accuracy when sure" and "Melanomas found". Metrics and fairness numbers were recomputed for the 9.10 model.
- **Skin tone fairness** (HAM10000 test): the accuracy gap between skin tone groups dropped from 0.159 to 0.142. There are only 11 photos of brown or dark skin, which is too few to judge.
- **Psoriasis, eczema, acne and fungal infection** were already part of the skin-photo check (24 conditions) and are unchanged.
- Tested a third model (EfficientNetV2) in the blend: it did not improve the test score (balanced 77.1% vs 76.7%, melanoma found 82.5% vs 83.7%), so it was not added.

### Fixed
- **Skin-photo analyses of other users** no longer appear on a phone after someone else signs in on it (the saved offline copy now belongs to one account). The Results page shows only your own analyses. Update the desktop app too, because a 9.9 server ignores this.
- **Booking an appointment for a patient** failed with a server error for clinicians. Fixed.

## 9.10.0

### Added
- **Mole map** (`/moles`, `routers/moles.py`, migration 0025): pin each mole on the 3D body (tap the body, or choose an area), link its analyses and see its photos and whether its risk went up or down. Clinicians and admins choose a patient to see that patient's body. Phones with 3 GB of memory or less show the flat body map, which has no pins; the list of pins still works.
- **Video consult inside the app** (`/consult/:id`): the private Jitsi room next to the case (photo, AI result, notes), with a timer and "Finish consult" for the doctor. The phone app asks for camera and microphone.
- **Message admin after an analysis**: staff can send their own result to the admins with one tap (quick messages included).
- **Offline sync for scalp and wound checks**: when the server cannot be reached they are queued on the phone and sent when it is back, like lesion analyses.
- **Online model store**: admins can add a web catalogue (`MODEL_STORE_URL`, off until published); the daily "Model store updates" job tells the super admins about newer model versions. Plugins can ask for a centre crop (`"resize": "crop"`). `ml/tools/build_store.py` packs a store for a GitHub release.
- **New main skin AI model**: ConvNeXt-Tiny + DINOv2 ViT-S/14 (fine-tuned on the SkinFair ISIC 2019 split, from the owner's Google Drive; SHA-256 checked), 50/50, centre crop, full precision ONNX. On the held-out HAM10000 test set (1,503 photos, scored once, settings chosen on validation): accuracy 88.0% (9.9: 85.8%), balanced accuracy 78.6% (71.7%). With the melanoma safety threshold 0.23: accuracy 85.8% (9.9: 84.0%), balanced 78.8% (73.2%), melanoma recall 81.9% (82.5%). The 92% target was not reached. The CLIP head is switched off (it lowered the validation score). Undo: copy `models/ensemble_v99.json` and `models/onnx/onnx_config_v99.json` back.
- **Kaggle GPU training** (`ml/kaggle/train_kaggle.py`): full fine-tuning with mixup, EMA and 8-view TTA, ONNX export, and teacher-student distillation for a faster phone model. Not run yet: the Kaggle account gave no GPU.

### Fixed
- **AI engine crash on first start**: the desktop app now restarts the analysis engine by itself (up to 3 times in 3 minutes) and reloads the window, instead of asking you to restart the app; a failed model load is also retried by itself after 15 s.

### Changed
- **System alert e-mail**: a clear alert with a status table, what to do and server details; no alert while the AI model is still loading after a restart.
- **Message e-mails show the message**: when a doctor or admin writes (chat or case chat), the e-mail quotes the text (or the diagnosis), so it can be read without opening the app.
- **Compact e-mails**: every e-mail has a slim header, a bold title, one "Sent by" line, a one-line patient strip and one button; no large ID cards or images, so it is quick to recognise on a phone.
- **Results page shows only your own analyses**; admins see everyone's in Admin panel -> Analyses, with delete buttons (lesion and skin-photo analyses, photos removed too).

## 9.9.0

### Added
- **Hair & scalp check, retrained.** More scalp photos (acne keloidalis added to "Folliculitis and scarring", new photos from an open scalp set after removing copies) and photos of the same conditions on other body sites as extra training material (kept only because they raised the validation score, 0.692 → 0.711). Test (86 photos, near-identical photos kept on one side): balanced accuracy **0.791** (9.8: 0.699), accuracy 0.791, top-3 0.884.
- **Scalp area outlines**: thinning/bare areas (shown when hair covers at least a fifth of the photo), flaky areas and redness are outlined on the photo, with their share of the scalp, each layer switchable (`ml/scalp_areas.py`). This is an image-analysis estimate, not a trained model, and the screen says so.
- **Treatment options for scalp and wound results** (`services/care_guide.json`): at home, pharmacy, what a doctor may offer, and when to see a doctor, for every scalp and wound class, plus notes on severity and on black/yellow/red wound-bed colour.
- **Wound severity** retrained (mild / moderate / severe), test balanced accuracy **0.762** (9.8: 0.751); wound type 0.896. Wound-bed colour numbers were tested as an extra input (weights 0, 0.5, 1, 2): on validation they did not help (0.821 without vs at most 0.792 with), so the model does not use them; the colours are still measured and shown, and drive the care notes.
- **Automatic size scale** (`ml/auto_scale.py`, `POST /api/checks/scale`): finds a printed SkinFair scale sticker (ArUco marker, 20 mm; print from `GET /api/checks/scale-sticker.svg`), a ruler (tick spacing) or a coin (when its diameter is given). Used by the wound check and Outline & ABCD when no two points are tapped. Checked on 63 real wound photos without a scale: 0 false finds; sticker within 1 %, coin within 3 % on test pictures.
- **"E" evolving check** (`ml/lesion_evolve.py`, `POST /api/history/compare`): the later photo is aligned to the earlier one on the surrounding skin (SIFT/ORB + RANSAC), both spots are outlined by the AI, and the change in area, diameter (mm with a scale), asymmetry, border and colour (ΔE 2000) is shown, with an overlay slider in Timeline. On 80 HAM10000 pairs with known changes: aligned 84 %, growth found in 97 % of aligned pairs, median growth +55 % (true +56 %), stable pairs flagged 14 %.
- **New Checks screen** in the New analysis layout (upload / take photo / scale sticker tiles, tips, drag and drop), with animated hair-and-scalp and wound art, a scanning animation, area overlays and a treatment card. Same screen in the phone and desktop apps.
- **Offline mode in the phone app**: Settings → "Where the AI runs" (Automatic / On this device / Server only). The main spot model, the scalp and wound checks and the spot/wound outlines run on the phone (ONNX, `ml/train_phone_extra.py`) when the server cannot be reached or when chosen. On-phone test scores: scalp balanced accuracy 0.733 (server 0.791), wound type 0.783 (server 0.896), severity 0.821 (server 0.762). The scalp area outlines and the automatic scale need the server.
- **Model marketplace for super admins**: a catalogue (built-in, plus https catalogue addresses) with each model's measured scores, one-click install with a SHA-256 check, every install kept as a version, "Use this version" to roll back, and side-by-side comparison on the built-in held-out test photos or an uploaded zip (balanced accuracy decides).

## 9.8.0

### Added
- **Lesion outline (segmentation) and automatic ABCD.** A U-Net (EfficientNet-B0 encoder, ONNX, `ml/train_lesion_seg.py`) trained on the 10,015 dermatologist-drawn HAM10000 lesion outlines draws the border of the spot. HAM10000 test (1,503 photos): Jaccard 0.902, Dice 0.944, thresholded Jaccard 0.887. From the outline the app measures asymmetry (folded along both axes), border irregularity and notches, dermoscopy colours and the diameter (mm when the photo's width is entered). Warning thresholds were tuned on 168 melanomas vs 300 moles (`results/abcd_calibration.json`). Shown in Deep analysis → "Outline & ABCD" (`GET /api/history/{id}/abcde?field_mm=`, `POST /api/history/{id}/outline`).
- **Trustworthy heat map.** Seven heat-map methods and the DINOv2 model's own attention were checked against 300 dermatologist outlines (`ml/eval_heatmaps.py`, `ml/eval_dino_attention.py`, `results/heatmap_eval.json`). HiResCAM is now used: hottest point on the spot 71 % of the time (Grad-CAM until 9.7: 20 %), 34 % of the heat on the spot (was 18 %, less than the spot's 26 % share of the photo), IoU 0.40 (was 0.14). DINOv2 attention: 38 % / 32 % / 0.35. Each result says how much of the heat lies on the outlined spot, and the outline can be drawn over the heat map. The photo and heat map are now stretched to the same square, so the layers line up exactly.
- **Hair & scalp check** (`POST /api/checks/scalp`): alopecia areata, pattern/traction hair loss, scalp psoriasis, seborrhoeic dermatitis (dandruff), tinea capitis, folliculitis and scarring conditions, on the CLIP + DINOv2 features with 3 heads (`ml/train_extra_conditions.py`, DermNet scalp photos). Test (77 photos, near-identical photos kept on one side of the split): accuracy 0.714, balanced accuracy 0.699, top-3 0.883.
- **Wound & burn check** (`POST /api/checks/wound`): wound type (burn, cut, graze, laceration, bruise, pressure, diabetic and venous ulcer, surgical wound) and severity; the wound's outline (U-Net trained on the Foot Ulcer Segmentation Challenge and Medetec photos, `ml/train_wound_seg.py`), its area in cm² when two points of a ruler or coin are tapped, rough wound-bed colours, and a healing chart per named wound (`GET /api/checks/wounds`). Test, near-identical photos kept together: wound type accuracy 0.894 (balanced 0.896, top-3 0.974, 226 photos), severity balanced accuracy 0.751; wound outline Dice 0.802 / Jaccard 0.709 on the 200 FUSeg 2021 validation photos.
- **Model plugins**: a super admin adds an ONNX image model with a manifest (labels, input size, normalisation, kinds of photo) in Admin → Model plugins. It is tested on upload, starts switched off, and once on shows as "Extra models" on matching results (`/api/plugins`). Only the model graph is uploaded; no code runs.
- **Animated tour for each role** (patient, doctor, admin, researcher), shown once per role; Settings → "Show the tour again".
- **Light and dark app icon** (Android adaptive icon follows the theme, with a monochrome layer for Android 13+ themed icons), a dark-theme start screen with a white logo tile, and a theme-aware browser icon.
- New per-role switches: Lesion outline, Hair and scalp check, Wound and burn check, Welcome tour, Extra models.

### Changed
- Scalp and wound test scores are measured with near-identical photos kept together: the open wound dataset holds many copies of the same wound (888 distinct out of 1,564), and a plain random split had scored 0.976.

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
