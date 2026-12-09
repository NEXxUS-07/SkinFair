#!/usr/bin/env bash
# Always-on SkinFair server with HTTPS on a fresh Ubuntu 22.04/24.04 machine (Oracle Cloud free tier, Hetzner,
# DigitalOcean, AWS Lightsail ...). Needs: a domain name whose DNS A record points to this server, ports 80 and 443
# open, and at least 2 GB of RAM (4 GB recommended).
#
#   curl -fsSL https://raw.githubusercontent.com/<owner>/<repo>/skinfair-ai/deploy/install-server.sh -o install.sh
#   sudo bash install.sh skin.example.org you@example.org
#
# It installs Docker and Caddy (automatic Let's Encrypt certificates), runs the SkinFair image from GitHub Container
# Registry with its data on a Docker volume, and keeps it running after reboots. The owner (super admin) account is
# created by this script with a random password that is shown once: on a public server nobody else can claim it.
set -euo pipefail

DOMAIN="${1:?usage: install-server.sh <domain> <admin e-mail> [image]}"
EMAIL="${2:?usage: install-server.sh <domain> <admin e-mail> [image]}"
IMAGE="${3:-ghcr.io/nexxus-07/project-fairnes:latest}"
[ "$(id -u)" -eq 0 ] || { echo "Run with sudo."; exit 1; }

echo "==> Installing Docker and Caddy"
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg debian-keyring debian-archive-keyring apt-transport-https openssl >/dev/null
if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh >/dev/null; fi
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi

echo "==> Secrets (kept in /etc/skinfair/env, readable by root only)"
install -d -m 700 /etc/skinfair
FIRST_PW=""
if [ ! -f /etc/skinfair/env ]; then
  FIRST_PW="$(openssl rand -base64 18 | tr -d '/+=\n')Aa1!"
  cat > /etc/skinfair/env <<ENV
ENV=production
PUBLIC_URL=https://${DOMAIN}
SECRET_KEY=$(openssl rand -base64 48 | tr -d '\n')
TRUSTED_HOSTS=["${DOMAIN}"]
CORS_ORIGINS=["https://${DOMAIN}"]
FORCE_HTTPS=false
COOKIE_SECURE=true
ADMIN_EMAIL=${EMAIL}
ADMIN_PASSWORD=${FIRST_PW}
ADMIN_NAME=Owner
ENV
  chmod 600 /etc/skinfair/env
fi

echo "==> Starting SkinFair (${IMAGE})"
docker pull "${IMAGE}"
docker rm -f skinfair >/dev/null 2>&1 || true
docker run -d --name skinfair --restart unless-stopped -p 127.0.0.1:8000:8000 -v skinfair-data:/data \
  --env-file /etc/skinfair/env "${IMAGE}"

echo "==> HTTPS with Caddy"
cat > /etc/caddy/Caddyfile <<CADDY
{
    email ${EMAIL}
}
${DOMAIN} {
    encode gzip
    reverse_proxy 127.0.0.1:8000 {
        header_up X-Forwarded-Proto https
    }
}
CADDY
systemctl reload caddy || systemctl restart caddy

echo "==> Waiting for the app to start (the AI models take about a minute)"
for i in $(seq 1 60); do curl -fs http://127.0.0.1:8000/health >/dev/null && break; sleep 5; done
echo
echo "Done: https://${DOMAIN}/"
if [ -n "$FIRST_PW" ]; then
  echo "Owner account: ${EMAIL}   password: ${FIRST_PW}"
  echo "Sign in and change this password now (Settings -> Security). It is not shown again."
fi
echo "In the phone app: Connect -> type https://${DOMAIN}"
echo "Update later:  sudo docker pull ${IMAGE} && sudo docker restart skinfair   (or re-run this script)"
