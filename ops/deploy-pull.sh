#!/bin/sh
# SiteAtlas server-side deploy (P1 auto-deploy): pull CI-built images
# by immutable sha tag, redeploy with health check, roll back to the
# last-known-good images automatically when health fails.
#
# The server NEVER compiles (1.8 GiB host): GitHub Actions builds
# ghcr.io images, this script pulls them via the ghcr.dockerproxy.net
# mirror and delegates container swap + health check to
# console/deploy/redeploy.sh.
#
# Usage:  ops/deploy-pull.sh [sha-<git-sha>|latest]
# Env:    SITEATLAS_DEPLOY_DRY_RUN=1   print the plan, touch nothing
#         SITEATLAS_DEPLOY_STATE=/path last-good state file
#         SITEATLAS_REDEPLOY_SCRIPT=/path redeploy script override
#         IMAGE_PREFIX=ghcr.dockerproxy.net/zyiyi2537-crypto
# Exit:   0 deployed+healthy | 1 deploy failed (rolled back if a
#         last-good existed) — never reports success on a bad deploy.
set -eu

TAG="${1:-latest}"
IMAGE_PREFIX="${IMAGE_PREFIX:-ghcr.dockerproxy.net/zyiyi2537-crypto}"
STATE_FILE="${SITEATLAS_DEPLOY_STATE:-/var/lib/siteatlas-deploy/last-good.env}"
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REDEPLOY_SCRIPT="${SITEATLAS_REDEPLOY_SCRIPT:-$SCRIPT_DIR/../console/deploy/redeploy.sh}"
CONSOLE_IMAGE="$IMAGE_PREFIX/siteatlas-console:$TAG"
VISUAL_IMAGE="$IMAGE_PREFIX/siteatlas-visual-review:$TAG"

LAST_GOOD_CONSOLE=""
LAST_GOOD_VISUAL=""
if [ -f "$STATE_FILE" ]; then
  # State file is written by this script only (image refs + tag + time).
  # shellcheck disable=SC1090
  . "$STATE_FILE"
  LAST_GOOD_CONSOLE="${LAST_GOOD_CONSOLE:-}"
  LAST_GOOD_VISUAL="${LAST_GOOD_VISUAL:-}"
fi

echo "deploy plan: console=$CONSOLE_IMAGE visual=$VISUAL_IMAGE"
echo "last-good:   console=${LAST_GOOD_CONSOLE:-<none>} visual=${LAST_GOOD_VISUAL:-<none>}"

if [ "${SITEATLAS_DEPLOY_DRY_RUN:-}" = "1" ]; then
  echo "dry-run: would pull both images, run $REDEPLOY_SCRIPT, health-check,"
  echo "dry-run: on failure roll back to last-good; on success record state in $STATE_FILE"
  exit 0
fi

docker pull "$CONSOLE_IMAGE"
docker pull "$VISUAL_IMAGE"

if CONSOLE_IMAGE="$CONSOLE_IMAGE" VISUAL_IMAGE="$VISUAL_IMAGE" sh "$REDEPLOY_SCRIPT"; then
  mkdir -p "$(dirname -- "$STATE_FILE")"
  umask 077
  {
    echo "LAST_GOOD_CONSOLE=$CONSOLE_IMAGE"
    echo "LAST_GOOD_VISUAL=$VISUAL_IMAGE"
    echo "LAST_GOOD_TAG=$TAG"
    echo "LAST_GOOD_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } > "$STATE_FILE"
  echo "deploy OK: $TAG healthy, recorded as last-good"
  exit 0
fi

echo "deploy FAILED health check for $TAG" >&2
if [ -n "$LAST_GOOD_CONSOLE" ] && [ -n "$LAST_GOOD_VISUAL" ] \
  && [ "$LAST_GOOD_CONSOLE" != "$CONSOLE_IMAGE" ]; then
  echo "rolling back to last-good: $LAST_GOOD_CONSOLE / $LAST_GOOD_VISUAL" >&2
  docker pull "$LAST_GOOD_CONSOLE" || true
  docker pull "$LAST_GOOD_VISUAL" || true
  if CONSOLE_IMAGE="$LAST_GOOD_CONSOLE" VISUAL_IMAGE="$LAST_GOOD_VISUAL" sh "$REDEPLOY_SCRIPT"; then
    echo "rollback OK: last-good restored; deploy of $TAG did NOT go live" >&2
  else
    echo "rollback ALSO FAILED: manual intervention required" >&2
  fi
else
  echo "no distinct last-good recorded; nothing to roll back to" >&2
fi
exit 1
