#!/bin/sh
# SiteAtlas server-side deploy (P1 auto-deploy + burn8 verifiability):
# pull CI-built images by immutable sha tag, sync nginx config,
# redeploy with health + releaseId check, gate on the read-only
# production probe, roll back (containers AND nginx) on failure.
#
# The server NEVER compiles (1.8 GiB host): GitHub Actions builds
# ghcr.io images, this script pulls them via the ghcr.dockerproxy.net
# mirror and delegates container swap + health check to
# console/deploy/redeploy.sh.
#
# State semantics (burn8, astra design review):
#   ACTIVE_*    what is actually running now (may be unverified)
#   LAST_GOOD_* last version that passed the probe gate (exit 0)
# A probe-unverifiable deploy updates ACTIVE only — it must not
# promote an unproven build into the rollback target. Rollback
# prefers LAST_GOOD, else the previous ACTIVE (labelled unverified).
# The state file is parsed strictly (known keys, whitelisted values),
# never sourced.
#
# Usage:  ops/deploy-pull.sh [sha-<git-sha>]
# Env:    SITEATLAS_DEPLOY_DRY_RUN=1   print the plan, touch nothing
#         SITEATLAS_DEPLOY_STATE=/path state file
#         SITEATLAS_DEPLOY_LOCK=/path|none  deploy mutex (flock)
#         SITEATLAS_REDEPLOY_SCRIPT=/path redeploy script override
#         SITEATLAS_SYNC_NGINX=0       skip nginx sync (emergency;
#                                      logged, deploy is NOT complete)
#         SITEATLAS_SYNC_NGINX_SCRIPT=/path sync script override
#         SITEATLAS_PROBE_GATE=strict|warn|off  (default strict)
#           strict: probe fail -> rollback+exit1; unverifiable ->
#                   deployed but exit 3 (red light, not a pass)
#           warn:   unverifiable -> exit 0 with loud warning
#           off:    no probe (verdict=skipped, never "verified")
#         SITEATLAS_PROBE_CMD=/path    probe executable override
#         SITEATLAS_ALLOW_MUTABLE_TAG=1  allow tag "latest" (emergency)
#         IMAGE_PREFIX=ghcr.dockerproxy.net/zyiyi2537-crypto
# Exit:   0 deployed + probe-ready (or gate warn/off, labelled)
#         1 deploy failed (rolled back if a target existed)
#         2 usage/validation error
#         3 deployed + locally healthy but probe UNVERIFIABLE
set -eu

TAG="${1:-latest}"
IMAGE_PREFIX="${IMAGE_PREFIX:-ghcr.dockerproxy.net/zyiyi2537-crypto}"
STATE_FILE="${SITEATLAS_DEPLOY_STATE:-/var/lib/siteatlas-deploy/last-good.env}"
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REDEPLOY_SCRIPT="${SITEATLAS_REDEPLOY_SCRIPT:-$SCRIPT_DIR/../console/deploy/redeploy.sh}"
SYNC_NGINX_SCRIPT="${SITEATLAS_SYNC_NGINX_SCRIPT:-$SCRIPT_DIR/sync-nginx.sh}"
PROBE_GATE="${SITEATLAS_PROBE_GATE:-strict}"
CONSOLE_IMAGE="$IMAGE_PREFIX/siteatlas-console:$TAG"
VISUAL_IMAGE="$IMAGE_PREFIX/siteatlas-visual-review:$TAG"

# --- validate tag / release identity before touching anything ---
case "$TAG" in
  *[!0-9A-Za-z._-]*|"")
    echo "ERROR: tag '$TAG' outside whitelist [0-9A-Za-z._-]" >&2; exit 2 ;;
esac
if [ "${#TAG}" -gt 64 ]; then echo "ERROR: tag longer than 64 chars" >&2; exit 2; fi
if [ "$TAG" = "latest" ] && [ "${SITEATLAS_ALLOW_MUTABLE_TAG:-}" != "1" ]; then
  echo "ERROR: refusing mutable tag 'latest' — deploy an immutable sha-<commit> tag" >&2
  echo "Emergency override: SITEATLAS_ALLOW_MUTABLE_TAG=1 (releaseId cannot prove the build)" >&2
  exit 2
fi
case "$PROBE_GATE" in strict|warn|off) ;; *)
  echo "ERROR: SITEATLAS_PROBE_GATE must be strict|warn|off" >&2; exit 2 ;;
esac

# --- strict state parse (never source the state file) ---
# Called once for the plan print and AGAIN after the deploy lock is
# held: reading only before the lock could resurrect a stale
# LAST_GOOD over a concurrent deploy's newer one.
parse_state() {
  ACTIVE_CONSOLE=""; ACTIVE_VISUAL=""; ACTIVE_TAG=""; ACTIVE_PROBE_VERDICT=""
  LAST_GOOD_CONSOLE=""; LAST_GOOD_VISUAL=""; LAST_GOOD_TAG=""; STATE_SCHEMA=""
  if [ -f "$STATE_FILE" ]; then
    while IFS='=' read -r _k _v || [ -n "$_k" ]; do
      case "$_v" in *[!0-9A-Za-z._:/@-]*)
        echo "WARN: ignoring state line with unsafe value: $_k" >&2; continue ;;
      esac
      case "$_k" in
        ACTIVE_CONSOLE) ACTIVE_CONSOLE="$_v" ;;
        ACTIVE_VISUAL) ACTIVE_VISUAL="$_v" ;;
        ACTIVE_TAG) ACTIVE_TAG="$_v" ;;
        ACTIVE_PROBE_VERDICT) ACTIVE_PROBE_VERDICT="$_v" ;;
        LAST_GOOD_CONSOLE) LAST_GOOD_CONSOLE="$_v" ;;
        LAST_GOOD_VISUAL) LAST_GOOD_VISUAL="$_v" ;;
        LAST_GOOD_TAG) LAST_GOOD_TAG="$_v" ;;
        STATE_SCHEMA) STATE_SCHEMA="$_v" ;;
        *) : ;; # unknown keys ignored (forward compatible)
      esac
    done < "$STATE_FILE"
  fi
  PREV_ACTIVE_CONSOLE="$ACTIVE_CONSOLE"; PREV_ACTIVE_VISUAL="$ACTIVE_VISUAL"; PREV_ACTIVE_TAG="$ACTIVE_TAG"
}
parse_state

echo "deploy plan: console=$CONSOLE_IMAGE visual=$VISUAL_IMAGE releaseId=$TAG"
echo "active:      tag=${ACTIVE_TAG:-<none>} probe=${ACTIVE_PROBE_VERDICT:-<none>}"
echo "last-good:   tag=${LAST_GOOD_TAG:-<none>}"
echo "probe gate:  $PROBE_GATE; nginx sync: $([ "${SITEATLAS_SYNC_NGINX:-}" = "0" ] && echo SKIPPED-emergency || echo on)"

if [ "${SITEATLAS_DEPLOY_DRY_RUN:-}" = "1" ]; then
  echo "dry-run: would sync nginx, pull both images, run $REDEPLOY_SCRIPT with SITEATLAS_RELEASE_ID=$TAG,"
  echo "dry-run: probe-gate the result, on failure roll back containers+nginx; state in $STATE_FILE"
  exit 0
fi

# Repo HEAD vs image tag: scripts/nginx conf come from the checkout,
# the image from CI. Drift is usually harmless (newer conf desired)
# but must be visible, never silent.
case "$TAG" in
  sha-*)
    _head=$(git -C "$SCRIPT_DIR/.." rev-parse HEAD 2>/dev/null || echo "")
    _want="${TAG#sha-}"
    if [ -n "$_head" ] && [ "$_head" != "$_want" ]; then
      echo "WARN: repo HEAD $_head != image commit $_want; scripts/nginx conf are from HEAD, image is $TAG" >&2
    fi
    ;;
esac

# --- deploy mutex (GitHub concurrency does not cover manual runs) ---
mkdir -p "$(dirname -- "$STATE_FILE")"
LOCK_FILE="${SITEATLAS_DEPLOY_LOCK:-$(dirname -- "$STATE_FILE")/deploy.lock}"
if [ "$LOCK_FILE" != "none" ]; then
  if ! command -v flock >/dev/null 2>&1; then
    echo "ERROR: flock not available; refusing unlocked deploy (SITEATLAS_DEPLOY_LOCK=none to override)" >&2
    exit 1
  fi
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    echo "ERROR: another deploy holds $LOCK_FILE; aborting" >&2
    exit 1
  fi
fi
parse_state
echo "locked; state re-read: active=${ACTIVE_TAG:-<none>} last-good=${LAST_GOOD_TAG:-<none>}$([ "$STATE_SCHEMA" = "2" ] || echo ' (legacy state: last-good was local-health only, not probe-verified)')"

write_state() {
  # $1=active_tag $2=active_console $3=active_visual $4=verdict
  # LAST_GOOD_* globals decide promotion; caller sets them first.
  _tmp="$STATE_FILE.tmp.$$"
  umask 077
  {
    echo "STATE_SCHEMA=2"
    echo "ACTIVE_CONSOLE=$2"
    echo "ACTIVE_VISUAL=$3"
    echo "ACTIVE_TAG=$1"
    echo "ACTIVE_RELEASE_ID=$1"
    echo "ACTIVE_PROBE_VERDICT=$4"
    echo "ACTIVE_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    if [ -n "$LAST_GOOD_TAG" ]; then
      echo "LAST_GOOD_CONSOLE=$LAST_GOOD_CONSOLE"
      echo "LAST_GOOD_VISUAL=$LAST_GOOD_VISUAL"
      echo "LAST_GOOD_TAG=$LAST_GOOD_TAG"
      echo "LAST_GOOD_RELEASE_ID=$LAST_GOOD_TAG"
    fi
  } > "$_tmp"
  chmod 600 "$_tmp"
  mv -f -- "$_tmp" "$STATE_FILE"
}

# --- nginx sync (before container swap; failure aborts cleanly) ---
NGINX_BACKUP=""
if [ "${SITEATLAS_SYNC_NGINX:-}" = "0" ]; then
  echo "WARN: nginx sync SKIPPED by SITEATLAS_SYNC_NGINX=0 — repo nginx conf (HSTS etc.) NOT applied by this deploy" >&2
else
  if [ ! -f "$SYNC_NGINX_SCRIPT" ]; then
    echo "ERROR: nginx sync script missing: $SYNC_NGINX_SCRIPT (fail closed; SITEATLAS_SYNC_NGINX=0 for emergency)" >&2
    exit 1
  fi
  _sync_out=$(sh "$SYNC_NGINX_SCRIPT") || {
    echo "ERROR: nginx sync failed; deploy aborted before container swap, previous version still serving" >&2
    exit 1
  }
  echo "$_sync_out"
  case "$_sync_out" in
    *"NGINX_SYNC=updated backup="*) NGINX_BACKUP=$(printf '%s' "$_sync_out" | sed -n 's/.*NGINX_SYNC=updated backup=//p' | head -n 1) ;;
    *"NGINX_SYNC=created"*) NGINX_BACKUP="none" ;;
  esac
fi

rollback() {
  # $1 = reason. Restores containers + nginx to last-good (preferred)
  # or previous active. Always returns 0; caller exits 1.
  _reason="$1"
  _t_console=""; _t_visual=""; _t_tag=""; _t_kind=""
  # A rollback record must be complete: an empty image ref would
  # silently default to :latest in redeploy under the old releaseId.
  if [ -n "$LAST_GOOD_TAG" ] && [ "$LAST_GOOD_TAG" != "$TAG" ] \
    && [ -n "$LAST_GOOD_CONSOLE" ] && [ -n "$LAST_GOOD_VISUAL" ]; then
    _t_console="$LAST_GOOD_CONSOLE"; _t_visual="$LAST_GOOD_VISUAL"; _t_tag="$LAST_GOOD_TAG"
    if [ "$STATE_SCHEMA" = "2" ]; then _t_kind="last-good (probe-verified)"; else _t_kind="last-good (legacy record, local-health only)"; fi
  elif [ -n "$PREV_ACTIVE_TAG" ] && [ "$PREV_ACTIVE_TAG" != "$TAG" ] \
    && [ -n "$PREV_ACTIVE_CONSOLE" ] && [ -n "$PREV_ACTIVE_VISUAL" ]; then
    _t_console="$PREV_ACTIVE_CONSOLE"; _t_visual="$PREV_ACTIVE_VISUAL"; _t_tag="$PREV_ACTIVE_TAG"; _t_kind="previous active (NOT probe-verified)"
  fi
  if [ -n "$_t_tag" ] && [ "$_t_tag" != "$PREV_ACTIVE_TAG" ] && [ -n "$NGINX_BACKUP" ]; then
    echo "WARN: rollback target $_t_tag differs from previous active ${PREV_ACTIVE_TAG:-<none>}; nginx conf restored is the pre-deploy one, so image+conf pair was not probe-verified as a combination" >&2
  fi
  echo "deploy FAILED: $_reason" >&2
  if [ -z "$_t_tag" ]; then
    echo "no distinct rollback target recorded; candidate left in place, manual intervention required" >&2
    if [ -n "$NGINX_BACKUP" ]; then
      sh "$SYNC_NGINX_SCRIPT" --restore "$NGINX_BACKUP" >&2 || echo "nginx restore ALSO FAILED: state UNKNOWN" >&2
    fi
    write_state "$TAG" "$CONSOLE_IMAGE" "$VISUAL_IMAGE" "failed-no-rollback-target" \
      || echo "WARN: could not record failed candidate in state" >&2
    return 0
  fi
  echo "rolling back to $_t_kind: $_t_tag" >&2
  docker pull "$_t_console" || true
  docker pull "$_t_visual" || true
  _rb_ok=0
  if CONSOLE_IMAGE="$_t_console" VISUAL_IMAGE="$_t_visual" SITEATLAS_RELEASE_ID="$_t_tag" SITEATLAS_SKIP_PULL=1 sh "$REDEPLOY_SCRIPT"; then
    echo "rollback containers OK: $_t_tag restored (releaseId=$_t_tag)" >&2
    _rb_ok=1
  else
    echo "rollback ALSO FAILED: manual intervention required" >&2
  fi
  # nginx restore BEFORE state write: a state-write failure must not
  # strand the new conf; state records the outcome afterwards.
  if [ -n "$NGINX_BACKUP" ]; then
    if sh "$SYNC_NGINX_SCRIPT" --restore "$NGINX_BACKUP" >&2; then
      echo "rollback nginx OK: previous conf restored" >&2
    else
      echo "nginx restore FAILED: nginx state UNKNOWN, manual intervention required" >&2
      _rb_ok=0
    fi
  fi
  if [ "$_rb_ok" = "1" ]; then
    write_state "$_t_tag" "$_t_console" "$_t_visual" "rolled-back" \
      || echo "WARN: rollback done but state write failed" >&2
  else
    write_state "$TAG" "$CONSOLE_IMAGE" "$VISUAL_IMAGE" "rollback-failed" \
      || echo "WARN: could not record rollback failure in state" >&2
  fi
  return 0
}

if ! docker pull "$CONSOLE_IMAGE" || ! docker pull "$VISUAL_IMAGE"; then
  echo "ERROR: image pull failed; containers untouched" >&2
  if [ -n "$NGINX_BACKUP" ]; then
    sh "$SYNC_NGINX_SCRIPT" --restore "$NGINX_BACKUP" >&2 \
      || echo "nginx restore ALSO FAILED: state UNKNOWN" >&2
  fi
  exit 1
fi
# Record digests for provenance (tag alone is not proof of content).
CONSOLE_DIGEST=$(docker image inspect --format '{{index .RepoDigests 0}}' "$CONSOLE_IMAGE" 2>/dev/null || echo "unknown")
VISUAL_DIGEST=$(docker image inspect --format '{{index .RepoDigests 0}}' "$VISUAL_IMAGE" 2>/dev/null || echo "unknown")
echo "digests: console=$CONSOLE_DIGEST visual=$VISUAL_DIGEST"

if ! CONSOLE_IMAGE="$CONSOLE_IMAGE" VISUAL_IMAGE="$VISUAL_IMAGE" SITEATLAS_RELEASE_ID="$TAG" sh "$REDEPLOY_SCRIPT"; then
  rollback "redeploy/health/releaseId check failed for $TAG"
  exit 1
fi

# --- probe gate ---
if [ "$PROBE_GATE" = "off" ]; then
  echo "WARN: probe gate OFF — $TAG is locally healthy but NOT externally verified (verdict=skipped)" >&2
  write_state "$TAG" "$CONSOLE_IMAGE" "$VISUAL_IMAGE" "skipped"
  echo "deploy OK (unverified, gate off): $TAG active; last-good unchanged (${LAST_GOOD_TAG:-<none>})"
  exit 0
fi

run_probe() {
  if [ -n "${SITEATLAS_PROBE_CMD:-}" ]; then
    "$SITEATLAS_PROBE_CMD" --expect-release "$TAG" --unreachable-as-unverifiable
  elif command -v node >/dev/null 2>&1 && [ -f "$SCRIPT_DIR/../scripts/prod-readiness-probe.mjs" ]; then
    node "$SCRIPT_DIR/../scripts/prod-readiness-probe.mjs" --expect-release "$TAG" --unreachable-as-unverifiable
  else
    echo "probe unavailable on this host (no node or probe script); result is UNVERIFIABLE, not a pass" >&2
    return 3
  fi
}

probe_rc=0
run_probe || probe_rc=$?
if [ "$probe_rc" = "1" ]; then
  # One retry after drain: nginx reload leaves old workers briefly,
  # and a just-swapped container may not be the one answering yet.
  echo "probe reported blocker FAIL; retrying once after ${SITEATLAS_PROBE_RETRY_SLEEP:-10}s (worker drain)" >&2
  sleep "${SITEATLAS_PROBE_RETRY_SLEEP:-10}"
  _retry_rc=0
  run_probe || _retry_rc=$?
  # Only a clean pass clears an observed blocker FAIL; a retry that
  # merely cannot observe (3/crash) does not erase the failure seen.
  if [ "$_retry_rc" = "0" ]; then probe_rc=0; else probe_rc=1; fi
fi

case "$probe_rc" in
  0)
    if [ "$TAG" = "latest" ]; then
      # Mutable ref: the verified content can be repointed, so it
      # must never become the rollback target.
      write_state "$TAG" "$CONSOLE_IMAGE" "$VISUAL_IMAGE" "ready-mutable-not-last-good"
      echo "deploy OK: latest healthy + probe-ready, but NOT recorded as last-good (mutable tag)"
    else
      LAST_GOOD_CONSOLE="$CONSOLE_IMAGE"; LAST_GOOD_VISUAL="$VISUAL_IMAGE"; LAST_GOOD_TAG="$TAG"
      write_state "$TAG" "$CONSOLE_IMAGE" "$VISUAL_IMAGE" "ready"
      echo "deploy OK: $TAG healthy + probe-ready, recorded as last-good"
    fi
    exit 0
    ;;
  1)
    rollback "probe blocker FAIL for $TAG (observed broken, not merely unverifiable)"
    exit 1
    ;;
  *)
    # 3 = unverifiable blockers; anything else = probe crash/usage.
    # Neither is a pass, and rollback cannot fix unobservability.
    write_state "$TAG" "$CONSOLE_IMAGE" "$VISUAL_IMAGE" "unverifiable"
    echo "WARN: $TAG deployed + locally healthy (releaseId confirmed) but probe UNVERIFIABLE (rc=$probe_rc)." >&2
    echo "WARN: NOT recorded as last-good (still ${LAST_GOOD_TAG:-<none>}); production readiness is NOT proven." >&2
    echo "WARN: run the probe from outside (CI step / npm run probe:prod) and fix gate config, then redeploy or re-probe." >&2
    if [ "$PROBE_GATE" = "warn" ]; then
      echo "deploy OK (unverified, gate=warn): $TAG active"
      exit 0
    fi
    exit 3
    ;;
esac
