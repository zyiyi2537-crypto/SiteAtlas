#!/usr/bin/env bash
# SiteAtlas official site — auto-update watcher.
#
# Run every 5 minutes by systemd timer installed by setup.sh. Fetches
# the pilot branch; when origin moved and official-site/ changed,
# fast-forward pulls, syncs static files to /var/www/atcode-official,
# and restarts the inquiry service only if server code changed.
# Nothing to do -> exit 0 quietly.
#
# Safety rules (same as pilot/deploy/autodeploy.sh):
#   - single instance (flock)
#   - dirty working tree -> log and skip (never stash/reset)
#   - fast-forward pulls only
#   - never touches pilot/deploy or any other site on the box
#
# Config: /etc/siteatlas-official.conf (written by setup.sh).
# Env overrides (tests): SITEATLAS_OFFICIAL_CONF, SITEATLAS_REPO_DIR,
# SITEATLAS_BRANCH, SITEATLAS_WEB_ROOT, SITEATLAS_LOG_FILE,
# SITEATLAS_SKIP_SYSTEMCTL=1 (skip service restart).
set -u

# Self-copy guard: git pull can update this script; bash reads scripts
# incrementally, so run from a temp copy.
if [ "${SITEATLAS_AUTOUPDATE_REEXEC:-}" != "1" ]; then
  SELF_COPY="$(mktemp /tmp/siteatlas-autoupdate.XXXXXX.sh 2>/dev/null || echo "")"
  if [ -n "$SELF_COPY" ] && cp "$0" "$SELF_COPY" 2>/dev/null; then
    SITEATLAS_AUTOUPDATE_REEXEC=1 exec bash "$SELF_COPY" "$@"
  fi
fi

CONF="${SITEATLAS_OFFICIAL_CONF:-/etc/siteatlas-official.conf}"
REPO_DIR=""
BRANCH="pilot/lanfeng-rerun2-2026-12-08"
WEB_ROOT="/var/www/atcode-official"
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"
REPO_DIR="${SITEATLAS_REPO_DIR:-$REPO_DIR}"
BRANCH="${SITEATLAS_BRANCH:-$BRANCH}"
WEB_ROOT="${SITEATLAS_WEB_ROOT:-$WEB_ROOT}"
LOG_FILE="${SITEATLAS_LOG_FILE:-/var/log/siteatlas-official-autoupdate.log}"
( touch "$LOG_FILE" 2>/dev/null && [ -w "$LOG_FILE" ] ) || LOG_FILE="/tmp/siteatlas-official-autoupdate.log"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S %z')] $*" >> "$LOG_FILE"; }

if [ -z "$REPO_DIR" ] || [ ! -d "$REPO_DIR/.git" ]; then
  echo "siteatlas-autoupdate: REPO_DIR not configured ('$REPO_DIR'); run setup.sh" >&2
  exit 1
fi

exec 9>"/tmp/siteatlas-official-autoupdate.lock"
if ! flock -n 9; then
  exit 0 # another instance is running
fi

# The lanfeng autodeploy watcher pulls the SAME repo checkout; never
# run git operations concurrently with it. Its lock lives in its state
# dir; if we cannot take it, skip this round.
LANFENG_LOCK="/var/lib/lanfeng-autodeploy/lock"
if [ -e "$LANFENG_LOCK" ]; then
  exec 8>"$LANFENG_LOCK" || true
  if ! flock -n 8; then
    log "lanfeng autodeploy in progress; skipping this round"
    exit 0
  fi
fi

export GIT_TERMINAL_PROMPT=0
git config --global --add safe.directory "$REPO_DIR" 2>/dev/null || true
cd "$REPO_DIR" || exit 1

if [ -n "$(git status --porcelain)" ]; then
  log "working tree dirty; skipping (never stash/reset)"
  exit 0
fi

if ! git fetch origin "$BRANCH" >>"$LOG_FILE" 2>&1; then
  log "git fetch failed; will retry next run"
  exit 0
fi

LOCAL="$(git rev-parse HEAD)"
REMOTE="$(git rev-parse "origin/$BRANCH" 2>/dev/null || echo "")"
if [ -z "$REMOTE" ] || [ "$LOCAL" = "$REMOTE" ]; then
  exit 0 # up to date
fi

# Only fast-forward; if diverged, stop and wait for a human.
if ! git merge-base --is-ancestor "$LOCAL" "$REMOTE"; then
  log "local HEAD diverged from origin/$BRANCH; skipping (needs human)"
  exit 0
fi

CHANGED="$(git diff --name-only "$LOCAL" "$REMOTE" -- official-site/)"
if ! git pull --ff-only origin "$BRANCH" >>"$LOG_FILE" 2>&1; then
  log "ff-only pull failed; will retry next run"
  exit 0
fi
log "pulled $LOCAL -> $REMOTE"

if [ -z "$CHANGED" ]; then
  log "official-site unchanged; nothing to sync"
  exit 0
fi

mkdir -p "$WEB_ROOT"
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete "$REPO_DIR/official-site/public/" "$WEB_ROOT/" >>"$LOG_FILE" 2>&1
else
  rm -rf "${WEB_ROOT:?}"/* && cp -a "$REPO_DIR/official-site/public/." "$WEB_ROOT/"
fi
log "static files synced to $WEB_ROOT"

if echo "$CHANGED" | grep -q '^official-site/server/'; then
  if [ "${SITEATLAS_SKIP_SYSTEMCTL:-}" = "1" ]; then
    log "server code changed; systemctl restart skipped (test mode)"
  elif systemctl restart siteatlas-inquiry >>"$LOG_FILE" 2>&1; then
    log "inquiry service restarted (server code changed)"
  else
    log "WARNING: inquiry service restart failed"
  fi
fi

# nginx config changes are NOT auto-applied (certbot edits the live
# vhost); flag them for a human instead of clobbering HTTPS setup.
if echo "$CHANGED" | grep -q '^official-site/deploy/nginx'; then
  log "NOTE: nginx vhost template changed in repo; live vhost NOT touched (certbot-managed). Review manually."
fi

log "update done"
exit 0
