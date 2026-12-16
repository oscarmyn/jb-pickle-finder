#!/usr/bin/env bash
# Keeps refreshing for up to ~5 hours, then starts the next run itself, so updates never depend on
# GitHub's timer (which often skips scheduled runs).
#   every 15 minutes: the normal update (games, players, courts, tournaments, weather)
#   every 5 minutes in between: a quick update of who joined the games starting in the next 36 hours
# Stops early between midnight and 7am Malaysia time. MODE (live/scan/full) forces the first run's mode; later runs choose for themselves.
set -uo pipefail
export PYTHONUNBUFFERED=1
END=$((SECONDS + ${LOOP_SECONDS:-18000}))
FIRST="${MODE:-}"
KIND=normal
while :; do
  START=$(date +%s)
  if [ "$KIND" = quick ]; then python collect.py --mode=quick
  elif [ -n "$FIRST" ] && [ "$FIRST" != "auto" ]; then python collect.py --mode="$FIRST"
  else python collect.py; fi
  FIRST=""
  scripts/publish.sh || echo "publish failed"
  python notify.py   # sends any alerts that are now true (skips if alerts aren't set up)
  echo "update ($KIND) took $(( $(date +%s) - START ))s"
  HOUR=$(TZ=Asia/Kuala_Lumpur date +%-H)
  if [ "$HOUR" -lt 7 ]; then echo "night: stopping"; break; fi
  NEXT=$(( ( $(date +%s) / 300 + 1 ) * 300 + 60 ))   # 1 minute past the next 5-minute mark
  if [ $(( (NEXT / 300) % 3 )) -eq 0 ]; then KIND=normal; else KIND=quick; fi   # :00, :15, :30, :45 are normal updates
  WAIT=$(( NEXT - $(date +%s) ))
  if [ $((SECONDS + WAIT)) -gt $END ]; then
    echo "time's up: starting the next run"
    gh workflow run refresh.yml --ref main -f mode=auto || echo "could not start the next run; the timed start will pick up"
    break
  fi
  echo "next update ($KIND) in $((WAIT/60)) min"; sleep "$WAIT"
done
