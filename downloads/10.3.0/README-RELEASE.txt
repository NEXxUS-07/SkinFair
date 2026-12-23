SkinFair AI 10.3.0

Files
- SkinFair-10.3.0.apk: Android app. Installs over 9.7 and later (same signing key).
  Phones on 10.2: tap "Update now" in the app. Older phones: download it once in the browser.
- SkinFair-10.3.0-linux-x86_64.AppImage.part0-7: Linux app. Join, then run:
    cat SkinFair-10.3.0-linux-x86_64.AppImage.part* > SkinFair.AppImage && chmod +x SkinFair.AppImage && ./SkinFair.AppImage
- SkinFair-10.3.0-source.zip.part*: code, models and docs. Join: cat SkinFair-10.3.0-source.zip.part* > SkinFair-10.3.0-source.zip
- SHA256SUMS: check with  sha256sum -c SHA256SUMS

New in 10.3
- Android home screen widget: today's UV, next check-up, "Check a spot" button.
- Share a result picture on WhatsApp in one tap (made on the phone, not uploaded).
- One-tap "Turn on location?" popup when GPS is off.
- Smaller UV card; Home no longer slides up under the top bar (phone and Linux).
- Doctors: review queue with waiting times and one-tap replies.
- Admins: one-click Shut down on the dashboard (3 s undo); Razorpay set-up guide and "Test the keys" in Admin > Payments.
- Safer "not sure": melanoma at 12%+ but not the answer -> "see a doctor" (test photos: missed melanomas 23 -> 14).
- AI model: re-checked; the current model stays (88.0% accuracy on the test photos).
