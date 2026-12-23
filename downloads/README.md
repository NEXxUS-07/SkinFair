# SkinFair downloads

Ready-to-install builds. Large files are stored with Git LFS: use the GitHub file page's **Download** button, or run `git lfs pull`.

## 10.2.0 (latest)
- `SkinFair-10.2.0.apk`: Android app. Installs over 9.7 and later (same signing key).
- `SkinFair-10.2.0-linux-x86_64.AppImage.part*`: Linux desktop app, split into parts. Join them, then run:
  ```bash
  cat SkinFair-10.2.0-linux-x86_64.AppImage.part* > SkinFair-10.2.0-linux-x86_64.AppImage && chmod +x SkinFair-10.2.0-linux-x86_64.AppImage
  ```
- `SkinFair-10.2.0-source.zip.part*`: all the code, models and docs. Join them with `cat SkinFair-10.2.0-source.zip.part* > SkinFair-10.2.0-source.zip`.
- `SHA256SUMS`: checksums (`sha256sum -c SHA256SUMS`). `README-RELEASE.txt`: what's new and how to update.

What's new: face skin check, product ingredient checker, 3D skin scan, plans and payments (Razorpay / Stripe / test mode), two-AI second opinion, Results 2.0, search everything with recent items, a new home, and an admin "New features" page. See the main [README](../README.md) and [CHANGELOG](../CHANGELOG.md).
