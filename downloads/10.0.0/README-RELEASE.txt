SkinFair AI 10.0.0
==================

Files
- SkinFair-10.0.0.apk: Android app (version code 100000). Installs over 9.7 and later (same signing key).
- SkinFair-10.0.0-linux-x86_64.AppImage.part0 ... part7: Linux desktop app, split in parts. Join, then run:
    cat SkinFair-10.0.0-linux-x86_64.AppImage.part* > SkinFair-10.0.0-linux-x86_64.AppImage
    chmod +x SkinFair-10.0.0-linux-x86_64.AppImage && ./SkinFair-10.0.0-linux-x86_64.AppImage
- SkinFair-10.0.0-source.zip.part*: all code, models and docs (join with cat ... > SkinFair-10.0.0-source.zip).
- SHA256SUMS: checksums (sha256sum -c SHA256SUMS).

New in 10.0
- Face skin analysis: a selfie gives a skin score, five concern scores (acne, pigmentation, lines,
  dark circles, redness) and a morning/evening routine.
- Product ingredient checker: a photo of the ingredient list is checked against your skin type,
  conditions, pregnancy and allergies.
- 3D skin scan: 3-8 photos around a spot give a 3D view plus height, size and volume (with a coin
  or sticker for scale).
- Instant second opinion: two AIs, and whether they agree.
- New results screen: the answer first, then swipe cards (animated heat map, the two AIs, meaning,
  next steps).
- Payments and plans: paid consultations and Plus/Clinic plans through Razorpay or Stripe (or test mode).
- Search everything (Ctrl/Cmd K), recent items, Home 2.0, simpler menu.
- Haptics and sound, 120 Hz support, time-based animations, smooth long lists.
- Fits every phone (status bar, notch, gesture bar).
- Dark mode checked on every page.
- Admin panel: a "New features (10.0)" page, and "New" tags in Features per role.
- The old start card and welcome slides are removed in both apps.

Updating
- Android: install the APK over the old app (data is kept). Phones on older apps are asked to update,
  because the 10.0 screens need the new app's native parts.
- Linux: replace the old AppImage with the new one. The database is migrated automatically on start.

Payments
- Off until the super admin turns them on (Plans & payments). Test mode needs no keys. For real
  money, add your Razorpay key id/secret or Stripe secret key. Live payments have not been tried
  with real merchant keys yet: run one small real payment first.
- While real payments are on, the PanDerm model (non-commercial licence) is switched off automatically.
