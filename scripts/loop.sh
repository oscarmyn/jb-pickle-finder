#!/usr/bin/env bash
# Keeps refreshing every 15 minutes for up to ~5 hours, then starts the next run itself, so updates never depend on
# GitHub's timer (which often skips scheduled runs).
# Stops early between midnight and 7am Malaysia time. MODE (live/scan/full) forces the first run's mode; later runs choose for themselves.
set -uo pipefail
END=$((SECONDS + ${LOOP_SECONDS:-18000}))
FIRST="${MODE:-}"
while :; do
  if [ -n "$FIRST" ] && [ "$FIRST" != "auto" ]; then python collect.py --mode="$FIRST"; else python collect.py; fi
  FIRST=""
  scripts/publish.sh || echo "publish failed"
  python notify.py   # sends any alerts that are now true (skips if alerts aren't set up)
  HOUR=$(TZ=Asia/Kuala_Lumpur date +%-H)
  if [ "$HOUR" -lt 7 ]; then echo "night: stopping"; break; fi
  NEXT=$(( ( $(date +%s) / 900 + 1 ) * 900 + 120 ))   # 2 minutes past the next quarter hour
  WAIT=$(( NEXT - $(date +%s) ))
  if [ $((SECONDS + WAIT)) -gt $END ]; then
    echo "time's up: starting the next run"
    gh workflow run refresh.yml --ref main -f mode=auto || echo "could not start the next run; the timed start will pick up"
    break
  fi
  echo "next update in $((WAIT/60)) min"; sleep "$WAIT"
done
