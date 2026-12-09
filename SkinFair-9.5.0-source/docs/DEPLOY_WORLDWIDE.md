# Use SkinFair from anywhere (phone on mobile data) and build it on GitHub

The phone app is a client: it needs a SkinFair **server** it can reach. There are three ways to give it one.

| | Address | Cost | Computer must stay on | Set-up time |
|---|---|---|---|---|
| **A. Desktop app + free tunnel** | `https://<random>.trycloudflare.com` (changes when the app restarts) | free | yes | 2 minutes |
| **B. Desktop app + permanent tunnel** | your own, e.g. `https://skin.example.org` | free (needs a domain) | yes | 15 minutes |
| **C. Cloud server** | your own, e.g. `https://skin.example.org` | a small server (2 GB RAM or more) | no | 30 minutes |

In every case people still have to **sign in**; sign-in attempts are rate-limited, accounts lock after repeated failures, and you can require a code by e-mail or an authenticator app (Admin panel → Policies). The first (owner) account can only be created on the computer itself, never through the internet address.

## A. Desktop app + free Cloudflare tunnel (quickest)

1. Install Cloudflare's tunnel program once:
   - Arch / Manjaro: `sudo pacman -S cloudflared`
   - Others: <https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/>
2. SkinFair → **Settings → Desktop → Phone from anywhere** → switch on **Let my phone connect from anywhere**. The app restarts and shows *Online* with an `https://…trycloudflare.com` address and a QR code.
3. On the phone (Wi-Fi or mobile data): scan the QR code with the **camera** → *Download the Android app* → install → open it → *Scan the QR code* → scan the same code → sign in.

The free address changes whenever SkinFair restarts; scan the new QR code then (the phone keeps its data).

## B. Desktop app + permanent Cloudflare tunnel

1. A free Cloudflare account with a domain you own (added to Cloudflare).
2. Cloudflare dashboard → **Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared** → name it.
3. Add a **public hostname**, e.g. `skin.example.org`, service **HTTP** `127.0.0.1:8787`.
4. Copy the **tunnel token** (the long string after `--token` in the install command).
5. SkinFair → Settings → Desktop → Phone from anywhere → **Permanent address** → enter the host name and the token → Save. Turn on *Let phones on my Wi-Fi connect* too, so the server uses the fixed port 8787.

The token is stored only on your computer (in the app's settings file, readable only by your user).

## C. Cloud server (always on)

### One command (recommended)

On a fresh Ubuntu 22.04/24.04 server with a domain pointing at it (Oracle Cloud's *Always Free* Ampere VM with 4+ GB RAM works and costs nothing; Hetzner, DigitalOcean or Lightsail cost a few dollars a month):

```bash
curl -fsSL https://raw.githubusercontent.com/NEXxUS-07/Skinfair-ai/main/deploy/install-server.sh -o install.sh
sudo bash install.sh skin.example.org you@example.org
```

It installs Docker and Caddy (automatic HTTPS certificates), starts SkinFair, keeps it running after reboots, and creates your owner account with a random password that it prints once. A free domain name works too (for example from DuckDNS). Requires the **Server image** workflow to have run once (publish a release).

### By hand

The **Server image** workflow publishes `ghcr.io/<owner>/<repo>:latest` on every release. On any Linux server with Docker and a domain pointing at it:

```bash
docker run -d --name skinfair --restart unless-stopped -p 127.0.0.1:8000:8000 -v skinfair-data:/data \
  -e ENV=production -e FORCE_HTTPS=true -e PUBLIC_URL=https://skin.example.org \
  -e SECRET_KEY="$(openssl rand -base64 48)" \
  -e TRUSTED_HOSTS='["skin.example.org"]' -e CORS_ORIGINS='["https://skin.example.org"]' \
  -e ADMIN_EMAIL=you@example.org -e ADMIN_PASSWORD='a long password' \
  ghcr.io/<owner>/<repo>:latest
```

Put HTTPS in front of it, e.g. with Caddy (`/etc/caddy/Caddyfile`):

```
skin.example.org {
    reverse_proxy 127.0.0.1:8000
}
```

`render.yaml` deploys the same image on Render (choose a plan with at least 2 GB RAM: the models need it). Set up e-mail in Admin panel → Mail after the first sign-in. In the phone app, type `https://skin.example.org` on the connect screen.

## D. Free public demo on Hugging Face Spaces (anyone can try it from a link)

Hugging Face Spaces runs Docker apps for free with 2 CPUs and 16 GB of memory, which is enough for the AI. The demo
gets an address like `https://<your-name>-skinfair-ai.hf.space`.

1. Create a free account at <https://huggingface.co> → **New Space** → name `skinfair-ai`, SDK **Docker**, template
   **Blank**, hardware **CPU basic (free)**, visibility **Public**.
2. In the Space: **Settings → Variables and secrets** → add these **secrets** (you type them; they are never in the
   code):
   - `SECRET_KEY`: a long random text (e.g. the output of `openssl rand -base64 48`).
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD`: the demo's first (super admin) account.
   And these **variables**: `PORT` = `7860`, `ENV` = `production`, `FORCE_HTTPS` = `true`,
   `PUBLIC_URL` = `https://<your-name>-skinfair-ai.hf.space`, `TRUSTED_HOSTS` = `["<your-name>-skinfair-ai.hf.space"]`,
   `CORS_ORIGINS` = `["https://<your-name>-skinfair-ai.hf.space"]`, `DATA_DIR` = `/tmp/skinfair`.
3. Install Git LFS once (Arch: `sudo pacman -S git-lfs`), then from the project folder:
   ```bash
   bash deploy/push_to_hf_space.sh <your-name>/skinfair-ai
   ```
   The script adds the Space settings to the README and stores the model files with Git LFS (Spaces require it
   for files over 10 MB). Hugging Face asks for your user name and an access token (Settings → Access Tokens,
   role "write").
4. Wait for the build (15–25 minutes the first time). Open the Space, sign in with `ADMIN_EMAIL`, and use
   **Admin panel → Backups → Load showcase data** so visitors see a full example.

Notes: the free Space sleeps after 48 hours without visitors and wakes on the next visit (about a minute). Without
paid persistent storage its data is reset when it restarts. That is fine for a demo, but do not put real patients
on it. For real use, choose option C (your own server).

## E. Windows installer

The **Release** workflow builds the Windows installer (`SkinFair-AI-<version>-win-x64.exe`) on GitHub's Windows
machines, together with Linux and macOS, whenever a version tag is pushed (`git tag v6.0.0 && git push github v6.0.0`)
or a release is published. After about 40 minutes it appears under the run's **Artifacts** (`installers-windows-2022`)
in GitHub → Actions → Release desktop apps. Publishing a
release (a `v6.0.0` tag) attaches it to the release page and makes desktop auto-update work on Windows too.
Unsigned installers show a SmartScreen warning the first time ("More info → Run anyway").

## Build everything on GitHub

Workflows in `.github/workflows/`:

| Workflow | When | What |
|---|---|---|
| `ci.yml` | every push / pull request | backend tests, frontend unit tests and build |
| `release.yml` | a published release (or *Run workflow*) | Android APK, then Linux AppImage + .deb, Windows .exe, macOS .dmg (each with the APK inside), attached to the release |
| `server-image.yml` | a published release (or *Run workflow*) | server container image on GitHub Container Registry |

To make a release: GitHub → **Releases → Draft a new release** → tag e.g. `v4.2.0` → **Publish**. After about 30–60 minutes the files appear on the release page.

### Android signing (do this once)

So that new versions install over old ones, sign every build with the **same** key. Add these repository secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 skinfair-release.jks` (your keystore file) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_ALIAS` | the key alias (e.g. `skinfair`) |
| `ANDROID_KEY_PASSWORD` | the key password |

Without them the APK is debug-signed: it installs, but to update it you must uninstall the old one first. Never commit the keystore or its passwords to the repository.

### Optional desktop signing

`CSC_LINK` / `CSC_KEY_PASSWORD` (Windows/macOS code-signing certificate) and `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` (macOS notarisation). Unsigned builds work but show a warning when first opened.

## Making the model more accurate (free Google Colab GPU)

The deployed ensemble reaches 86 % accuracy and 72.6 % balanced accuracy on the held-out HAM10000 test split (macro AUC 0.97). Cheap post-hoc changes were tried and **rejected** because they did not improve the validation split (`results/decision_tuning.json`, `results/dino_head_improvement.json`). Real gains need more data and compute:

1. Open `ml/notebooks/train_isic_colab.ipynb` in Google Colab (*File → Upload notebook*, or open it from GitHub), choose *Runtime → Change runtime type → T4 GPU*, then *Run all* (about 2–3 hours). It trains EfficientNetV2-S at 384 px on ISIC 2019 (≈25,000 images). Every HAM10000 validation/test image, and every other photo of the same lesions, is removed from training, so its scores are honest. It downloads `skinfair_isic_model.zip` at the end.
2. On your computer, in the project folder:
   ```bash
   python ml/integrate_isic_model.py ~/Downloads/skinfair_isic_model.zip
   ```
   It checks that the app reproduces the notebook's numbers exactly, picks how much weight the new model gets **on the validation split**, and adds it to the app only if balanced accuracy improves by at least 0.5 points. The test split is reported once (`results/isic_integration.json`). Restart SkinFair; then run `python ml/calibrate_uncertainty.py` to re-fit the "not sure" detector.
3. To undo, remove the `"extra"` entry from `models/onnx/onnx_config.json`.
