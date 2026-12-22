#!/bin/sh
# Redeploy SiteAtlas console + visual-review service on the Aliyun
# server (run as root). Secrets live ONLY in
# /etc/siteatlas/console.env (0600, root) and are passed via
# --env-file; they are never in images, repo, or logs.
# Env file keys: MODEL_API_URL, MODEL_API_KEY, MODEL_NAME,
# VISUAL_REVIEW_URL=http://visual-review:3340/review,
# VISUAL_REVIEW_TOKEN, VISUAL_REVIEW_MODEL (optional),
# FALLBACK_MODEL_API_URL/KEY/NAME + FALLBACK_VISUAL_REVIEW_MODEL
# (optional failover relay; absent = primary only).
# GEO (optional, absent = labelled demo data): GEO_API_KEY (or
# UNICORN_GEO_API_KEY), GEO_WORKSPACE_ID (or UNICORN_GEO_WORKSPACE),
# GEO_POINTS_QUOTA (default 4800). Keys only in the env file, never
# in repo/chat/browser.
#
# Deploy identity (burn8): the console container always gets an
# explicit -e SITEATLAS_RELEASE_ID (after --env-file, so it overrides
# any stale value in the env file) and the health check verifies
# /healthz reports exactly that releaseId — a 200 from a stale
# container is a FAILED deploy, not a pass. Resolution order:
#   1. SITEATLAS_RELEASE_ID env (deploy-pull passes the image tag)
#   2. tag suffix of CONSOLE_IMAGE (manual runs with a sha-* image)
# Mutable/unknown identity (tag "latest", digest-only, no tag) is
# refused: it cannot prove which build is serving. Emergency
# override: SITEATLAS_ALLOW_MUTABLE_TAG=1 (releaseId=latest, loud
# warning; external probe can then not distinguish builds).
#
# FAIL-CLOSED env file (2026-12-23 incident): run as a non-root user
# who cannot read /etc/siteatlas/console.env (dir is root 0700), the
# old script warned and started containers WITHOUT --env-file —
# every gate not_configured, production nearly broken. Now: env
# file missing or unreadable => refuse BEFORE touching containers.
# There is no no-env mode. Run as root, or via sudo:
#   sudo env CONSOLE_IMAGE=... VISUAL_IMAGE=... sh console/deploy/redeploy.sh
# (plain `sudo sh` drops the image env vars). If docker itself needs
# sudo, point SITEATLAS_DOCKER_CMD at a wrapper executable.
set -eu
CONSOLE_IMAGE="${CONSOLE_IMAGE:-ghcr.dockerproxy.net/zyiyi2537-crypto/siteatlas-console:latest}"
VISUAL_IMAGE="${VISUAL_IMAGE:-ghcr.dockerproxy.net/zyiyi2537-crypto/siteatlas-visual-review:latest}"
ENV_FILE="${SITEATLAS_ENV_FILE:-/etc/siteatlas/console.env}"
DOCKER="${SITEATLAS_DOCKER_CMD:-docker}"
NETWORK=siteatlas-net
HEALTHZ_URL="${SITEATLAS_HEALTHZ_URL:-http://127.0.0.1:3330/healthz}"

# --- resolve + validate release identity (before touching anything) ---
# Image tag: strip any @digest first, then tag after last ':' past '/'.
_ref="${CONSOLE_IMAGE%%@*}"
_ref="${_ref##*/}"
IMAGE_TAG=""
case "$_ref" in *:*) IMAGE_TAG="${_ref##*:}" ;; esac
RELEASE_ID="${SITEATLAS_RELEASE_ID:-}"
if [ -z "$RELEASE_ID" ]; then
  RELEASE_ID="$IMAGE_TAG"
elif [ -n "$IMAGE_TAG" ] && [ "$IMAGE_TAG" != "$RELEASE_ID" ] \
  && [ "${SITEATLAS_ALLOW_MUTABLE_TAG:-}" != "1" ]; then
  # An explicit releaseId must not relabel a different image
  # (e.g. :latest dressed as sha-new); healthz only echoes the env.
  echo "ERROR: SITEATLAS_RELEASE_ID=$RELEASE_ID does not match image tag $IMAGE_TAG ($CONSOLE_IMAGE)" >&2
  exit 2
fi
case "$RELEASE_ID" in
  ""|latest)
    if [ "${SITEATLAS_ALLOW_MUTABLE_TAG:-}" = "1" ]; then
      echo "WARN: deploying mutable/unknown image identity ($CONSOLE_IMAGE); releaseId=latest cannot prove which build serves" >&2
      RELEASE_ID="latest"
    else
      echo "ERROR: cannot derive an immutable releaseId from CONSOLE_IMAGE=$CONSOLE_IMAGE" >&2
      echo "Deploy a sha-<commit> tag (ops/deploy-pull.sh sha-<commit>) or set SITEATLAS_RELEASE_ID explicitly." >&2
      echo "Emergency override: SITEATLAS_ALLOW_MUTABLE_TAG=1" >&2
      exit 2
    fi
    ;;
esac
# Same whitelist the console applies before reporting releaseId.
case "$RELEASE_ID" in
  *[!0-9A-Za-z._-]*)
    echo "ERROR: releaseId '$RELEASE_ID' contains characters outside [0-9A-Za-z._-]" >&2
    exit 2
    ;;
esac
if [ "${#RELEASE_ID}" -gt 64 ]; then
  echo "ERROR: releaseId longer than 64 chars" >&2
  exit 2
fi
echo "redeploy: console=$CONSOLE_IMAGE visual=$VISUAL_IMAGE releaseId=$RELEASE_ID"

# --- fail-closed preflight: env file + docker, before touching anything ---
if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: env file $ENV_FILE not found (or not a regular file); refusing to start containers without it." >&2
  echo "Secrets/gate config live only there; a no-env start leaves every gate not_configured." >&2
  echo "Create it as root (0600) or set SITEATLAS_ENV_FILE. Nothing was changed." >&2
  exit 2
fi
if [ ! -r "$ENV_FILE" ]; then
  echo "ERROR: env file $ENV_FILE exists but is not readable by $(id -un 2>/dev/null || echo current-user); refusing to start containers without it." >&2
  echo "This is the 2026-12-23 incident mode (non-root user, /etc/siteatlas is root 0700)." >&2
  echo "Run as root: sudo env CONSOLE_IMAGE=$CONSOLE_IMAGE VISUAL_IMAGE=$VISUAL_IMAGE sh $0" >&2
  echo "Nothing was changed." >&2
  exit 2
fi
if ! "$DOCKER" info >/dev/null 2>&1; then
  echo "ERROR: '$DOCKER info' failed; docker unreachable or permission denied. Nothing was changed." >&2
  echo "Run as root, or set SITEATLAS_DOCKER_CMD to a sudo-docker wrapper executable." >&2
  exit 2
fi

"$DOCKER" network inspect "$NETWORK" >/dev/null 2>&1 || "$DOCKER" network create "$NETWORK" >/dev/null
if [ "${SITEATLAS_SKIP_PULL:-}" = "1" ]; then
  # Rollback path: images were pulled when first deployed; a registry
  # outage must not block restoring the cached previous version.
  echo "redeploy: SITEATLAS_SKIP_PULL=1, using locally cached images"
else
  "$DOCKER" pull "$CONSOLE_IMAGE"
  "$DOCKER" pull "$VISUAL_IMAGE"
fi

"$DOCKER" rm -f siteatlas-visual-review 2>/dev/null || true
"$DOCKER" rm -f siteatlas-console 2>/dev/null || true

# Env file readability was proven in preflight; always --env-file.
# chmod only when we own it (root run); a readable-but-not-owned file
# must not kill the deploy under set -e.
if [ -O "$ENV_FILE" ]; then chmod 600 "$ENV_FILE" || true; fi
"$DOCKER" run -d --name siteatlas-visual-review --restart unless-stopped \
  --network "$NETWORK" --network-alias visual-review \
  --env-file "$ENV_FILE" \
  "$VISUAL_IMAGE"
"$DOCKER" run -d --name siteatlas-console --restart unless-stopped \
  --network "$NETWORK" \
  -p 127.0.0.1:3330:3330 \
  -v /var/lib/siteatlas-console:/data \
  --env-file "$ENV_FILE" \
  -e "SITEATLAS_RELEASE_ID=$RELEASE_ID" \
  "$CONSOLE_IMAGE"

# Health: console /healthz must report THIS releaseId exactly
# (restricted charset, exact string compare — no substring grep),
# and visual-review must answer its own /healthz.
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  _body=$(curl -fsS --max-time 5 "$HEALTHZ_URL" 2>/dev/null || true)
  _seen=$(printf '%s' "$_body" | sed -n 's/.*"releaseId":"\([0-9A-Za-z._-]*\)".*/\1/p' | head -n 1)
  case "$_body" in *'"ok":true'*'"service":"siteatlas-console"'*) _shape=1 ;; *) _shape=0 ;; esac
  if [ "$_shape" = "1" ] && [ "$_seen" = "$RELEASE_ID" ] \
    && "$DOCKER" exec siteatlas-visual-review node -e "fetch('http://127.0.0.1:3340/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    echo "console + visual-review healthy (releaseId=$RELEASE_ID confirmed on /healthz)"
    exit 0
  fi
  sleep 2
done
echo "health check FAILED (expected releaseId=$RELEASE_ID on $HEALTHZ_URL)" >&2
"$DOCKER" logs --tail 50 siteatlas-console >&2 || true
"$DOCKER" logs --tail 50 siteatlas-visual-review >&2 || true
exit 1
