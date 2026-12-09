#!/usr/bin/env bash
# Publish a new version so installed desktop apps update themselves.
#   bash scripts/release.sh 6.1.1 "What changed in this version"
# 1. sets the version everywhere (desktop, web app, Android, server)
# 2. commits and pushes to GitHub
# 3. creates the GitHub release -> the "Release desktop apps" workflow builds Linux, Windows, macOS and Android and
#    attaches them (about 30-45 minutes); installed apps then find the update, download it and ask to restart.
# Needs: git, gh (signed in: gh auth login), node.
set -euo pipefail
VERSION="${1:-}"
NOTES="${2:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "usage: bash scripts/release.sh 6.1.1 \"what changed\""; exit 1; }
cd "$(dirname "$0")/.."
REPO="$(git remote get-url origin | sed -E 's#(\.git)?$##; s#.*github.com[:/]##')"
IFS=. read -r MA MI PA <<< "$VERSION"
CODE=$((MA * 10000 + MI * 100 + PA))

git pull --rebase
# version numbers in every part of the app
for f in desktop/package.json frontend/package.json; do
  node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('$f'));p.version='$VERSION';fs.writeFileSync('$f',JSON.stringify(p,null,2)+'\n')"
done
for f in desktop/package-lock.json frontend/package-lock.json; do
  [ -f "$f" ] && node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('$f'));p.version='$VERSION';if(p.packages&&p.packages[''])p.packages[''].version='$VERSION';fs.writeFileSync('$f',JSON.stringify(p,null,2)+'\n')"
done
sed -i -E "s/versionCode [0-9]+/versionCode $CODE/; s/versionName \"[^\"]+\"/versionName \"$VERSION\"/" frontend/android/app/build.gradle
sed -i -E "s/APP_VERSION: str = \"[^\"]+\"/APP_VERSION: str = \"$VERSION\"/" backend/config.py

git add -A
git commit -m "Version $VERSION" || true
git push
if [ -n "$NOTES" ]; then NOTE_ARGS=(--notes "$NOTES"); else NOTE_ARGS=(--generate-notes); fi
gh release create "v$VERSION" --repo "$REPO" --title "SkinFair $VERSION" "${NOTE_ARGS[@]}"
echo
echo "Release v$VERSION created. GitHub is now building the apps (30-45 min):"
echo "  https://github.com/$REPO/actions"
echo "When it finishes, installed desktop apps update themselves (Help > Check for updates to check at once)."
