#!/usr/bin/env bash
# Local HTTPS with a trusted certificate (mkcert): https://localhost:8443
#   install mkcert first: https://github.com/FiloSottile/mkcert#installation
set -euo pipefail
cd "$(dirname "$0")/.."
command -v mkcert >/dev/null || { echo "mkcert is not installed: https://github.com/FiloSottile/mkcert#installation"; exit 1; }
mkdir -p certs
if [ ! -f certs/localhost.pem ]; then
  mkcert -install
  mkcert -cert-file certs/localhost.pem -key-file certs/localhost-key.pem localhost 127.0.0.1 ::1
fi
[ -d frontend/dist ] || (cd frontend && npm ci && npm run build)
[ -d .venv ] && . .venv/bin/activate
cd backend
export PUBLIC_URL=https://localhost:8443 CORS_ORIGINS='["https://localhost:8443"]' FORCE_HTTPS=true
echo "Open https://localhost:8443"
exec uvicorn main:app --host 127.0.0.1 --port 8443 --ssl-keyfile ../certs/localhost-key.pem --ssl-certfile ../certs/localhost.pem
