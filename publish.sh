#!/usr/bin/env bash
# Create github.com/<you>/seed-lab and enable GitHub Pages (root of main).
set -euo pipefail
cd "$(dirname "$0")"

if ! gh auth status -h github.com >/dev/null 2>&1; then
  echo "Run: gh auth login -h github.com"
  exit 1
fi

if ! git rev-parse HEAD >/dev/null 2>&1; then
  echo "No commit yet. Create one first, e.g.:"
  echo "  git add -A && git commit -m 'Initial Seed Lab'"
  exit 1
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  gh repo create seed-lab --public --source=. --remote=origin --push
else
  git push -u origin HEAD
fi

OWNER=$(gh api user -q .login)
PAGES_BODY='{"build_type":"legacy","source":{"branch":"main","path":"/"}}'

if gh api -X POST "repos/${OWNER}/seed-lab/pages" --input - <<<"$PAGES_BODY" >/dev/null 2>&1; then
  echo "Pages enabled."
elif gh api -X PUT "repos/${OWNER}/seed-lab/pages" --input - <<<"$PAGES_BODY" >/dev/null 2>&1; then
  echo "Pages updated."
else
  echo "Could not enable Pages via API (token may lack pages scope)."
  echo "Do it once in the UI:"
  echo "  https://github.com/${OWNER}/seed-lab/settings/pages"
  echo "  Source: Deploy from a branch → main → / (root) → Save"
fi

echo ""
echo "Site (after ~1 min): https://${OWNER}.github.io/seed-lab/"
