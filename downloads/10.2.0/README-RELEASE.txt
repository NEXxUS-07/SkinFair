SkinFair 10.2.0

Android: install SkinFair-10.2.0.apk (installs over 9.7 and later, same signing key).
From 10.2 on, phones update inside the app: tap "Update now", the update page downloads one checked file
with progress and opens Android's installer. The first time, Android asks to "Allow from this source".

Linux: join the parts, then run:
  cat SkinFair-10.2.0-linux-x86_64.AppImage.part* > SkinFair.AppImage && chmod +x SkinFair.AppImage && ./SkinFair.AppImage

Source: cat SkinFair-10.2.0-source.zip.part* > SkinFair-10.2.0-source.zip && unzip SkinFair-10.2.0-source.zip

Check files: sha256sum -c SHA256SUMS

New in 10.2: in-app phone updates (one file, progress, checksum + signature check); barcode product scan;
UV, temperature and humidity on Home with skin tips (offline too); smaller offline download; security
(maximum sign-in age, more rate limits, updated packages).
