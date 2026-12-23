SkinFair 9.13.0

Files
- SkinFair-9.13.0.apk: Android phone app (versionCode 91300), not minified or compressed.
- SkinFair-9.13.0-linux-x86_64.AppImage.part0 ... part7: the Linux desktop app, split in parts.
  Join them, then run:
    cat SkinFair-9.13.0-linux-x86_64.AppImage.part* > SkinFair-9.13.0-linux-x86_64.AppImage
    chmod +x SkinFair-9.13.0-linux-x86_64.AppImage
    ./SkinFair-9.13.0-linux-x86_64.AppImage
- SkinFair-9.13.0-source.zip.part0 ... part6: all code, models and docs. Join with
    cat SkinFair-9.13.0-source.zip.part* > SkinFair-9.13.0-source.zip
- SHA256SUMS: checksums (sha256sum -c SHA256SUMS).

Updating
- Phone: installs over 9.7.x - 9.10.x (same key). Coming from 9.6 or older: uninstall the old app first.
- Desktop: replace the AppImage. Data is kept (database upgrades itself).
- Update the desktop app too: the phone's new booking, call, diary and update features need the 9.11 server.
- From 9.11 on, phones get later app-screen updates from the desktop app over the air, with no new APK
  (it switches when the app is next opened). From 9.12 only changed files are downloaded.
- Phones on 9.11 get the 9.12 screens over the air; install the APK for the new home-screen icon.

What's new in 9.13.0
- Super admin sees every patient's analyses (Results -> All patients; dashboard shows phone skin photos too).
- Correct local date and time in the phone and desktop apps (times were shifted by the UTC offset).
- Blurry, too dark or non-skin photos are caught before the result: retake prompt. Flash button in the camera.
- Re-check reminders (2/4/8/12 weeks) on every result; appointment reminders the day before and 1 hour before,
  shown by the phone itself (also offline).
- Doctor report (PDF) with a history page: earlier photos, heat maps, results and a trend line.
- New opening animation with the app icon (tap to skip).
- Database upgrades itself (0027). Phones on 9.11/9.12 get the new screens over the air; the APK is optional.
