SkinFair 9.13.1 (small update)

Files
- SkinFair-9.13.1.apk: Android phone app (versionCode 91301).
- SkinFair-9.13.1-linux-x86_64.AppImage.part0 ... part7: the Linux desktop app, split in parts.
  Join them, then run:
    cat SkinFair-9.13.1-linux-x86_64.AppImage.part* > SkinFair-9.13.1-linux-x86_64.AppImage
    chmod +x SkinFair-9.13.1-linux-x86_64.AppImage
    ./SkinFair-9.13.1-linux-x86_64.AppImage
- SHA256SUMS: checksums (sha256sum -c SHA256SUMS).
- Source code: on GitHub (no source zip in this small update).

What's new in 9.13.1
- The opening animation plays every time the app opens, signed in or not (phone and web).
- Linux app: the start window plays the same animation, then "Starting the AI engine" until the app is ready.

Updating
- Desktop: replace the AppImage (data is kept).
- Phone: gets the new screens over the air from the 9.13.1 desktop app (only changed files are downloaded),
  or install the APK.
