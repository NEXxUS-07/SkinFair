# SkinFair downloads

Ready-to-install builds. Large files are stored with Git LFS: use the GitHub file page's **Download** button, or run `git lfs pull`.

## 10.3.0 (latest)
- `SkinFair-10.3.0.apk`: Android app. Installs over 9.7 and later (same signing key).
- `SkinFair-10.3.0-linux-x86_64.AppImage.part*`: Linux desktop app, split into parts. Join them, then run:
  ```bash
  cat SkinFair-10.3.0-linux-x86_64.AppImage.part* > SkinFair-10.3.0-linux-x86_64.AppImage && chmod +x SkinFair-10.3.0-linux-x86_64.AppImage
  ```
- `SkinFair-10.3.0-source.zip.part*`: all the code, models and docs. Join them with `cat SkinFair-10.3.0-source.zip.part* > SkinFair-10.3.0-source.zip`.
- `SHA256SUMS`: checksums (`sha256sum -c SHA256SUMS`). `README-RELEASE.txt`: what's new and how to update.

What's new in 10.3: Android home screen widget, one-tap WhatsApp result card, one-tap "Turn on location", smaller UV card, doctor review queue with one-tap replies, one-click admin shut down, Razorpay set-up guide, and safer "not sure" answers for possible melanoma. See the main [README](../README.md) and [CHANGELOG](../CHANGELOG.md).
