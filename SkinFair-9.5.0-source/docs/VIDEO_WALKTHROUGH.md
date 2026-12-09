# SkinFair: video walkthrough script

A 6-minute screen recording of the desktop app and the phone app (version 8.0). Each scene lists what to show,
what to say and how long it takes. Record the desktop at 1920 x 1080 and the phone with its screen recorder
(Android: Quick settings, Screen record), then cut them together.

**Before recording**

* Desktop app open and signed in as the administrator; phone app installed and signed in as a patient account.
* Settings → Desktop: "Let phones on my Wi-Fi connect" on (or "Phone from anywhere").
* Have three photos ready: a dermoscopy image of a mole (for example `backend/tests/assets/mel_sample.jpg`), an
  everyday photo of a rash (`backend/tests/assets/clinical_sample.jpg`) and a photo of healthy skin.
* Use demo accounts only; never record real patients.

---

## Scene 1: Opening (0:00 - 0:25)

**Show:** The desktop app starting: the logo with the green cross, then the dashboard.

**Say:** "This is SkinFair, a skin-check assistant that runs completely on your own computer, with a phone app
that connects to it. It is built to be fair across skin tones and to explain every answer. It is a decision
support tool for doctors and patients, not a diagnosis."

## Scene 2: Analysing a mole (0:25 - 1:20)

**Show:** New Analysis → drop the dermoscopy photo → Analyze image. The Results page opens.

**Say:** "I add a close-up of a mole. The app first checks what kind of photo it is, then six AI models look at it
together. The answer comes first, in plain words, with a traffic light." Point at the headline and at the
"60–75 % likely" line: "Instead of one number, the app shows a range: how far its models agree. A wide range
means: be careful, get it checked."

**Show:** Scroll to Grad-CAM heat map, then "Similar cases".

**Say:** "The heat map shows which part of the photo the AI looked at. Below are the three labelled reference
cases that look most like this photo, from the HAM10000 dermoscopy collection, so you can compare with real,
dermatologist-confirmed examples."

## Scene 3: An everyday skin photo with the pointer (1:20 - 2:10)

**Show:** New Analysis → the rash photo. Results: "Possible skin conditions", then "Where on the photo".

**Say:** "Most people do not have a dermatoscope, so the app also understands ordinary phone photos: 24 groups of
conditions such as acne, ringworm, eczema, psoriasis and warts. The red pointer marks where the condition shows
most clearly; the blue rings mark other spots." Turn on "Heat map" for a moment.

**Show:** Similar cases for the rash (phone photos from SCIN).

**Say:** "Here the similar cases are phone photos labelled by dermatologists, from Google and Stanford's SCIN
collection."

**Show:** Press **Treatment**: what helps first, the medicines with pictures of their form (cream tube, tablets),
when to see a doctor.

**Say:** "The Treatment button explains what usually helps, which medicines are used and how, and when to see a
doctor. It is general information; a clinician decides the treatment."

**Show:** New Analysis → a photo of a laptop screen or a document. The app refuses it.

**Say:** "Pictures that are not skin, such as screenshots or documents, are refused instead of being analysed."

## Scene 4: Fairness (2:10 - 2:50)

**Show:** Fairness Metrics page: balanced accuracy, per-class recall, the skin-tone audit.

**Say:** "Fairness is the core of the project. Balancing the training lifted melanoma recall from 33 to 61
percent and the final model reaches 77 percent balanced accuracy. The skin-tone audit checks the results for
every Fitzpatrick skin type, and the Model Card explains the limits honestly: most public training photos are of
light skin."

## Scene 5: The phone app (2:50 - 3:50)

**Show (phone):** Open the app: logo, "SkinFair" in the header, the green "live" dot. Tap the camera button,
take a photo of the rash, show the result with the pointer.

**Say:** "On the phone, the app connects to the computer over Wi-Fi or the internet. The camera coaches you until
the picture is sharp, then analyses it on the computer in about a second."

**Show (phone):** Turn on airplane mode → New Analysis → the offline check.

**Say:** "Without any connection the phone still runs its own small AI models: for moles, and now for everyday
skin photos too, with the result marked as an offline quick check."

## Scene 6: The care team in real time (3:50 - 4:50)

**Show:** Side by side: desktop (doctor) on Messages, phone (patient) on Messages. The patient writes "Is this
serious?" and attaches the analysis; it appears on the desktop at once. The doctor replies and sends a diagnosis
card; it appears on the phone at once. Point at the green "Online now" dot.

**Say:** "Patients and doctors talk in real time. Messages arrive instantly, even over slow internet links, and the
green dot shows who has the app open. When something new arrives while you are elsewhere in the app, a red dot
marks the menu item, here Messages."

**Show:** Desktop → Phone Camera → "Connect my phone"; the phone shows "Use this phone as the camera?" → Open
camera; the live video appears on the desktop → Capture & analyse.

**Say:** "The doctor can also use the patient's phone as a camera: the computer sees it live and analyses the photo
it takes."

## Scene 7: Administration and updates (4:50 - 5:35)

**Show:** Admin Panel → Overview: people, analyses, reviews waiting, app errors and overrides at a glance; then users, phones waiting for approval, sign-in activity with "Online now", audit log.

**Say:** "Administrators approve new phones, manage accounts and see every action in the audit log. If something
ever crashes, the administrators are told at once. Clinicians and admins also see every new analysis live, and
any 'Analyze as dermoscopic' override is reported to them."

**Show:** Help → Install update… → choose the folder with the new version → the app restarts on it.

**Say:** "Updating is one click: choose the downloaded update and the app checks it, installs it and restarts.
Phones get their update from the computer, and connect from anywhere through the clinic's fixed address,
garland-speller-applaud.ngrok-free.dev."

## Scene 8: Closing (5:35 - 6:00)

**Show:** Dashboard, then the Model Card.

**Say:** "SkinFair keeps all data on your own computer, explains its answers, shows how sure it is, and is
tested for fairness across skin tones. Thank you for watching."

---

**Recording tips:** hide notifications from other apps; use the light theme for the first half and switch to the
dark theme in Scene 7 to show that the logo and colours follow it; keep the mouse still while you speak; add the
caption "Decision support only, not a diagnosis" during Scenes 2 and 3.
