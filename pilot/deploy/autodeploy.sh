#!/usr/bin/env bash
# LANFENG pilot site — auto-pull deploy watcher.
#
# Run every 5 minutes by systemd timer (or cron) installed by
# autodeploy-setup.sh. Fetches the pilot branch; when origin has a new
# commit that has not been deployed yet, fast-forward pulls it and runs
# package-site.sh + deploy.sh. Nothing to do -> exit 0 quietly.
#
# Safety rules:
#   - single instance (flock)
#   - dirty working tree -> log and skip (never stash/reset user changes)
#   - fast-forward pulls only, never force anything
#   - a failing commit is retried at most 3 times total, then we wait
#     for a new commit (no hammering)
#   - docker missing -> log and skip WITHOUT burning a retry attempt
#
# Config: /etc/lanfeng-autodeploy.conf (written by autodeploy-setup.sh).
# Env overrides (used by tests): LANFENG_AUTODEPLOY_CONF, LANFENG_REPO_DIR,
# LANFENG_BRANCH, LANFENG_STATE_DIR, LANFENG_LOG_FILE, LANFENG_HEALTH_URL.
set -u

# --- self-copy guard -------------------------------------------------------
# git pull below can update this very script; bash reads scripts
# incrementally, so run from a temp copy to avoid executing a half-updated
# file. The copy is identical; config/state paths are absolute.
if [ "${LANFENG_AUTODEPLOY_REEXEC:-}" != "1" ]; then
  SELF_COPY="$(mktemp /tmp/lanfeng-autodeploy.XXXXXX.sh 2>/dev/null || echo "")"
  if [ -n "$SELF_COPY" ] && cp "$0" "$SELF_COPY" 2>/dev/null; then
    LANFENG_AUTODEPLOY_REEXEC=1 exec bash "$SELF_COPY" "$@"
  fi
fi

# --- config ----------------------------------------------------------------
CONF="${LANFENG_AUTODEPLOY_CONF:-/etc/lanfeng-autodeploy.conf}"
REPO_DIR=""
BRANCH="pilot/lanfeng-rerun2-2026-12-08"
DEPLOY_SUBDIR="pilot/deploy"
HEALTH_URL="http://127.0.0.1:3310/"
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"
REPO_DIR="${LANFENG_REPO_DIR:-$REPO_DIR}"
BRANCH="${LANFENG_BRANCH:-$BRANCH}"
HEALTH_URL="${LANFENG_HEALTH_URL:-$HEALTH_URL}"
STATE_DIR="${LANFENG_STATE_DIR:-/var/lib/lanfeng-autodeploy}"
LOG_FILE="${LANFENG_LOG_FILE:-/var/log/lanfeng-autodeploy.log}"

if [ -z "$REPO_DIR" ] || [ ! -d "$REPO_DIR/.git" ]; then
  echo "lanfeng-autodeploy: REPO_DIR not configured or not a git repo ('$REPO_DIR'); run autodeploy-setup.sh" >&2
  exit 1
fi
DEPLOY_DIR="$REPO_DIR/$DEPLOY_SUBDIR"

# State/log fall back to repo-local (gitignored) if system paths unwritable.
if ! mkdir -p "$STATE_DIR" 2>/dev/null || [ ! -w "$STATE_DIR" ]; then
  STATE_DIR="$DEPLOY_DIR/.autodeploy-state"
  mkdir -p "$STATE_DIR" 2>/dev/null || true
fi
if ! (touch "$LOG_FILE" 2>/dev/null && [ -w "$LOG_FILE" ]); then
  LOG_FILE="$STATE_DIR/autodeploy.log"
  touch "$LOG_FILE" 2>/dev/null || true
fi

log() {
  local line
  line="[$(date '+%Y-%m-%d %H:%M:%S %z')] $*"
  echo "$line"
  echo "$line" >> "$LOG_FILE" 2>/dev/null || true
}

# --- single instance -------------------------------------------------------
exec 9>"$STATE_DIR/lock" || { log "cannot open lock file in $STATE_DIR"; exit 1; }
if ! flock -n 9; then
  log "another autodeploy run is in progress; skipping"
  exit 0
fi

GIT=(git -c "safe.directory=$REPO_DIR" -C "$REPO_DIR")
export GIT_TERMINAL_PROMPT=0
if [ -z "${GIT_SSH_COMMAND:-}" ]; then
  export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15"
fi

# --- fetch -----------------------------------------------------------------
FETCH_CMD=("${GIT[@]}" fetch --quiet origin "$BRANCH")
if command -v timeout >/dev/null 2>&1; then
  FETCH_CMD=(timeout 120 "${FETCH_CMD[@]}")
fi
if ! "${FETCH_CMD[@]}" 2>>"$LOG_FILE"; then
  log "git fetch failed (network?); will retry next cycle"
  exit 0
fi

REMOTE_COMMIT="$("${GIT[@]}" rev-parse "origin/$BRANCH" 2>/dev/null || echo "")"
if [ -z "$REMOTE_COMMIT" ]; then
  log "cannot resolve origin/$BRANCH after fetch; skipping"
  exit 0
fi

DEPLOYED_COMMIT=""
[ -f "$STATE_DIR/deployed_commit" ] && DEPLOYED_COMMIT="$(cat "$STATE_DIR/deployed_commit" 2>/dev/null || echo "")"

if [ "$REMOTE_COMMIT" = "$DEPLOYED_COMMIT" ]; then
  exit 0  # nothing new; stay quiet
fi

log "new commit on $BRANCH: ${REMOTE_COMMIT:0:12} (deployed: ${DEPLOYED_COMMIT:0:12})"

# --- retry cap -------------------------------------------------------------
ATTEMPT_COMMIT=""
ATTEMPT_COUNT=0
if [ -f "$STATE_DIR/attempts" ]; then
  read -r ATTEMPT_COMMIT ATTEMPT_COUNT < "$STATE_DIR/attempts" || true
  ATTEMPT_COUNT="${ATTEMPT_COUNT:-0}"
fi
if [ "$ATTEMPT_COMMIT" = "$REMOTE_COMMIT" ] && [ "$ATTEMPT_COUNT" -ge 3 ]; then
  log "commit ${REMOTE_COMMIT:0:12} already failed $ATTEMPT_COUNT times; waiting for a new commit (see $LOG_FILE)"
  exit 0
fi

# --- environment readiness (does not burn a retry) -------------------------
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  log "docker / docker compose v2 not available yet; skipping deploy of ${REMOTE_COMMIT:0:12} (retry not counted). Install Docker, then it deploys on the next cycle."
  exit 0
fi

# --- clean tree required ---------------------------------------------------
if [ -n "$("${GIT[@]}" status --porcelain 2>/dev/null)" ]; then
  log "working tree is dirty; skipping deploy (never stash/reset user changes). Clean the tree to resume auto-deploy."
  "${GIT[@]}" status --short >> "$LOG_FILE" 2>/dev/null || true
  exit 0
fi

record_failure() {
  local n=1
  [ "$ATTEMPT_COMMIT" = "$REMOTE_COMMIT" ] && n=$((ATTEMPT_COUNT + 1))
  echo "$REMOTE_COMMIT $n" > "$STATE_DIR/attempts"
  log "deploy of ${REMOTE_COMMIT:0:12} FAILED (attempt $n/3): $1"
}

# --- checkout + fast-forward pull ------------------------------------------
CURRENT_BRANCH="$("${GIT[@]}" branch --show-current 2>/dev/null || echo "")"
if [ "$CURRENT_BRANCH" != "$BRANCH" ]; then
  log "switching checkout from '${CURRENT_BRANCH:-detached}' to $BRANCH"
  if ! "${GIT[@]}" checkout --quiet "$BRANCH" 2>>"$LOG_FILE"; then
    record_failure "git checkout $BRANCH failed"
    exit 1
  fi
fi
if ! "${GIT[@]}" pull --ff-only --quiet origin "$BRANCH" 2>>"$LOG_FILE"; then
  record_failure "git pull --ff-only failed (local commits diverged?)"
  exit 1
fi
LOCAL_COMMIT="$("${GIT[@]}" rev-parse HEAD)"
log "pulled to ${LOCAL_COMMIT:0:12}; deploying"

# --- assemble site source --------------------------------------------------
# package-site.sh leaves an existing site/ untouched, so refresh the
# candidate overlay ourselves when site/ already exists; if the pinned
# Payload source lock changed, reassemble from scratch.
LOCK_FILE="$REPO_DIR/sources/payload-website.lock.json"
LOCK_HASH=""
[ -f "$LOCK_FILE" ] && LOCK_HASH="$(sha256sum "$LOCK_FILE" 2>/dev/null | awk '{print $1}')"
PREV_LOCK_HASH=""
[ -f "$STATE_DIR/lock_hash" ] && PREV_LOCK_HASH="$(cat "$STATE_DIR/lock_hash" 2>/dev/null || echo "")"

cd "$DEPLOY_DIR" || { record_failure "cannot cd $DEPLOY_DIR"; exit 1; }
if [ -f site/package.json ] && [ -n "$PREV_LOCK_HASH" ] && [ "$LOCK_HASH" != "$PREV_LOCK_HASH" ]; then
  log "pinned Payload source changed; removing site/ for reassembly"
  rm -rf site
fi
if [ -f site/package.json ]; then
  if [ -d candidate-files ]; then
    cp -a candidate-files/. site/templates/website/ 2>>"$LOG_FILE" || {
      record_failure "candidate overlay refresh failed"; exit 1; }
    if command -v sha256sum >/dev/null 2>&1 && [ -f candidate-files.sha256 ]; then
      if ! (cd site/templates/website && sha256sum -c "$DEPLOY_DIR/candidate-files.sha256" >/dev/null 2>>"$LOG_FILE"); then
        record_failure "candidate overlay sha256 verification failed"
        exit 1
      fi
      log "candidate overlay refreshed + sha256 verified"
    fi
  fi
else
  log "assembling site/ via package-site.sh"
  if ! bash ./package-site.sh >>"$LOG_FILE" 2>&1; then
    record_failure "package-site.sh failed"
    exit 1
  fi
fi
[ -n "$LOCK_HASH" ] && echo "$LOCK_HASH" > "$STATE_DIR/lock_hash"

# --- deploy + health check ---------------------------------------------------
log "running deploy.sh"
if ! bash ./deploy.sh >>"$LOG_FILE" 2>&1; then
  record_failure "deploy.sh failed (see log above)"
  exit 1
fi

HEALTHY=0
for _ in 1 2 3 4 5 6; do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 5 "$HEALTH_URL" 2>/dev/null || echo 000)"
  case "$CODE" in
    200|301|302|307|308) HEALTHY=1; break ;;
  esac
  sleep 5
done
if [ "$HEALTHY" != "1" ]; then
  record_failure "health check $HEALTH_URL did not return 200/3xx (last: ${CODE:-none})"
  exit 1
fi

echo "$LOCAL_COMMIT" > "$STATE_DIR/deployed_commit"
rm -f "$STATE_DIR/attempts"
log "deploy OK: ${LOCAL_COMMIT:0:12} live on $HEALTH_URL (HTTP $CODE)"
exit 0
