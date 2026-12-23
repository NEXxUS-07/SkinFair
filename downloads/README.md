# SkinFair downloads

Ready-to-install builds. Large files are stored with Git LFS: use the GitHub file page's **Download** button, or `git lfs pull`.

## 9.13.1 (latest, small update)
- `SkinFair-9.13.1.apk` and `SkinFair-9.13.1-linux-x86_64.AppImage.part0 … part7` (join as below).
- The opening animation now plays every time the app opens, also in the Linux app's start window.

## 9.13.0
- `SkinFair-9.13.0.apk`: Android app. Installs over 9.7 and later.
- `SkinFair-9.13.0-linux-x86_64.AppImage.part0 … part7`: Linux desktop app, split in parts. Join them, then run:
  ```bash
  cat SkinFair-9.13.0-linux-x86_64.AppImage.part* > SkinFair-9.13.0-linux-x86_64.AppImage && chmod +x SkinFair-9.13.0-linux-x86_64.AppImage
  ```
- `SkinFair-9.13.0-source.zip.part0 … part6`: all code, models and docs (join with `cat … > SkinFair-9.13.0-source.zip`).
- `SHA256SUMS`: checksums (`sha256sum -c SHA256SUMS`). `README-RELEASE.txt`: what's new and how to update.
