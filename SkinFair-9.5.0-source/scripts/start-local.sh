#!/usr/bin/env bash
# Local-only launcher for the prebuilt Linux web bundle.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
case "${1:-}" in
  ''|--research|--verify) ;;
  *) echo 'Usage: bash scripts/start-local.sh [--verify | --research]' >&2; exit 2 ;;
esac
sha256sum --check --quiet SHA256SUMS
echo 'Packaged files verified.'
if [[ ${1:-} == --verify ]]; then exit 0; fi
export RESEARCH_ENSEMBLE_SHA256=""
if [[ ${1:-} == --research ]]; then
  export RESEARCH_ENSEMBLE_SHA256="$(cut -d' ' -f1 research-report.sha256)"
  echo 'Research comparison enabled for super administrators. All results require review.'
fi
if [[ ! -x .venv/bin/python ]]; then python3 -m venv .venv; fi
if [[ ! -f .venv/.installed ]] || ! cmp -s backend/requirements.txt .venv/.installed; then
  .venv/bin/python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
  .venv/bin/python -m pip install -r backend/requirements.txt
  cp backend/requirements.txt .venv/.installed
fi
export PUBLIC_URL=http://127.0.0.1:8000
echo "Open $PUBLIC_URL and create your account on first start."
cd backend
exec ../.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000 --no-proxy-headers
