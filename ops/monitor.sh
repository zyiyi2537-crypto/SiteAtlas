#!/bin/sh
# SiteAtlas monitor: health + disk guard. Alert via ALERT_WEBHOOK_URL if set,
# else append to /var/log/siteatlas-alerts.log. Prunes dangling images/build
# cache only when disk >85% (never volumes/containers/data).
set -u
LOG=${ALERT_LOG:-/var/log/siteatlas-alerts.log}
alert() { echo "$(date -Is) ALERT $1" >> "$LOG" 2>/dev/null || true;
  [ -n "${ALERT_WEBHOOK_URL:-}" ] && curl -s -m 10 -X POST -H 'content-type: application/json' -d "{\"text\":\"SiteAtlas: $1\"}" "$ALERT_WEBHOOK_URL" >/dev/null 2>&1 || true; }
for url in https://atcode.asia/console/ https://atcode.asia/healthz https://lanfeng.atcode.asia/; do
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 20 "$url" || echo 000)
  [ "$code" = 200 ] || alert "$url -> $code"
done
use=$(df / | awk 'NR==2{gsub(/%/,"",$5);print $5}')
if [ "${use:-0}" -gt 85 ]; then
  alert "disk ${use}% pruning dangling images/build cache"
  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -f >/dev/null 2>&1 || true
  use2=$(df / | awk 'NR==2{gsub(/%/,"",$5);print $5}')
  [ "${use2:-0}" -gt 90 ] && alert "disk still ${use2}% after prune - manual cleanup needed"
fi
# backup freshness (daily timer writes /var/backups/siteatlas)
latest=$(ls -t /var/backups/siteatlas/siteatlas-*.tar.gz 2>/dev/null | head -1)
if [ -z "$latest" ]; then alert "no backup found in /var/backups/siteatlas";
elif [ $(( $(date +%s) - $(stat -c %Y "$latest") )) -gt 129600 ]; then alert "backup stale >36h: $latest"; fi
