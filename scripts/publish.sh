#!/usr/bin/env bash
# Replaces the "site" branch with the current website and data (one commit, so the repository doesn't grow).
set -euo pipefail
rm -rf out && mkdir out && cp -r docs/. out/ && mkdir -p out/state && cp state/*.json out/state/
cd out
git init -q -b site
git config user.name "jb-pickle-finder-bot"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -A
git commit -qm "Data $(TZ=Asia/Kuala_Lumpur date '+%a %d %b %H:%M')"
git push -q --force "https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" site
cd .. && rm -rf out
