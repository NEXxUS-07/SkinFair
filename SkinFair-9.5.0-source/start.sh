#!/usr/bin/env bash
# One-command local start (Linux/macOS): creates a venv, installs deps, builds the UI, runs the API.
set -e
cd "$(dirname "$0")"
if [ ! -d .venv ]; then
  python3 -m venv .venv
  . .venv/bin/activate
  pip install --upgrade pip
  pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
  pip install -r backend/requirements.txt
else
  . .venv/bin/activate
fi
[ -f models/clip-vision/config.json ] || python scripts/export_clip.py || echo "CLIP export skipped (will download on first use)"
[ -f .env ] || cp .env.example .env
if [ ! -d frontend/dist ]; then (cd frontend && npm install && npm run build); fi
cd backend
echo "Open http://localhost:8000  (login: admin@skinfair.ai / Admin@123; e-mails go to Settings > E-mail outbox until SMTP is set in .env)"
exec uvicorn main:app --host 0.0.0.0 --port 8000
