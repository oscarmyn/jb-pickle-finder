#!/usr/bin/env bash
# Once a day (from 7am Malaysia time): rebuild the pages Google reads (clubs, venues, tournaments, sitemap)
# from today's data and commit them to main/docs, which GitHub Pages serves. Skips quietly if nothing changed.
set -uo pipefail
DAY=$(TZ=Asia/Kuala_Lumpur date +%F); H=$(TZ=Asia/Kuala_Lumpur date +%-H)
[ "$H" -ge 7 ] || exit 0
grep -q "\"$DAY\"" state/seo_day.json 2>/dev/null && exit 0
WT=/tmp/seo-wt; rm -rf "$WT"; git worktree prune
git fetch -q origin main && git worktree add -q --detach "$WT" FETCH_HEAD || { echo "seo: no worktree"; exit 0; }
python scripts/seo_pages.py docs/data.json "$WT/docs" --ratings || { git worktree remove --force "$WT"; exit 0; }
( cd "$WT" && git add -A docs/clubs docs/venues docs/tournaments docs/sitemap.xml docs/pickleball-courts-johor-bahru.html docs/pickleball-jb-singapore.html \
  && if git diff --cached --quiet; then echo "seo: no changes"; else
       git -c user.name=jb-pickle-finder-bot -c user.email=41898282+github-actions[bot]@users.noreply.github.com commit -qm "Google pages $DAY" \
       && for i in 1 2 3; do git push -q "https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" HEAD:main && break; \
            git fetch -q origin main && git rebase -q FETCH_HEAD || exit 1; done; fi ) \
  && echo "{\"day\": \"$DAY\"}" > state/seo_day.json && echo "seo: pages published"
git worktree remove --force "$WT" 2>/dev/null || true
