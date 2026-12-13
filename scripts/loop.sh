#!/usr/bin/env bash
# Keeps refreshing every 15 minutes for up to ~1h50, so the site stays fresh even when GitHub starts scheduled runs late.
# Stops early between midnight and 7am Malaysia time. MODE (live/scan/full) forces the first run's mode; later runs choose for themselves.
set -uo pipefail
END=$((SECONDS + ${LOOP_SECONDS:-6600}))
FIRST="${MODE:-}"
while :; do
  if [ -n "$FIRST" ] && [ "$FIRST" != "auto" ]; then python collect.py --mode="$FIRST"; else python collect.py; fi
  FIRST=""
  scripts/publish.sh || echo "publish failed"
  HOUR=$(TZ=Asia/Kuala_Lumpur date +%-H)
  if [ "$HOUR" -lt 7 ]; then echo "night: stopping"; break; fi
  NEXT=$(( ( $(date +%s) / 900 + 1 ) * 900 + 120 ))   # 2 minutes past the next quarter hour
  WAIT=$(( NEXT - $(date +%s) ))
  if [ $((SECONDS + WAIT)) -gt $END ]; then echo "time's up: the next scheduled run takes over"; break; fi
  echo "next update in $((WAIT/60)) min"; sleep "$WAIT"
done
