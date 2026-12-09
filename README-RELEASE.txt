SkinFair 9.5.0

Files
  SkinFair-9.5.0.apk                                 Android app (signed). Installs over 9.4, 9.3, 9.2, 9.1, 9.0, 8.0 and 7.x and
                                                     keeps your data. Connects to
                                                     https://garland-speller-applaud.ngrok-free.dev by itself.
  SkinFair-9.5.0-linux-x86_64.AppImage.part0..5      Desktop app for Linux, in parts (it includes the 9.5.0 APK, so
                                                     the QR code page offers it).
  SkinFair-9.5.0-source.zip                          Full source with the trained models (no keys or passwords).
  SkinFair-signing-key-KEEP-PRIVATE.zip              Android signing key. Do not upload or share it.
  SHA256SUMS                                         Checksums of every file.

What changed
  Phone app updates for everyone: when this desktop app is updated, every user is told once, by itself, that the
  new phone app is ready (bell, live alert, phone notification); the phone opens its update card with Download.
  Admin panel -> Phones & connections -> "Send update to all" sends it again in one click.
  Faster first screen: the home shows at once from the last saved data, then refreshes; the 3D body and charts
  load only when they come into view.
  New look on Results, Analytics, Model card and Settings.
  Intro and sign-in screens follow the device's light / dark setting (Auto); tap the switch for Light or Dark.

Update the desktop app, one click
  Put all the parts and SHA256SUMS in one folder. In the app: Help -> Install update... and choose any one of the
  parts. The app checks every part, joins them, installs, updates the menu entry and restarts. Your patients,
  analyses and settings stay where they are.

First install on Linux
  sha256sum -c SHA256SUMS
  cat SkinFair-9.5.0-linux-x86_64.AppImage.part* > ~/Applications/SkinFair-9.5.0-linux-x86_64.AppImage
  chmod +x ~/Applications/SkinFair-9.5.0-linux-x86_64.AppImage

Phones from anywhere (the fixed address)
  ngrok's free plan allows 20,000 requests and 1 GB of data a month (https://ngrok.com/docs/pricing-limits/free-plan-limits).
  If this month's allowance is already used, the link works again when it resets, or use the Cloudflare tunnel
  option in Settings -> Phone from anywhere.
  Opening the address in a phone browser first shows ngrok's "You are about to visit" page: tap Visit Site.
  The Android app skips that page by itself.

Not in this version
  The Windows installer (skipped on request).
