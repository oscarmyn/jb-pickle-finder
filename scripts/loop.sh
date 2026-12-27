#!/usr/bin/env bash
# Keeps refreshing for up to ~5 hours, then starts the next run itself, so updates never depend on
# GitHub's timer (which often skips scheduled runs).
#   every 15 minutes: the normal update (games, players, courts, tournaments, weather)
#   every 5 minutes in between: a quick update of who joined the games starting in the next 36 hours
# Midnight to 7am Malaysia time it sleeps (handing over to a fresh run if needed) and starts again at 7:01am sharp,
# so mornings don't depend on GitHub's timer either. MODE (live/scan/full) forces the first run's mode; later runs choose for themselves.
set -uo pipefail
export PYTHONUNBUFFERED=1
END=$((SECONDS + ${LOOP_SECONDS:-18000}))
FIRST="${MODE:-}"
KIND=normal
python scripts/scores_loop.py &   # live tournament scores, about every minute
SCORES=$!; trap 'kill $SCORES 2>/dev/null' EXIT
handover() { echo "time's up: starting the next run"
  gh workflow run refresh.yml --ref main -f mode=auto || echo "could not start the next run; the timed start will pick up"; }
while :; do
  if [ "$(TZ=Asia/Kuala_Lumpur date +%-H)" -lt 7 ]; then   # night: wait for 7:01am Malaysia time
    WAKE=$(TZ=Asia/Kuala_Lumpur date -d 'today 07:01' +%s); W=$(( WAKE - $(date +%s) ))
    if [ $((SECONDS + W)) -gt $END ]; then echo "night: sleeping, then handing over"; sleep $(( END - SECONDS > 0 ? END - SECONDS : 0 )); handover; break; fi
    echo "night: next update at 7:01am ($((W/60)) min)"; sleep "$W"; KIND=normal
  fi
  START=$(date +%s)
  if [ "$KIND" = quick ]; then python collect.py --mode=quick
  elif [ -n "$FIRST" ] && [ "$FIRST" != "auto" ]; then python collect.py --mode="$FIRST"
  else python collect.py; fi
  FIRST=""
  python notify.py   # sends any alerts that are now true (skips if alerts aren't set up)
  python scripts/daily_post.py    # from 8am: today's games to the Telegram channel (once a day)
  python scripts/weekly_post.py   # Monday 9am: weekly summary to the Telegram channel (once a week)
  # publish last, so what was sent (alerts, channel posts) is remembered even if this run is stopped right after
  scripts/publish.sh || echo "publish failed"
  [ "$KIND" = normal ] && scripts/seo_publish.sh   # once a day: the club/venue/tournament pages Google reads
  echo "update ($KIND) took $(( $(date +%s) - START ))s"
  NEXT=$(( ( $(date +%s) / 300 + 1 ) * 300 + 60 ))   # 1 minute past the next 5-minute mark
  if [ $(( (NEXT / 300) % 3 )) -eq 0 ]; then KIND=normal; else KIND=quick; fi   # :00, :15, :30, :45 are normal updates
  WAIT=$(( NEXT - $(date +%s) ))
  if [ $((SECONDS + WAIT)) -gt $END ]; then handover; break; fi
  echo "next update ($KIND) in $((WAIT/60)) min"; sleep "$WAIT"
done
