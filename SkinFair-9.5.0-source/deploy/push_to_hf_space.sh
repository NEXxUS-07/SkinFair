#!/usr/bin/env bash
# Publish SkinFair as a free public demo on Hugging Face Spaces (Docker).
#   bash deploy/push_to_hf_space.sh <hf-user>/<space-name>
# Needs: git and git-lfs (Arch: sudo pacman -S git-lfs). Hugging Face asks for your user name and an access token.
# Your secrets (SECRET_KEY, ADMIN_EMAIL, ADMIN_PASSWORD) are set in the Space settings, never in these files.
set -euo pipefail
SPACE="${1:?usage: bash deploy/push_to_hf_space.sh <hf-user>/<space-name>}"
command -v git-lfs >/dev/null || { echo "Install git-lfs first (Arch: sudo pacman -S git-lfs)"; exit 1; }
ROOT="$(git rev-parse --show-toplevel)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git -C "$ROOT" archive HEAD | tar -x -C "$TMP"
cd "$TMP"
# Hugging Face reads the Space settings from the top of README.md
{ printf -- '---\ntitle: SkinFair\nemoji: 🩺\ncolorFrom: green\ncolorTo: blue\nsdk: docker\napp_port: 7860\npinned: false\n---\n\n'; cat README.md; } > README.hf && mv README.hf README.md
git init -q -b main
git lfs install --local >/dev/null
git lfs track "*.pth" "*.pt" "*.onnx" "*.npz" "*.bin" "*.safetensors" "*.parquet" "*.jpg" "*.png" >/dev/null
git add .gitattributes && git add -A
git -c user.name="SkinFair" -c user.email="noreply@skinfair.local" commit -qm "SkinFair demo"
git push --force "https://huggingface.co/spaces/${SPACE}" main
echo "Pushed. The Space builds in 15-25 minutes: https://huggingface.co/spaces/${SPACE}"
